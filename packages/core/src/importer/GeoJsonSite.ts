/**
 *  importer/GeoJsonSite.ts — a GeoJSON read as a real place: at its real size, in the model's
 *  units, around a chosen origin, with north along +Y.
 *
 *  GeoJSON has no unit field; its coordinate reference system (CRS) says what the numbers are:
 *
 *      - WGS84 (RFC 7946, the default): lon/lat in degrees and an optional height in metres.
 *        Projected onto the plane that touches the earth at the origin (east, north), which is
 *        exact at the origin and well under a millimetre off over a few hundred metres.
 *      - A projected CRS in metres, named in the old `crs` member that PDOK, QGIS and ogr2ogr
 *        still write (EPSG:28992 RD New, EPSG:7415 RD + NAP, UTM, ...): used as it is.
 *      - No `crs` member but numbers too large for degrees: read as metres, with a warning.
 *
 *  Then metres → model units, relative to the origin:
 *
 *      - x, y: the middle of the feature with `role: 'plot'`, else of everything;
 *      - z: the ground (`ground` or 3D BAG's `b3_h_maaiveld` on that feature), else the lowest
 *        height in the file, else 0. So the ground is at z = 0 in the model.
 *
 *  What becomes of each geometry:
 *
 *      - Polygon: a closed curve with its holes (a face with `faces`), standing on its own
 *        ground; extruded to a solid with `extrude` when it has a height;
 *      - Polygon with heights that differ (PolygonZ, e.g. roof surfaces): a 3D face as given;
 *      - LineString: an open curve;
 *      - Multi* and GeometryCollection: their parts; Point: left out.
 *
 *  Feature properties are kept on every shape's metadata, as $import() does.
 */

import { Curve, Polygon, Solid } from '@archiyou/meshup';

//// TYPES ////

export type GeoCrsKind = 'geographic' | 'projected';

export interface GeoCrs
{
    /** 'EPSG:28992', 'EPSG:4326', ... or undefined when the file names none */
    name?: string
    kind: GeoCrsKind
}

export interface GeoSiteSettings
{
    /** Override the CRS the file names (or does not): 'EPSG:28992', 'EPSG:4326', ... */
    crs?: string
    /** 'plot' (default), 'center', a point in the file's own coordinates, or the origin of
     *  another site given as { origin, crs } (another geometry param, see GeometryValue) */
    origin?: 'plot' | 'center' | Array<number> | { origin: Array<number>, crs?: string }
    /** Extrude polygons to solids: true takes `height` (above the feature's ground), else
     *  3D BAG's `b3_h_dak_max` (minus `b3_h_maaiveld`); a string names the height property */
    extrude?: boolean | string
    /** Polygons as faces instead of closed curves */
    faces?: boolean
    /** Build at a scale that makes the largest side this long (model units) instead of the
     *  real size: a fit for looking at, made while building, since scaling curves afterwards
     *  by a tiny factor is refused by the kernel */
    targetSize?: number
    /** Keep only these: a feature or city object whose role, name, id, type or group is in the
     *  list. The plot still sets the origin when it is left out */
    select?: Array<string>
}

export interface GeoSite
{
    shapes: Array<any>
    crs: GeoCrs
    /** 'deg' or 'm' */
    sourceUnits: string
    /** Model units per metre */
    scale: number
    /** The model's origin in the file's coordinates (lon, lat, h or x, y, z) */
    origin: [number, number, number]
    toModel: (p: Array<number>) => [number, number, number]
    toSource: (p: Array<number>) => [number, number, number]
    /** Number of shapes per role ('plot', 'building', ... and '' for none) */
    roles: Record<string, number>
    /** The properties (GeoJSON) or attributes (CityJSON) of the plot, when there is one */
    plot?: Record<string, any>
    features: number
    vertices: number
    warnings: Array<string>
}

export type Position = Array<number>;
interface Feature { geometry: any, properties: Record<string, any> }

/** CRSs that are geographic (degrees); everything else named is taken as metres */
const GEOGRAPHIC = new Set(['4326', '4258', '4979', '4937', 'CRS84', '4269', '4283']);

/** Compound or 3D CRSs → their horizontal CRS */
const HORIZONTAL: Record<string, string> = { 'EPSG:7415': 'EPSG:28992', 'EPSG:4979': 'EPSG:4326', 'EPSG:4937': 'EPSG:4258', 'CRS84': 'EPSG:4326' };

