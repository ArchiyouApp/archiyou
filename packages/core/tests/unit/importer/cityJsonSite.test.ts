/**
 * tests/unit/importer/cityJsonSite.test.ts
 *
 * A CityJSON read as a real place: transform and referenceSystem, the three shapes it comes in
 * (a file, CityJSONL, the 3D BAG API's answer), the level of detail, surfaces and their
 * semantics, and lining up with a GeoJSON plot (origin: 'SITE').
 *
 * site-jordaan.city.jsonl: the buildings of site-jordaan.geojson from 3D BAG (LoD 2.2 only,
 * four attributes kept), RD New + NAP (EPSG:7415).
 */
import { beforeAll, describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

import { CityJsonSite } from '../../../src/importer/CityJsonSite';
import { GeometryValue } from '../../../src/importer/GeometryValue';
import { initAsync, ShapeCollection, Solid } from '@archiyou/meshup';

beforeAll(async () => { await initAsync(); });

const fixture = (name: string) => readFileSync(new URL(`../../fixtures/geometry-param/${name}`, import.meta.url), 'utf8');
const CITY = fixture('site-jordaan.city.jsonl');
const SITE = fixture('site-jordaan.geojson');

function makeCtx(units = 'mm', originOf?: (name: string) => any)
{
    const messages: Array<{ level: string, msg: string }> = [];
    const log = (level: string) => (msg: string) => messages.push({ level, msg });
    const modeler = { units: () => units, group: () => new ShapeCollection() };
    return { messages, ctx: { modeler, originOf, console: { info: log('info'), warn: log('warn'), error: log('error') } } };
}

const build = (doc: object | string, settings: object = {}, units = 'mm', originOf?: (name: string) => any) =>
    GeometryValue.build('SITE3D', GeometryValue.encode(typeof doc === 'string' ? doc : JSON.stringify(doc)), settings as any, makeCtx(units, originOf).ctx);

const extent = (shape: any) => { const b = shape.bbox(); return ['x', 'y', 'z'].map(a => Math.round((b.max()[a] - b.min()[a]) * 1000) / 1000); };

/** A box of w × d × h metres at (x, y, z) as a CityJSON Solid: vertices (as integers in mm),
 *  six surfaces facing outward, with semantics */
function box(x: number, y: number, z: number, w: number, d: number, h: number, offset = 0)
{
    const vertices = [[0, 0, 0], [w, 0, 0], [w, d, 0], [0, d, 0], [0, 0, h], [w, 0, h], [w, d, h], [0, d, h]]
        .map(([a, b, c]) => [(x + a) * 1000, (y + b) * 1000, (z + c) * 1000]);
    const surfaces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]
        .map(ring => [ring.map(i => i + offset)]);
    const geometry = {
        type: 'Solid', lod: '2.2', boundaries: [surfaces],
        semantics: { surfaces: [{ type: 'GroundSurface' }, { type: 'RoofSurface' }, { type: 'WallSurface' }], values: [[0, 1, 2, 2, 2, 2]] },
    };
    return { vertices, geometry };
}

const RD_NAP = 'https://www.opengis.net/def/crs/EPSG/0/7415';
const TRANSFORM = { scale: [0.001, 0.001, 0.001], translate: [120000, 487000, 0] };

/** A CityJSON file with one building (a Building with one BuildingPart holding the box) */
function file(extra: Record<string, any> = {}, lods: Array<string> = ['2.2'])
{
    const b = box(10, 20, 1, 10, 8, 6);
    return {
        type: 'CityJSON', version: '2.0', transform: TRANSFORM, metadata: { referenceSystem: RD_NAP },
        CityObjects: {
            B1: { type: 'Building', attributes: { b3_h_maaiveld: 1, ...extra }, children: ['B1-0'] },
            'B1-0': { type: 'BuildingPart', parents: ['B1'], geometry: lods.map(lod => ({ ...b.geometry, lod })) },
        },
        vertices: b.vertices,
    };
}

//// reading ////

