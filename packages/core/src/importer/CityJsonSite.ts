/**
 *  importer/CityJsonSite.ts — a CityJSON read as a real place, like a GeoJSON (GeoJsonSite):
 *  buildings with their real roofs, at their real size, in the model's units.
 *
 *  Taken in three shapes:
 *
 *      - a CityJSON file ({ type: 'CityJSON', transform, metadata, CityObjects, vertices });
 *      - CityJSONL (CityJSON Text Sequences): a CityJSON header line, then one
 *        CityJSONFeature per line;
 *      - what the 3D BAG API returns: { type: 'FeatureCollection', metadata: <the CityJSON
 *        header>, features: [CityJSONFeature, ...] }.
 *
 *  Units: the vertices are integers × transform.scale + transform.translate, in the units of
 *  metadata.referenceSystem (an EPSG URL or URN). For 3D BAG that is EPSG:7415, RD New + NAP
 *  heights, in metres. Without a referenceSystem the numbers are read as metres, with a warning.
 *  Then on into the model as GeoJsonSite does: one CRS mapping, one origin (`origin: 'SITE'`
 *  shares a GeoJSON plot's), north along +Y.
 *
 *  What becomes of each city object (a Building with its BuildingParts, a Road, ...):
 *
 *      - one shape per top-level object, its parts' surfaces included;
 *      - of the level of detail (LoD) asked (`lod`, the highest at or below it), else the
 *        highest the object has: 3D BAG gives LoD 0 (footprint), 1.2, 1.3 and 2.2 (roofs);
 *      - its surfaces (MultiSurface, CompositeSurface, Solid, MultiSolid, CompositeSolid)
 *        as one mesh Solid, holes triangulated; with `surfaces: true`, one Solid per surface
 *        kind (roof, wall, ground, ...), coloured;
 *      - its attributes (and its parts') on the shape's metadata, with id, type, lod and role.
 */

import { Polygon, Solid } from '@archiyou/meshup';
import { GeoJsonSite, type GeoCrs, type GeoSite, type GeoSiteSettings, type Position } from './GeoJsonSite';

//// TYPES ////

export interface CitySiteSettings extends Omit<GeoSiteSettings, 'extrude' | 'faces'>
{
    /** The level of detail to take: the highest each object has at or below this one
     *  (default: the highest it has) */
    lod?: number | string
    /** One shape per surface kind (roof, wall, ground, ...), coloured, instead of one per object */
    surfaces?: boolean
}

interface CityObject
{
    type: string
    attributes?: Record<string, any>
    geometry?: Array<any>
    children?: Array<string>
    parents?: Array<string>
}

/** A set of city objects with the vertices they index (a file, or one CityJSONFeature) */
interface CityChunk
{
    objects: Record<string, CityObject>
    vertices: Array<Position>
}

/** A surface: its rings as points in the file's CRS, and its semantic kind */
interface CitySurface
{
    rings: Array<Array<Position>>
    kind?: string
}

/** City object type → role, as GeoJSON's `role` property */
const ROLES: Record<string, string> = {
    Building: 'building', BuildingPart: 'building', BuildingInstallation: 'building',
    Bridge: 'bridge', BridgePart: 'bridge', Tunnel: 'tunnel', TunnelPart: 'tunnel',
    Road: 'road', Railway: 'railway', TransportSquare: 'road', Waterway: 'water', WaterBody: 'water',
    SolitaryVegetationObject: 'vegetation', PlantCover: 'vegetation',
    LandUse: 'landuse', TINRelief: 'terrain', CityFurniture: 'furniture',
};

/** Surface kind → the end of the shape's name and its colour, with `surfaces` */
const SURFACES: Record<string, { name: string, color: string }> = {
    RoofSurface:          { name: 'roof',   color: '#b4553c' },
    WallSurface:          { name: 'wall',   color: '#dcd6cc' },
    GroundSurface:        { name: 'ground', color: '#80786e' },
    ClosureSurface:       { name: 'closure', color: '#c8c8c8' },
    OuterCeilingSurface:  { name: 'ceiling', color: '#c8c8c8' },
    OuterFloorSurface:    { name: 'floor',  color: '#c8c8c8' },
    Window:               { name: 'window', color: '#8fb4c8' },
    Door:                 { name: 'door',   color: '#7a5a3c' },
};
const OTHER_SURFACE = { name: 'surface', color: '#c8c8c8' };

//// CITY SITE ////