/** WGS84 ellipsoid */
const WGS84_A = 6378137;
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = WGS84_F * (2 - WGS84_F);

//// GEO SITE ////

export class GeoJsonSite
{
    /** Read a GeoJSON (text or object) as a site in model units */
    static read(json: string | object, settings: GeoSiteSettings = {}, mmPerModelUnit = 1): GeoSite
    {
        const warnings: Array<string> = [];
        const doc: any = (typeof json === 'string') ? JSON.parse(json) : json;
        if (!doc || typeof doc !== 'object') throw new Error('not a GeoJSON object');

        const features = GeoJsonSite._features(doc);
        const positions = features.flatMap(f => GeoJsonSite._positions(f.geometry));
        if (positions.length === 0) throw new Error('the GeoJSON has no coordinates');

        //// what the numbers are ////

        const crs = GeoJsonSite.detectCrs(doc?.crs?.properties?.name, positions, settings.crs, warnings);

        //// the origin, file ↔ model ////

        const plot = features.find(f => f.properties?.role === 'plot');
        const groundOf = (f?: Feature) => GeoJsonSite._number(f?.properties?.ground ?? f?.properties?.b3_h_maaiveld);
        const { origin, scale: fitted, toModel, toSource, ground } = GeoJsonSite.place({
            positions, crs, settings, mmPerModelUnit, warnings,
            plot: plot ? GeoJsonSite._positions(plot.geometry) : undefined,
            plotGround: groundOf(plot),
        });

        //// shapes ////

        const roles: Record<string, number> = {};
        const kept = features.filter(f => GeoJsonSite.selected(settings.select, [f.properties?.role, f.properties?.name, (f as any).id]));
        const shapes = kept.flatMap(feature =>
        {
            const made = GeoJsonSite._shapes(feature, toModel, fitted, settings, ground, warnings);
            const role = String(feature.properties?.role ?? '');
            made.forEach(shape =>
            {
                // named after the feature's `name`, else its role and a number per role
                const own = feature.properties?.name;
                shape.metadata = { ...(shape.metadata ?? {}), ...(feature.properties ?? {}) };
                shape.name?.((typeof own === 'string' && own.trim()) ? own : `${role || 'shape'}_${roles[role] ?? 0}`);
                roles[role] = (roles[role] ?? 0) + 1;
            });
            return made;
        });

        const points = features.filter(f => /Point/.test(f.geometry?.type ?? '')).length;
        if (points > 0) warnings.push(`${points} point feature(s) left out: only lines and polygons make shapes`);

        return {
            shapes, crs, scale: fitted, origin, toModel, toSource, roles, warnings,
            plot: plot?.properties ? { ...plot.properties } : undefined,
            sourceUnits: (crs.kind === 'geographic') ? 'deg' : 'm',
            features: features.length,
            vertices: positions.length,
        };
    }

    //// PLACE ////

    /** Where the model's origin sits in the file, and the mapping both ways:
     *      - x, y: given, shared with another site, the middle of the plot, or of everything;
     *      - z: the plot's ground, else the lowest height, else 0.
     *  With `targetSize`, the scale makes the largest side that long instead of real. */
    static place(args: { positions: Array<Position>, crs: GeoCrs, settings: GeoSiteSettings, mmPerModelUnit: number,
        warnings: Array<string>, plot?: Array<Position>, plotGround?: number })
    {
        const { positions, crs, settings, mmPerModelUnit, warnings, plot, plotGround } = args;
        const scale = 1000 / mmPerModelUnit;     // model units per metre

        const heights = positions.map(p => p[2]).filter(z => Number.isFinite(z)) as Array<number>;
        const ground = plotGround ?? (heights.length ? Math.min(...heights) : undefined) ?? 0;

        const middle = (ps: Array<Position>): [number, number] =>
        {
            const xs = ps.map(p => p[0]), ys = ps.map(p => p[1]);
            return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
        };
        const given = settings.origin;
        const origin: [number, number, number] =
            (Array.isArray(given)) ? [given[0], given[1], given[2] ?? ground]
            : (given && typeof given === 'object') ? GeoJsonSite._sharedOrigin(given, crs, ground, warnings)
            : (given === 'center' || !plot?.length) ? [...middle(positions), ground]
            : [...middle(plot), ground];

        const real = GeoJsonSite.mapping(crs.kind, origin, scale);
        const fitted = (settings.targetSize && settings.targetSize > 0)
            ? scale * settings.targetSize / GeoJsonSite._largestSide(positions.map(p => real.toModel(p)))
            : scale;
        const { toModel, toSource } = (fitted === scale) ? real : GeoJsonSite.mapping(crs.kind, origin, fitted);
        return { origin, scale: fitted, toModel, toSource, ground };
    }

