/**
 * tests/unit/importer/geoJsonSite.test.ts
 *
 * A GeoJSON read as a real place: its CRS (WGS84 degrees or a projected CRS in metres), metres
 * to model units, the origin on the plot's middle and ground, north along +Y, footprints
 * extruded by their height, 3D polygons as faces.
 */
import { beforeAll, describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

import { GeoJsonSite } from '../../../src/importer/GeoJsonSite';
import { GeometryValue } from '../../../src/importer/GeometryValue';
import { initAsync, ShapeCollection, Solid, Polygon, Curve } from '@archiyou/meshup';

beforeAll(async () => { await initAsync(); });

const SITE = readFileSync(new URL('../../fixtures/geometry-param/site-jordaan.geojson', import.meta.url), 'utf8');
const RD = { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::28992' } };

function makeCtx(units = 'mm')
{
    const messages: Array<{ level: string, msg: string }> = [];
    const log = (level: string) => (msg: string) => messages.push({ level, msg });
    const modeler = { units: () => units, group: () => new ShapeCollection() };
    return { messages, ctx: { modeler, console: { info: log('info'), warn: log('warn'), error: log('error') } } };
}

const build = (doc: object | string, settings: object = {}, units = 'mm') =>
    GeometryValue.build('SITE', GeometryValue.encode(typeof doc === 'string' ? doc : JSON.stringify(doc)), settings as any, makeCtx(units).ctx);

const square = (x: number, y: number, size: number, clockwise = false) =>
{
    const ring = [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]];
    return clockwise ? [...ring].reverse() : ring;
};
const feature = (coordinates: any, properties: object = {}, type = 'Polygon') => ({ type: 'Feature', properties, geometry: { type, coordinates } });
const collection = (features: Array<object>, crs: object | null = RD) => ({ type: 'FeatureCollection', ...(crs ? { crs } : {}), features });

const extent = (shape: any) => { const b = shape.bbox(); return ['x', 'y', 'z'].map(a => Math.round((b.max()[a] - b.min()[a]) * 1000) / 1000); };

//// real size ////

describe('GeoJsonSite: a real place at its real size', () =>
{
    it('reads the test site in RD New (metres): the plot in the middle of the model, sizes × 1000 in mm', () =>
    {
        const built = build(SITE);
        const doc = JSON.parse(SITE);
        const plotRing = doc.features[0].geometry.coordinates[0] as Array<Array<number>>;
        const width = Math.max(...plotRing.map(p => p[0])) - Math.min(...plotRing.map(p => p[0]));

        expect(built.info.crs).toBe('EPSG:28992');
        expect(built.info.sourceUnits).toBe('m');
        expect(built.info.scale).toBe(1000);
        expect(built.info.roles).toEqual({ plot: 1, building: 10 });

        const plot = built.shapes.toArray().find((s: any) => s.metadata.role === 'plot');
        expect(extent(plot)[0]).toBeCloseTo(width * 1000, 3);
        const middle = plot.bbox().center();
        expect(Math.abs(middle.x)).toBeLessThan(1e-6);
        expect(Math.abs(middle.y)).toBeLessThan(1e-6);

        // the origin is the plot's middle, in RD
        const xs = plotRing.map(p => p[0]), ys = plotRing.map(p => p[1]);
        expect(built.info.origin[0]).toBeCloseTo((Math.min(...xs) + Math.max(...xs)) / 2, 6);
        expect(built.info.origin[1]).toBeCloseTo((Math.min(...ys) + Math.max(...ys)) / 2, 6);
    });

    it('maps RD points both ways, in model units', () =>
    {
        const built = build(SITE, {}, 'cm');
        const [x0, y0, z0] = built.info.origin;
        expect(z0).toBe(0.28);                                     // the plot's ground (NAP)
        expect(built.toModel([x0 + 12.5, y0 - 3, z0 + 2])).toEqual([1250, -300, 200]);
        expect(built.toSource([1250, -300, 200])).toEqual([x0 + 12.5, y0 - 3, z0 + 2]);
    });

    it('projects WGS84 onto the plane at the origin: east and north in metres, both ways', () =>
    {
        // 0.001° of longitude and latitude at 52.37° N, from the WGS84 radii of curvature
        const [lon0, lat0] = [4.9, 52.37];
        const phi = lat0 * Math.PI / 180, e2 = 0.00669437999014;
        const N = 6378137 / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
        const M = 6378137 * (1 - e2) / (1 - e2 * Math.sin(phi) ** 2) ** 1.5;
        const east = N * Math.cos(phi) * 0.001 * Math.PI / 180;       // ~68 m
        const north = M * 0.001 * Math.PI / 180;                       // ~111 m

        const { toModel, toSource } = GeoJsonSite.mapping('geographic', [lon0, lat0, 0], 1000);
        const e = toModel([lon0 + 0.001, lat0, 0]);
        const n = toModel([lon0, lat0 + 0.001, 0]);
        expect(Math.abs(e[0] - east * 1000)).toBeLessThan(1);         // within a millimetre
        expect(Math.abs(e[1])).toBeLessThan(5);                        // the plane curves away a hair
        expect(Math.abs(n[1] - north * 1000)).toBeLessThan(1);

        const back = toSource(toModel([lon0 + 0.0012, lat0 - 0.0007, 3]));
        expect(back[0]).toBeCloseTo(lon0 + 0.0012, 10);
        expect(back[1]).toBeCloseTo(lat0 - 0.0007, 10);
        expect(back[2]).toBeCloseTo(3, 9);
    });

    it('takes degrees without a crs member (RFC 7946), and metres when the numbers are too large for degrees', () =>
    {
        const wgs = build(collection([feature([square(4.9, 52.37, 0.0001)], { role: 'plot' })], null));
        expect(wgs.info.crs).toBe('EPSG:4326');
        expect(wgs.info.sourceUnits).toBe('deg');
        expect(extent(wgs.shapes.toArray()[0])[1]).toBeCloseTo(11_131, -1);   // 0.0001° north ≈ 11.13 m

        const big = build(collection([feature([square(120_000, 487_000, 10)])], null));
        expect(big.info.sourceUnits).toBe('m');
        expect(big.info.warnings[0]).toMatch(/too large for degrees: read as metres/);
        expect(extent(big.shapes.toArray()[0])[0]).toBe(10_000);
    });
});

//// shapes ////

describe('GeoJsonSite: shapes', () =>
{
    it('keeps a polygon as a closed curve with its hole, or a face with `faces`', () =>
    {
        const ring = [square(0, 0, 10)[0], ...square(0, 0, 10).slice(1)];
        const doc = collection([feature([ring, square(4, 4, 2, true)])]);
        const curve = build(doc).shapes.toArray()[0] as Curve;
        expect(curve).toBeInstanceOf(Curve);
        expect(curve.holes().length).toBe(1);

        const face = build(doc, { faces: true }).shapes.toArray()[0] as Polygon;
        expect(face).toBeInstanceOf(Polygon);
        expect(face.holeCount()).toBe(1);
    });

    it('extrudes by `height`, and by 3D BAG roof minus ground, standing on its own ground; a clockwise ring too', () =>
    {
        const doc = collection([
            feature([square(0, 0, 10)], { role: 'plot', ground: 1 }),
            feature([square(20, 0, 10, true)], { height: 6, ground: 1 }),
            feature([square(40, 0, 10)], { b3_h_maaiveld: 1.5, b3_h_dak_max: 13.5 }),
        ]);
        const [plot, house, bag] = build(doc, { extrude: true }).shapes.toArray();

        expect(plot).toBeInstanceOf(Curve);                        // no height: stays a curve
        expect(house).toBeInstanceOf(Solid);
        expect(extent(house)).toEqual([10_000, 10_000, 6_000]);
        expect(house.volume()).toBeCloseTo(10 * 10 * 6 * 1e9, -6);  // positive: outward facing
        expect(house.bbox().min().z).toBeCloseTo(0, 6);             // its ground is the site's

        expect(extent(bag)[2]).toBeCloseTo(12_000, 3);
        expect(bag.bbox().min().z).toBeCloseTo(500, 3);             // 1.5 m ground, site at 1 m
    });

    it('cuts a courtyard out of an extruded footprint', () =>
    {
        const doc = collection([feature([square(0, 0, 10), square(3, 3, 4, true)], { height: 3 })]);
        const solid = build(doc, { extrude: true }).shapes.toArray()[0];
        expect(solid.volume()).toBeCloseTo((100 - 16) * 3 * 1e9, -7);
    });

    it('makes a 3D face of a polygon whose heights differ (a roof surface)', () =>
    {
        const roof = [[0, 0, 10], [10, 0, 10], [10, 5, 14], [0, 5, 14], [0, 0, 10]];
        const doc = collection([feature([square(0, 0, 10).map(p => [...p, 10])], { role: 'plot' }), feature([roof])]);
        const shapes = build(doc).shapes.toArray();
        const face = shapes[1];
        expect(face).toBeInstanceOf(Polygon);
        expect(extent(face)).toEqual([10_000, 5_000, 4_000]);
        expect(face.bbox().min().z).toBeCloseTo(0, 6);              // the plot's height is the ground
    });

    it('keeps the properties on the shapes and reports what it left out', () =>
    {
        const doc = collection([feature([square(0, 0, 10)], { role: 'plot', id: 'P1' }), feature([5, 5], {}, 'Point')]);
        const built = build(doc);
        expect(built.shapes.toArray()[0].metadata).toMatchObject({ role: 'plot', id: 'P1' });
        expect(built.info.warnings.some(w => /1 point feature/.test(w))).toBe(true);
    });
});

describe('GeoJsonSite: select and the plot', () =>
{
    it('keeps only the roles `select` names, around the same origin, and gives the plot its properties', () =>
    {
        const all = build(SITE);
        const buildings = build(SITE, { select: ['building'] });
        expect(buildings.info.roles).toEqual({ building: 10 });
        expect(buildings.info.origin).toEqual(all.info.origin);
        expect(all.info.plot).toEqual({ role: 'plot', height: 0.1, ground: 0.28 });
    });
});