export class CityJsonSite
{
    /** Is this text a CityJSON (file, CityJSONL or a 3D BAG API answer)? */
    static detect(text: string): boolean
    {
        return /^\s*\{/.test(text) && /"type"\s*:\s*"CityJSON(Feature)?"/.test(text);
    }

    /** Read a CityJSON (text or object) as a site in model units */
    static read(json: string | object, settings: CitySiteSettings = {}, mmPerModelUnit = 1): GeoSite
    {
        const warnings: Array<string> = [];
        const { header, chunks } = CityJsonSite.parse(json);

        //// the city objects, each with the surfaces of its LoD ////

        const requested = CityJsonSite._lod(settings.lod);
        const fallbacks: Array<string> = [];
        let instances = 0, notSurfaces = 0;

        const items = chunks.flatMap(chunk =>
        {
            const top = Object.entries(chunk.objects).filter(([, o]) => !(o.parents ?? []).some(p => chunk.objects[p]));
            return top.map(([id, object]) =>
            {
                const family = CityJsonSite._family(id, chunk.objects);
                const geometries = family.flatMap(o => o.geometry ?? []);
                const lods = [...new Set(geometries.map(g => CityJsonSite._lod(g.lod)).filter(l => l !== undefined))] as Array<number>;
                const atOrBelow = (requested === undefined) ? lods : lods.filter(l => l <= requested + 1e-9);
                const lod = atOrBelow.length ? Math.max(...atOrBelow) : (lods.length ? Math.min(...lods) : undefined);
                if (requested !== undefined && lod !== undefined && Math.abs(lod - requested) > 1e-9) fallbacks.push(id);

                const surfaces = geometries
                    .filter(g => CityJsonSite._lod(g.lod) === lod)
                    .flatMap(g =>
                    {
                        if (g.type === 'GeometryInstance') { instances++; return []; }
                        const found = CityJsonSite._surfaces(g, chunk.vertices, header.transform);
                        if (found === undefined) { notSurfaces++; return []; }
                        return found;
                    });

                const attributes = Object.assign({}, ...family.slice(1).map(o => o.attributes ?? {}), object.attributes ?? {});
                return { id, object, lod, surfaces, attributes };
            });
        }).filter(item => item.surfaces.length > 0);

        if (fallbacks.length) warnings.push(`${fallbacks.length} object(s) have no LoD ${settings.lod}: the nearest one below (or their lowest) is used`);
        if (instances) warnings.push(`${instances} geometry instance(s) (templates) left out`);
        if (notSurfaces) warnings.push(`${notSurfaces} point or line geometry(s) left out: only surfaces make shapes`);

        const positions = items.flatMap(item => item.surfaces.flatMap(s => s.rings.flat()));
        if (positions.length === 0) throw new Error('the CityJSON has no surfaces');

        //// what the numbers are, the origin ////

        const named = header.metadata?.referenceSystem;
        const crs: GeoCrs = (settings.crs || named)
            ? GeoJsonSite.detectCrs(named, positions, settings.crs, warnings)
            : (warnings.push('the CityJSON names no reference system: coordinates read as metres'), { kind: 'projected' });

        const plot = items.find(item => item.attributes.role === 'plot');
        const { origin, scale, toModel, toSource } = GeoJsonSite.place({
            positions, crs, settings, mmPerModelUnit, warnings,
            plot: plot?.surfaces.flatMap(s => s.rings.flat()),
            plotGround: GeoJsonSite._number(plot?.attributes.ground ?? plot?.attributes.b3_h_maaiveld),
        });

        //// shapes ////

        const roles: Record<string, number> = {};
        let failed = 0;
        const shapes = items.flatMap(item =>
        {
            const role = String(item.attributes.role ?? ROLES[item.object.type] ?? item.object.type.toLowerCase());
            const own = item.attributes.name;
            const base = (typeof own === 'string' && own.trim()) ? own : `${role}_${roles[role] ?? 0}`;
            roles[role] = (roles[role] ?? 0) + 1;
            const metadata = { ...item.attributes, id: item.id, type: item.object.type, lod: item.lod, role };

            const groups = settings.surfaces
                ? Object.entries(CityJsonSite._groupBy(item.surfaces, s => s.kind ?? ''))
                : [['', item.surfaces] as [string, Array<CitySurface>]];

            return groups.flatMap(([kind, surfaces]) =>
            {
                try
                {
                    const solid = Solid.fromPolygons(surfaces.flatMap(s => CityJsonSite._faces(s, toModel)) as any);
                    const look = settings.surfaces ? (SURFACES[kind] ?? OTHER_SURFACE) : undefined;
                    solid.metadata = { ...metadata, ...(settings.surfaces ? { surface: kind || undefined } : {}) };
                    solid.name?.(look ? `${base}_${look.name}` : base);
                    if (look) solid.color(look.color);
                    return [solid];
                }
                catch (e)
                {
                    failed++;
                    return [];
                }
            });
        });
        if (failed) warnings.push(`${failed} object(s) could not be made into a mesh`);

        return {
            shapes, crs, scale, origin, toModel, toSource, roles, warnings,
            sourceUnits: (crs.kind === 'geographic') ? 'deg' : 'm',
            features: items.length,
            vertices: positions.length,
        };
    }

    //// THE FILE ////

    /** The header (transform, metadata) and the chunks of city objects with their vertices */
    static parse(json: string | object): { header: any, chunks: Array<CityChunk> }
    {
        const docs: Array<any> = (typeof json === 'object') ? [json] : CityJsonSite._json(json);
        const chunk = (d: any): CityChunk => ({ objects: d.CityObjects ?? {}, vertices: d.vertices ?? [] });

        const first = docs[0];
        if (first?.type === 'FeatureCollection' && first.metadata?.type === 'CityJSON')
        {
            // the 3D BAG API: the header as `metadata`, CityJSONFeatures as `features`
            return { header: first.metadata, chunks: (first.features ?? []).map(chunk) };
        }

        const header = docs.find(d => d?.type === 'CityJSON');
        const features = docs.filter(d => d?.type === 'CityJSONFeature');
        if (!header && !features.length) throw new Error('not a CityJSON');
        return {
            header: header ?? {},
            // a CityJSON file holds its own objects; in CityJSONL the header has none
            chunks: [...(header && Object.keys(header.CityObjects ?? {}).length ? [chunk(header)] : []), ...features.map(chunk)],
        };
    }

    /** One JSON document, or one per line (CityJSONL) */
    static _json(text: string): Array<any>
    {
        try { return [JSON.parse(text)]; }
        catch
        {
            return text.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
        }
    }

    /** An object and all its descendants */
    static _family(id: string, objects: Record<string, CityObject>, seen = new Set<string>()): Array<CityObject>
    {
        const object = objects[id];
        if (!object || seen.has(id)) return [];
        seen.add(id);
        return [object, ...(object.children ?? []).flatMap(child => CityJsonSite._family(child, objects, seen))];
    }

    /** The surfaces of a geometry, in the file's CRS; undefined for points and lines */
    static _surfaces(geometry: any, vertices: Array<Position>, transform?: { scale?: Array<number>, translate?: Array<number> }): Array<CitySurface> | undefined
    {
        const [sx, sy, sz] = transform?.scale ?? [1, 1, 1];
        const [tx, ty, tz] = transform?.translate ?? [0, 0, 0];
        const point = (i: number): Position =>
        {
            const v = vertices[i];
            if (!v) throw new Error(`vertex ${i} does not exist`);
            return [v[0] * sx + tx, v[1] * sy + ty, v[2] * sz + tz];
        };
        const kinds = (geometry.semantics?.surfaces ?? []).map((s: any) => s?.type);

        // the depth of nesting above a surface: MultiSurface 0, Solid 1, MultiSolid 2
        const depth = { MultiSurface: 0, CompositeSurface: 0, Solid: 1, MultiSolid: 2, CompositeSolid: 2 }[geometry.type as string];
        if (depth === undefined) return undefined;

        const walk = (boundaries: Array<any>, values: any, level: number): Array<CitySurface> =>
            boundaries.flatMap((b, i) => (level === 0)
                ? [{ rings: (b as Array<Array<number>>).map(ring => ring.map(point)), kind: kinds[values?.[i]] }]
                : walk(b, values?.[i], level - 1));

        return walk(geometry.boundaries ?? [], geometry.semantics?.values, depth);
    }

    //// MESH ////

    /** A surface as polygons in model units: as it is, or triangulated when it has holes */
    static _faces(surface: CitySurface, toModel: (p: Position) => [number, number, number]): Array<Array<Position>>
    {
        // CityJSON rings are open: the first point is not repeated at the end
        const [outer, ...holes] = surface.rings.map(ring => ring.map(toModel)).filter(r => r.length >= 3);
        if (!outer) return [];
        if (!holes.length) return [outer];

        const face = new Polygon(outer as any);
        holes.forEach(hole => face.addHole(hole as any));
        return face.triangulate().map(t => t.vertices().toArray().map((v: any) => v.toArray()));
    }

    static _lod(lod: unknown): number | undefined
    {
        return GeoJsonSite._number(lod);
    }

    static _groupBy<T>(items: Array<T>, key: (item: T) => string): Record<string, Array<T>>
    {
        return items.reduce((groups, item) =>
        {
            (groups[key(item)] ??= []).push(item);
            return groups;
        }, {} as Record<string, Array<T>>);
    }
}