    /** Is a feature or city object with these names (role, name, id, type, groups) kept by
     *  `select`? Everything is, without one */
    static selected(select: Array<string> | undefined, names: Array<unknown>): boolean
    {
        if (!Array.isArray(select) || select.length === 0) return true;
        return names.some(n => (typeof n === 'string' || typeof n === 'number') && select.includes(String(n)));
    }

    //// CRS ////

    /** The CRS: given, named in the file (GeoJSON's `crs` member, CityJSON's referenceSystem),
     *  or told by the size of the numbers */
    static detectCrs(inFile: unknown, positions: Array<Position>, override: string | undefined, warnings: Array<string>): GeoCrs
    {
        const named = override ?? inFile;
        if (typeof named === 'string' && named.trim())
        {
            const code = named.match(/(?:EPSG(?:::?|:\d*:)|EPSG\/0\/)(\d+)/i)?.[1] ?? (/CRS84/i.test(named) ? 'CRS84' : undefined);
            if (!code)
            {
                warnings.push(`unknown CRS "${named}": coordinates read as metres`);
                return { name: named, kind: 'projected' };
            }
            return { name: code === 'CRS84' ? 'CRS84' : `EPSG:${code}`, kind: GEOGRAPHIC.has(code) ? 'geographic' : 'projected' };
        }

        const outside = positions.some(p => Math.abs(p[0]) > 180 || Math.abs(p[1]) > 90);
        if (outside)
        {
            warnings.push('the GeoJSON names no CRS but its numbers are too large for degrees: read as metres');
            return { kind: 'projected' };
        }
        return { name: 'EPSG:4326', kind: 'geographic' };
    }

    /** The horizontal CRS of a compound one: RD + NAP (EPSG:7415, what 3D BAG uses) lines up
     *  with RD New (EPSG:28992, what PDOK's parcels use), and 3D WGS84 with 2D */
    static horizontal(name: string): string
    {
        return HORIZONTAL[name] ?? name;
    }

    /** The origin of another site, when it is in the same CRS */
    static _sharedOrigin(other: { origin: Array<number>, crs?: string }, crs: GeoCrs, ground: number, warnings: Array<string>): [number, number, number]
    {
        if (other.crs && crs.name && GeoJsonSite.horizontal(other.crs) !== GeoJsonSite.horizontal(crs.name))
        {
            warnings.push(`the origin comes from a site in ${other.crs}, this one is in ${crs.name}: they do not line up (convert both to one CRS)`);
        }
        return [other.origin[0], other.origin[1], other.origin[2] ?? ground];
    }

    //// MAPPING ////

    /** File coordinates ↔ model coordinates. Geographic: east/north on the plane that touches
     *  the WGS84 ellipsoid at the origin, heights relative to the origin's. Projected: metres
     *  relative to the origin. Both then × scale (model units per metre). */
    static mapping(kind: GeoCrsKind, origin: [number, number, number], scale: number)
    {
        if (kind === 'projected')
        {
            return {
                toModel: (p: Array<number>): [number, number, number] =>
                    [((p[0] ?? 0) - origin[0]) * scale + 0, ((p[1] ?? 0) - origin[1]) * scale + 0, ((p[2] ?? origin[2]) - origin[2]) * scale + 0],
                toSource: (p: Array<number>): [number, number, number] =>
                    [(p[0] ?? 0) / scale + origin[0], (p[1] ?? 0) / scale + origin[1], (p[2] ?? 0) / scale + origin[2]],
            };
        }

        const o = GeoJsonSite._ecef(origin[0], origin[1], 0);
        const [lam, phi] = [origin[0], origin[1]].map(d => d * Math.PI / 180);
        const [sl, cl, sp, cp] = [Math.sin(lam), Math.cos(lam), Math.sin(phi), Math.cos(phi)];

        return {
            toModel: (p: Array<number>): [number, number, number] =>
            {
                const q = GeoJsonSite._ecef(p[0] ?? 0, p[1] ?? 0, 0);
                const [dx, dy, dz] = [q[0] - o[0], q[1] - o[1], q[2] - o[2]];
                const east = -sl * dx + cl * dy;
                const north = -sp * cl * dx - sp * sl * dy + cp * dz;
                return [east * scale + 0, north * scale + 0, ((p[2] ?? origin[2]) - origin[2]) * scale + 0];
            },
            toSource: (p: Array<number>): [number, number, number] =>
            {
                // back from the tangent plane onto the ellipsoid: the point on the plane, then
                // the ellipsoid point straight below it (the plane's normal at the origin)
                const [e, n] = [(p[0] ?? 0) / scale, (p[1] ?? 0) / scale];
                const onPlane = [o[0] - sl * e - sp * cl * n, o[1] + cl * e - sp * sl * n, o[2] + cp * n];
                const [lon, lat] = GeoJsonSite._geodetic(onPlane);
                return [lon, lat, (p[2] ?? 0) / scale + origin[2]];
            },
        };
    }