describe('CityJsonSite: reading', () =>
{
    it('tells a CityJSON from a GeoJSON, in all three shapes', () =>
    {
        const bytes = (s: string) => new TextEncoder().encode(s);
        expect(GeometryValue.detectFormat(bytes(CITY))).toBe('cityjson');
        expect(GeometryValue.detectFormat(bytes(JSON.stringify(file())))).toBe('cityjson');
        const api = { type: 'FeatureCollection', metadata: { type: 'CityJSON', transform: TRANSFORM }, features: [{ type: 'CityJSONFeature', CityObjects: {}, vertices: [] }] };
        expect(GeometryValue.detectFormat(bytes(JSON.stringify(api)))).toBe('cityjson');
        expect(GeometryValue.detectFormat(bytes(SITE))).toBe('geojson');
    });

    it('reads a building at its real size from transform and referenceSystem, on its ground', () =>
    {
        const built = build(file(), { origin: 'center' });
        expect(built.info.errors).toEqual([]);
        expect(built.info.format).toBe('cityjson');
        expect(built.info.crs).toBe('EPSG:7415');
        expect(built.info.sourceUnits).toBe('m');
        expect(built.info.roles).toEqual({ building: 1 });

        const [solid] = built.shapes.toArray() as Array<Solid>;
        expect(solid).toBeInstanceOf(Solid);
        expect(extent(solid)).toEqual([10_000, 8_000, 6_000]);
        expect(solid.volume()).toBeCloseTo(10 * 8 * 6 * 1e9, -6);   // positive: outward facing
        expect(solid.bbox().min().z).toBeCloseTo(0, 6);              // the lowest point is the ground
        expect(built.info.origin).toEqual([120015, 487024, 1]);
        expect(solid.metadata).toMatchObject({ id: 'B1', type: 'Building', lod: 2.2, role: 'building', b3_h_maaiveld: 1 });
    });

    it('reads CityJSONL and the 3D BAG API answer the same', () =>
    {
        const doc = file();
        const header = { type: 'CityJSON', version: '2.0', transform: doc.transform, metadata: doc.metadata, CityObjects: {}, vertices: [] };
        const feature = { type: 'CityJSONFeature', id: 'B1', CityObjects: doc.CityObjects, vertices: doc.vertices };
        const lines = [header, feature].map(d => JSON.stringify(d)).join('\n');
        const api = { type: 'FeatureCollection', metadata: header, features: [feature] };

        const sizes = [doc, lines, api].map(d => extent(build(d).shapes.toArray()[0]));
        expect(sizes).toEqual([[10_000, 8_000, 6_000], [10_000, 8_000, 6_000], [10_000, 8_000, 6_000]]);
    });

    it('reads metres when the file names no reference system, and says so', () =>
    {
        const doc: any = file();
        delete doc.metadata;
        const built = build(doc);
        expect(built.info.crs).toBeUndefined();
        expect(built.info.warnings.some(w => /names no reference system/.test(w))).toBe(true);
        expect(extent(built.shapes.toArray()[0])).toEqual([10_000, 8_000, 6_000]);
    });
});

//// LoD and surfaces ////

describe('CityJsonSite: level of detail and surfaces', () =>
{
    it('takes the highest LoD, or the highest at or below `lod`', () =>
    {
        const doc = file({}, ['1.2', '2.2']);
        expect(build(doc).shapes.toArray()[0].metadata.lod).toBe(2.2);
        expect(build(doc, { lod: 1.2 }).shapes.toArray()[0].metadata.lod).toBe(1.2);

        const between = build(doc, { lod: 2 });
        expect(between.shapes.toArray()[0].metadata.lod).toBe(1.2);
        expect(between.info.warnings.some(w => /no LoD 2/.test(w))).toBe(true);
    });

    it('splits into roof, wall and ground with `surfaces`, coloured', () =>
    {
        const shapes = build(file({ name: 'nr12' }), { surfaces: true }).shapes.toArray();
        expect(shapes.map((s: any) => s.name()).sort()).toEqual(['nr12_ground', 'nr12_roof', 'nr12_wall']);
        const roof = shapes.find((s: any) => s.metadata.surface === 'RoofSurface') as Solid;
        expect(roof.style.color).toBe('#b4553c');
        expect(roof.area()).toBeCloseTo(10 * 8 * 1e6, -3);
        expect(roof.bbox().min().z).toBeCloseTo(6000, 6);
    });

    it('triangulates a surface with a hole', () =>
    {
        const doc = {
            type: 'CityJSON', version: '2.0', transform: { scale: [1, 1, 1], translate: [0, 0, 0] }, metadata: { referenceSystem: RD_NAP },
            CityObjects: { P: { type: 'LandUse', attributes: { role: 'plot' }, geometry: [{ type: 'MultiSurface', lod: '1', boundaries: [[[0, 1, 2, 3], [4, 7, 6, 5]]] }] } },
            vertices: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [3, 3, 0], [6, 3, 0], [6, 6, 0], [3, 6, 0]],
        };
        const built = build(doc);
        expect(built.info.roles).toEqual({ plot: 1 });
        expect((built.shapes.toArray()[0] as Solid).area()).toBeCloseTo((100 - 9) * 1e6, -3);
    });
});

//// a real block ////

describe('CityJsonSite: 3D BAG and a GeoJSON plot together', () =>
{
    it('reads the Jordaan buildings with their roofs, lined up with the plot of SITE', () =>
    {
        const site = GeometryValue.build('SITE', GeometryValue.encode(SITE), {}, makeCtx().ctx);
        const city = build(CITY, { origin: 'SITE' }, 'mm', name => (name === 'SITE') ? { origin: site.info.origin, crs: site.info.crs } : undefined);

        expect(city.info.errors).toEqual([]);
        expect(city.info.crs).toBe('EPSG:7415');
        // RD + NAP lines up with RD New: no warning about CRSs
        expect(city.info.warnings.filter(w => /line up/.test(w))).toEqual([]);
        expect(city.info.origin.slice(0, 2)).toEqual(site.info.origin.slice(0, 2));
        expect(city.info.roles).toEqual({ building: 10 });

        // each building stands where SITE's footprint of it is, and is as high as 3D BAG says
        const footprints = new Map(site.shapes.toArray().map((s: any) => [s.metadata.id, s]));
        city.shapes.toArray().forEach((solid: any) =>
        {
            const footprint = footprints.get(solid.metadata.identificatie);
            expect(footprint).toBeDefined();
            const [a, b] = [solid.bbox().center(), footprint.bbox().center()];
            expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1000);      // within a metre (LoD 2.2 vs LoD 0)
            // 3D BAG's b3_h_dak_max comes from the point cloud, LoD 2.2's roof from fitted planes
            expect(Math.abs(solid.bbox().max().z / 1000 + site.info.origin[2] - solid.metadata.b3_h_dak_max)).toBeLessThan(1.5);
            expect(solid.volume()).toBeGreaterThan(0);
        });
    });
});