    /** lon/lat (degrees), height (m) → earth-centred x, y, z (m) */
    static _ecef(lon: number, lat: number, h: number): [number, number, number]
    {
        const [lam, phi] = [lon, lat].map(d => d * Math.PI / 180);
        const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * Math.sin(phi) ** 2);
        return [(n + h) * Math.cos(phi) * Math.cos(lam), (n + h) * Math.cos(phi) * Math.sin(lam), (n * (1 - WGS84_E2) + h) * Math.sin(phi)];
    }

    /** Earth-centred x, y, z (m) → lon, lat (degrees); a few fixed-point steps are exact to
     *  far below a millimetre for points near the surface */
    static _geodetic(p: Array<number>): [number, number]
    {
        const [x, y, z] = p;
        const r = Math.hypot(x, y);
        const lat = [0, 1, 2, 3, 4].reduce(phi =>
        {
            const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * Math.sin(phi) ** 2);
            return Math.atan2(z + WGS84_E2 * n * Math.sin(phi), r);
        }, Math.atan2(z, r * (1 - WGS84_E2)));
        return [Math.atan2(y, x) * 180 / Math.PI, lat * 180 / Math.PI];
    }

    //// SHAPES ////

    static _shapes(feature: Feature, toModel: (p: Position) => [number, number, number], scale: number,
        settings: GeoSiteSettings, siteGround: number, warnings: Array<string>): Array<any>
    {
        const geometry = feature.geometry;
        const props = feature.properties ?? {};
        // a feature stands on its own ground when it says so (3D BAG does), else on the site's
        const ground = GeoJsonSite._number(props.ground ?? props.b3_h_maaiveld) ?? siteGround;
        const lift = (p: Position): Position => (Number.isFinite(p[2])) ? p : [p[0], p[1], ground];

        const polygon = (rings: Array<Array<Position>>): Array<any> =>
        {
            // outer ring counter-clockwise and holes clockwise, seen from above: files come in
            // both, and an extrusion takes its caps' facing from the ring's turning direction
            const [outer, ...holes] = rings
                .map(ring => GeoJsonSite._open(ring).map(lift).map(toModel))
                .map((ring, i) => (GeoJsonSite._area(ring) < 0) === (i === 0) ? [...ring].reverse() : ring);
            if (!outer || outer.length < 3) return [];

            const zs = outer.map(p => p[2]);
            const flat = Math.max(...zs) - Math.min(...zs) < 1e-6;
            try
            {
                if (!flat)
                {
                    // PolygonZ: a face in 3D as the file gives it (a roof surface, say)
                    const face = new Polygon(outer);
                    holes.filter(h => h.length >= 3).forEach(h => face.addHole(h));
                    return [face];
                }

                const height = GeoJsonSite._height(props, settings.extrude);
                const curve = Curve.Polyline([...outer, outer[0]]);
                const holeCurves = holes.filter(h => h.length >= 3).map(h => Curve.Polyline([...h, h[0]]));

                if (height !== undefined && height > 0)
                {
                    return [GeoJsonSite._extrude(curve, holeCurves, height * scale, warnings)].filter(s => s);
                }
                holeCurves.forEach(h => curve.addHole(h));
                return [settings.faces ? curve.toFace() : curve].filter(s => s);
            }
            catch (e)
            {
                warnings.push(`a polygon could not be made (${(e as Error).message})`);
                return [];
            }
        };

        const line = (positions: Array<Position>): Array<any> =>
        {
            try { return (positions.length >= 2) ? [Curve.Polyline(positions.map(lift).map(toModel))] : []; }
            catch (e) { warnings.push(`a line could not be made (${(e as Error).message})`); return []; }
        };

        switch (geometry?.type)
        {
            case 'Polygon':            return polygon(geometry.coordinates ?? []);
            case 'MultiPolygon':       return (geometry.coordinates ?? []).flatMap(polygon);
            case 'LineString':         return line(geometry.coordinates ?? []);
            case 'MultiLineString':    return (geometry.coordinates ?? []).flatMap(line);
            case 'GeometryCollection': return (geometry.geometries ?? []).flatMap((g: any) => GeoJsonSite._shapes({ geometry: g, properties: props }, toModel, scale, settings, siteGround, warnings));
            default:                   return [];
        }
    }

    /** A footprint as a solid, straight up; a courtyard (hole) is cut out of it */
    static _extrude(outline: Curve, holes: Array<Curve>, height: number, warnings: Array<string>): any
    {
        const up: [number, number, number] = [0, 0, 1];
        const solid = outline.extrude(height, up) as Solid;
        if (!holes.length) return solid;
        try
        {
            return holes.reduce((s: any, hole) => s.subtract(hole.extrude(height, up)), solid);
        }
        catch (e)
        {
            warnings.push(`a courtyard could not be cut out (${(e as Error).message}): kept solid`);
            return solid;
        }
    }

    /** The height to extrude a feature to, in metres above its ground, or undefined */
    static _height(props: Record<string, any>, extrude: GeoSiteSettings['extrude']): number | undefined
    {
        if (!extrude) return undefined;
        if (typeof extrude === 'string') return GeoJsonSite._number(props[extrude]);
        const relative = GeoJsonSite._number(props.height);
        if (relative !== undefined) return relative;
        const roof = GeoJsonSite._number(props.b3_h_dak_max);
        const ground = GeoJsonSite._number(props.b3_h_maaiveld);
        return (roof !== undefined && ground !== undefined) ? roof - ground : undefined;
    }

    //// GEOJSON STRUCTURE ////

    static _features(doc: any): Array<Feature>
    {
        if (doc.type === 'FeatureCollection') return (doc.features ?? []).flatMap((f: any) => GeoJsonSite._features(f));
        if (doc.type === 'Feature') return doc.geometry ? [{ geometry: doc.geometry, properties: doc.properties ?? {} }] : [];
        return doc.type ? [{ geometry: doc, properties: {} }] : [];
    }

    /** Every position of a geometry, as numbers */
    static _positions(geometry: any): Array<Position>
    {
        if (!geometry) return [];
        if (geometry.type === 'GeometryCollection') return (geometry.geometries ?? []).flatMap((g: any) => GeoJsonSite._positions(g));
        const walk = (c: any): Array<Position> => (Array.isArray(c) && typeof c[0] === 'number') ? [c as Position] : (Array.isArray(c) ? c.flatMap(walk) : []);
        return walk(geometry.coordinates);
    }

    /** A ring without its closing point (GeoJSON repeats the first point at the end) */
    static _open(ring: Array<Position>): Array<Position>
    {
        const [first, last] = [ring[0], ring[ring.length - 1]];
        const closed = ring.length > 1 && first && last && first[0] === last[0] && first[1] === last[1] && first[2] === last[2];
        return closed ? ring.slice(0, -1) : ring;
    }

    /** The largest side of the box around some points (1 when they have no extent) */
    static _largestSide(points: Array<Array<number>>): number
    {
        const side = [0, 1, 2].map(i =>
        {
            const vs = points.map(p => p[i] ?? 0);
            return Math.max(...vs) - Math.min(...vs);
        });
        return Math.max(...side) || 1;
    }

    /** Signed area of a ring seen from above: positive when it turns counter-clockwise */
    static _area(ring: Array<Array<number>>): number
    {
        return ring.reduce((sum, p, i) =>
        {
            const q = ring[(i + 1) % ring.length];
            return sum + (p[0] * q[1] - q[0] * p[1]);
        }, 0) / 2;
    }

    static _number(v: unknown): number | undefined
    {
        const n = (typeof v === 'string' && v.trim() !== '') ? Number(v) : v;
        return (typeof n === 'number' && Number.isFinite(n)) ? n : undefined;
    }
}
