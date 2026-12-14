/**
 *  importer/GeometryValue.ts — the value of a 'geometry' param, and the geometry it makes.
 *
 *  A geometry param carries the file itself, as one string:
 *
 *      - base64 or base64url of the file's bytes,
 *      - optionally gzipped first (recognised by its 1f 8b header),
 *      - optionally with the `data:<mime>;base64,` prefix a browser's FileReader gives.
 *
 *  Nothing is fetched or cached: the value is decoded and parsed synchronously when the
 *  script first reads `$NAME`, every run. The parsing is meshup's Importer, as for $import().
 *
 *  Sizes are kept real. Each format says (or implies) its unit: SVG through width/height and
 *  viewBox, DXF through $INSUNITS, glTF is metres, 3MF/AMF name theirs. That unit is converted
 *  to the model's (modeler.units(), mm by default). Nothing is fitted unless the param asks
 *  (`fit`), and every step is reported in `info` so the script can map points both ways.
 */

import { Importer as MeshupImporter, ShapeCollection, Curve, Solid } from '@archiyou/meshup';
import type { ImportFormat } from '@archiyou/meshup';
import { gunzipSync, gzipSync, unzipSync } from 'fflate';

import { MM_PER_UNIT } from '../units/UnitConverter';
import { GEOMETRY_MAX_BYTES } from '../execution/ScriptParam';
import { GeoJsonSite, type GeoSite, type GeoSiteSettings } from './GeoJsonSite';
import { CityJsonSite, type CitySiteSettings } from './CityJsonSite';
import type { ModelUnits } from '../modeler/types';

//// TYPES ////

/** A format a geometry param takes: what meshup's importer reads, and CityJSON */
export type GeometryFormat = ImportFormat | 'cityjson';

/** What a geometry param's definition can say about its value. Lives in param.schema. */
export interface GeometryParamSettings
{
    /** Allowed formats; all importable formats when left out */
    formats?: Array<GeometryFormat>
    /** 2: curves and faces only, a solid is refused. 3: a flat result gives a warning */
    dims?: 2 | 3
    /** Largest decoded file, in bytes */
    maxBytes?: number
    /** Most vertices (curve points, mesh vertices) after parsing */
    maxVertices?: number
    /** Most shapes after parsing */
    maxFeatures?: number
    /** Scale into this box ([w, h] or [w, h, d], model units), keeping proportions */
    fit?: Array<number>
    /** Turn SVG's y-down into y-up (default true; SVG only) */
    flipY?: boolean
    /** Move the middle of the bounding box to the origin (default true) */
    center?: boolean
    /** Closed curves become faces, with the curves inside them as holes (default false) */
    faces?: boolean
    /** GeoJSON, CityJSON: override the CRS the file names, e.g. 'EPSG:28992' */
    crs?: string
    /** GeoJSON, CityJSON: 'plot' (default), 'center', a point in the file's coordinates, or the name of
     *  another geometry param whose origin to share (both must be in one CRS) */
    origin?: 'plot' | 'center' | Array<number> | string
    /** GeoJSON: extrude polygons by their height (true: `height`, else 3D BAG's roof height), or
     *  name the height property */
    extrude?: boolean | string
    /** CityJSON: the level of detail, e.g. 2.2 (the highest each object has at or below it;
     *  default its highest) */
    lod?: number | string
    /** CityJSON: one shape per surface kind (roof, wall, ground), coloured */
    surfaces?: boolean
    /** GeoJSON, CityJSON: keep only the features or city objects whose role, name, id, type or
     *  group is in this list, e.g. ['plot', 'neighbours'] */
    select?: Array<string>
}

/** What the script can read about a built geometry param: $PARAMS.NAME.info */
export interface GeometryParamInfo
{
    name: string
    /** No value, or a value that was refused (see errors) */
    empty: boolean
    format?: GeometryFormat
    /** Decoded size of the file */
    bytes: number
    /** Unit of the file's coordinates ('mm', 'px', 'm', 'deg', ...), undefined when it has none */
    sourceUnits?: string
    /** GeoJSON, CityJSON: the coordinate reference system, e.g. 'EPSG:28992' */
    crs?: string
    /** GeoJSON, CityJSON: number of features per role ('plot', 'building', ...) */
    roles?: Record<string, number>
    /** GeoJSON, CityJSON: the properties or attributes of the plot (the feature with role 'plot') */
    plot?: Record<string, any>
    /** Unit of the model ('mm' unless the script set another) */
    units: ModelUnits
    /** One file unit in model units, fit included (GeoJSON: one metre in model units) */
    scale: number
    /** The point of the file (in its own coordinates) that sits at the model's origin */
    origin: [number, number, number]
    /** Direction of the file's +Y in the model: [0, 1, 0], or [0, -1, 0] when nothing flipped
     *  a y-down file */
    north: [number, number, number]
    /** Bounding box in model units, after all steps */
    bbox?: { min: [number, number, number], max: [number, number, number] }
    shapes: number
    vertices: number
    /** Closed and open curves */
    closed: number
    open: number
    warnings: Array<string>
    errors: Array<string>
}

/** The result of building a geometry param */
export interface GeometryBuild
{
    shapes: ShapeCollection
    info: GeometryParamInfo
    /** A point in the file's coordinates → model coordinates */
    toModel: (p: Array<number>) => [number, number, number]
    /** A point in model coordinates → the file's coordinates */
    toSource: (p: Array<number>) => [number, number, number]
}

/** Host handles used while building */
export interface GeometryBuildContext
{
    modeler?: any   // core Modeler: group(), units()
    console?: any   // Archiyou console: warn/error/info
    /** The origin and CRS of another geometry param, for `origin: '<NAME>'` */
    originOf?: (name: string) => { origin: Array<number>, crs?: string } | undefined
}

/** A decoded value */
export interface DecodedGeometryValue
{
    bytes: Uint8Array
    /** Mime type from a data: prefix */
    mime?: string
    gzipped: boolean
}

/** Mime type → format, for the hint a data: URI gives */
const MIME_TO_FORMAT: Record<string, GeometryFormat> = {
    'application/city+json': 'cityjson',
    'image/svg+xml': 'svg',
    'application/geo+json': 'geojson',
    'application/vnd.geo+json': 'geojson',
    'image/vnd.dxf': 'dxf',
    'application/dxf': 'dxf',
    'model/stl': 'stl',
    'application/sla': 'stl',
    'model/obj': 'obj',
    'model/gltf-binary': 'glb',
    'model/gltf+json': 'gltf',
    'model/3mf': '3mf',
    'application/x-amf': 'amf',
};

/** DXF $INSUNITS codes we can convert; 0 is unitless */
const DXF_INSUNITS: Record<number, string> = {
    1: 'inch', 2: 'feet', 3: 'mi', 4: 'mm', 5: 'cm', 6: 'm', 7: 'km', 10: 'yd', 14: 'dm',
};

/** Unit names in 3MF and AMF files */
const XML_MODEL_UNITS: Record<string, string> = {
    micron: 'micron', millimeter: 'mm', centimeter: 'cm', meter: 'm', inch: 'inch', foot: 'feet', feet: 'feet',
};

/** SVG and CSS length units in mm */
const CSS_MM: Record<string, number> = {
    mm: 1, cm: 10, q: 0.25, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96, '': 25.4 / 96,
};

/** Millimetres per unit, the model's units plus the few only files use */
export const MM_PER: Record<string, number> = { ...MM_PER_UNIT, micron: 0.001 };

const AXES = ['x', 'y', 'z'] as const;

//// GEOMETRY VALUE ////

export class GeometryValue
{
    static MAX_BYTES = GEOMETRY_MAX_BYTES;
    static MAX_VERTICES = 200_000;
    static MAX_FEATURES = 5_000;
    /** A 3MF (a zip) may unpack to this many times maxBytes */
    static ZIP_FACTOR = 10;

    //// DECODE / ENCODE ////

    /** The format of a file: a data: URI's mime type, else sniffed from the content */
    static detectFormat(bytes: Uint8Array, mime?: string): GeometryFormat | undefined
    {
        const hinted = MIME_TO_FORMAT[mime ?? ''];
        if (hinted) return hinted;
        // CityJSON before meshup's sniffing, which would take any JSON for a GeoJSON
        const first = bytes.find(b => b > 0x20);
        if (first === 0x7b && CityJsonSite.detect(new TextDecoder().decode(bytes))) return 'cityjson';
        return MeshupImporter.detectFormat(bytes);
    }

    /** A value given as bytes ({ bytes, mime }), not as base64; undefined for anything else */
    static _bytesValue(value: unknown): DecodedGeometryValue | undefined
    {
        const v = value as { bytes?: unknown, mime?: unknown };
        if (!v || typeof v !== 'object' || !(v.bytes instanceof Uint8Array)) return undefined;
        const mime = (typeof v.mime === 'string' && v.mime) ? v.mime.split(';')[0].trim().toLowerCase() : undefined;
        return { bytes: v.bytes, mime, gzipped: false };
    }

    /** A param value → the file's bytes. Throws on a value that is not base64. */
    static decode(value: string, maxBytes: number = GeometryValue.MAX_BYTES): DecodedGeometryValue
    {
        const trimmed = value.trim();
        const dataUri = trimmed.match(/^data:([^;,]*)(?:;[^,]*)?,/i);
        const mime = dataUri?.[1]?.toLowerCase() || undefined;
        const encoded = (dataUri ? trimmed.slice(dataUri[0].length) : trimmed).replace(/\s+/g, '');

        if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(encoded) || encoded.length === 0)
        {
            throw new Error('the value is not base64 (give the file as base64 or base64url, optionally gzipped)');
        }

        const standard = encoded.replace(/-/g, '+').replace(/_/g, '/');
        const padded = standard.padEnd(Math.ceil(standard.length / 4) * 4, '=');
        const raw = Uint8Array.from(atob(padded), c => c.charCodeAt(0));

        const gzipped = raw.length > 18 && raw[0] === 0x1f && raw[1] === 0x8b;
        if (!gzipped)
        {
            return { bytes: raw, mime, gzipped };
        }

        // gzip ends with the unpacked size (mod 2^32): refuse a bomb before unpacking it
        const unpacked = new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getUint32(raw.byteLength - 4, true);
        if (unpacked > maxBytes)
        {
            throw new Error(`the file unpacks to ${GeometryValue._kb(unpacked)}, more than the ${GeometryValue._kb(maxBytes)} allowed`);
        }
        return { bytes: gunzipSync(raw), mime, gzipped };
    }

    /** A file → a param value: gzip (when it makes it smaller) + base64url */
    static encode(data: Uint8Array | string, options: { gzip?: boolean } = {}): string
    {
        const bytes = (typeof data === 'string') ? new TextEncoder().encode(data) : data;
        const zipped = (options.gzip === false) ? bytes : gzipSync(bytes, { level: 9, mtime: 0 });
        const chosen = (zipped.length < bytes.length) ? zipped : bytes;

        // btoa takes a binary string; build it in chunks so large files do not overflow the stack
        const CHUNK = 0x8000;
        const binary = Array.from({ length: Math.ceil(chosen.length / CHUNK) }, (_, i) =>
            String.fromCharCode(...chosen.subarray(i * CHUNK, (i + 1) * CHUNK))).join('');

        return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    //// UNITS ////

    /** The unit of a file's coordinates and its size in mm. `stated`: the file itself says
     *  (SVG always does, through CSS px); otherwise the unit is assumed and `note` says which.
     *  `mmPerUnit` undefined: no unit at all (GeoJSON degrees, for now). */
    static sourceUnits(bytes: Uint8Array, format: ImportFormat, fallback?: string): { units?: string, mmPerUnit?: number, stated: boolean, note?: string }
    {
        const given = (fallback && MM_PER[fallback] !== undefined) ? fallback : undefined;
        const text = () => new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 64_000)));

        switch (format)
        {
            case 'svg': return { ...GeometryValue._svgUnits(text()), stated: true };
            case 'dxf':
            {
                const code = text().match(/\$INSUNITS\s*\r?\n\s*70\s*\r?\n\s*(\d+)/)?.[1];
                const unit = (code !== undefined) ? DXF_INSUNITS[Number(code)] : undefined;
                if (unit) return { units: unit, mmPerUnit: MM_PER[unit], stated: true };
                const assumed = given ?? 'mm';
                return { units: assumed, mmPerUnit: MM_PER[assumed], stated: false, note: `the DXF does not say its unit ($INSUNITS), read as ${assumed}` };
            }
            case 'gltf':
            case 'glb':
                return { units: 'm', mmPerUnit: 1000, stated: true };
            case 'amf':
            case '3mf':
            {
                // 3MF is a zip: the unit is on <model> in its .model part
                const xml = (format === 'amf') ? text() : GeometryValue._3mfModelXml(bytes);
                const unit = xml.match(/<(?:amf|model)\b[^>]*\bunit\s*=\s*"([a-z]+)"/i)?.[1]?.toLowerCase();
                const name = XML_MODEL_UNITS[unit ?? ''] ?? given ?? 'mm';
                return { units: name, mmPerUnit: MM_PER[name], stated: XML_MODEL_UNITS[unit ?? ''] !== undefined };
            }
            case 'geojson':
                return { stated: false };
            default:
            {
                // STL, OBJ: no unit in the file; millimetres by convention
                const assumed = given ?? 'mm';
                return { units: assumed, mmPerUnit: MM_PER[assumed], stated: false };
            }
        }
    }

    /** The start of a 3MF's model XML (enough to read <model unit="...">), '' when unreadable */
    static _3mfModelXml(bytes: Uint8Array): string
    {
        try
        {
            const files = unzipSync(bytes, { filter: f => f.name.toLowerCase().endsWith('.model') });
            const model = Object.values(files)[0];
            return model ? new TextDecoder().decode(model.subarray(0, 4096)) : '';
        }
        catch { return ''; }
    }

    /** What a zip unpacks to, read from its directory without unpacking anything */
    static _zipUnpackedSize(bytes: Uint8Array): number
    {
        let total = 0;
        try { unzipSync(bytes, { filter: f => { total += f.originalSize; return false; } }); }
        catch { /* not a readable zip: meshup will say so */ }
        return total;
    }

    /** SVG user units in mm. meshup gives coordinates in user units (transforms applied,
     *  viewBox not), so one user unit is width / viewBox width, or a CSS px without a viewBox */
    static _svgUnits(svg: string): { units: string, mmPerUnit: number }
    {
        const root = svg.match(/<svg\b[^>]*>/i)?.[0] ?? '';
        const attr = (name: string) => root.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1]?.trim();
        const viewBox = attr('viewBox')?.split(/[\s,]+/).map(Number);
        const width = attr('width')?.match(/^([\d.eE+-]+)\s*([a-z%]*)$/i);
        const widthUnit = width?.[2]?.toLowerCase() ?? '';
        const widthMm = (width && CSS_MM[widthUnit] !== undefined) ? Number(width[1]) * CSS_MM[widthUnit] : undefined;
        const units = (widthUnit && widthUnit !== 'px') ? widthUnit : 'px';

        const vbWidth = (viewBox?.length === 4 && viewBox[2] > 0) ? viewBox[2] : undefined;
        if (vbWidth !== undefined && widthMm !== undefined && widthMm > 0)
        {
            return { units, mmPerUnit: widthMm / vbWidth };
        }
        return { units: 'px', mmPerUnit: CSS_MM.px };
    }

    //// BUILD ////

    /** Decode, parse, check and place the value of geometry param `name`.
     *  Never throws: a refused value gives an empty collection and says why in `info.errors`. */
    static build(name: string, value: unknown, settings: GeometryParamSettings & { units?: string } = {}, ctx: GeometryBuildContext = {}): GeometryBuild
    {
        const modelUnits: ModelUnits = ctx.modeler?.units?.() ?? 'mm';
        const info: GeometryParamInfo = {
            name, empty: true, bytes: 0, units: modelUnits, scale: 1, origin: [0, 0, 0], north: [0, 1, 0],
            shapes: 0, vertices: 0, closed: 0, open: 0, warnings: [], errors: [],
        };
        const con = ctx.console;
        const label = `$PARAMS.${name}`;
        const warn = (msg: string) => { info.warnings.push(msg); con?.warn?.(`${label}: ${msg}`); };
        const refuse = (msg: string): GeometryBuild =>
        {
            info.errors.push(msg);
            con?.error?.(`${label}: ${msg}`);
            return GeometryValue._result(new ShapeCollection(), info, [1, 1, 1], [0, 0, 0], 1);
        };

        // the bytes themselves (a search param's loaded data), with their mime type
        const given = GeometryValue._bytesValue(value);
        if (!given && (typeof value !== 'string' || value.trim() === ''))
        {
            return GeometryValue._result(new ShapeCollection(), info, [1, 1, 1], [0, 0, 0], 1);
        }

        //// decode and check the file ////

        const maxBytes = settings.maxBytes ?? GeometryValue.MAX_BYTES;
        let decoded: DecodedGeometryValue;
        if (given) decoded = given;
        else
        {
            try { decoded = GeometryValue.decode(value as string, maxBytes); }
            catch (e) { return refuse((e as Error).message); }
        }

        info.bytes = decoded.bytes.length;
        if (info.bytes > maxBytes)
        {
            return refuse(`the file is ${GeometryValue._kb(info.bytes)}, more than the ${GeometryValue._kb(maxBytes)} allowed`);
        }

        const format = GeometryValue.detectFormat(decoded.bytes, decoded.mime);
        if (!format)
        {
            return refuse('could not tell the file format (svg, dxf, geojson, cityjson, stl, obj, gltf, glb, 3mf, amf)');
        }
        info.format = format;
        if (Array.isArray(settings.formats) && settings.formats.length > 0 && !settings.formats.includes(format))
        {
            return refuse(`a ${format.toUpperCase()} file is not taken here, only ${settings.formats.map(f => f.toUpperCase()).join(', ')}`);
        }

        if (format === '3mf')
        {
            const unpacked = GeometryValue._zipUnpackedSize(decoded.bytes);
            if (unpacked > GeometryValue.ZIP_FACTOR * maxBytes)
            {
                return refuse(`the 3MF unpacks to ${GeometryValue._kb(unpacked)}, more than the ${GeometryValue._kb(GeometryValue.ZIP_FACTOR * maxBytes)} allowed`);
            }
        }

        if (format === 'svg' && /<text\b/i.test(new TextDecoder().decode(decoded.bytes)))
        {
            warn('the SVG has text, which is left out: convert the text to paths (outlines) in your drawing program');
        }

        //// parse ////

        let parsed: Array<any>;
        let site: GeoSite | undefined;
        try
        {
            if (format === 'geojson' || format === 'cityjson')
            {
                // a real place: its CRS, metres, the origin on the plot, see GeoJsonSite
                const text = new TextDecoder().decode(decoded.bytes);
                const geo = GeometryValue._geoSettings(settings, ctx, warn);
                site = (format === 'geojson')
                    ? GeoJsonSite.read(text, geo, MM_PER[modelUnits])
                    : CityJsonSite.read(text, geo, MM_PER[modelUnits]);
                site.warnings.forEach(warn);
                parsed = site.shapes;
            }
            else
            {
                // up:'y' as $import(): glTF from other tools is Y-up; the other formats ignore it
                parsed = (MeshupImporter.load(decoded.bytes, { format, up: 'y' }) as any).toArray();
            }
        }
        catch (e)
        {
            return refuse(`could not read the ${format.toUpperCase()} file: ${(e as Error)?.message ?? e}`);
        }

        if (parsed.length === 0)
        {
            return refuse(`the ${format.toUpperCase()} file has no geometry`);
        }

        //// check what came out ////

        const maxFeatures = settings.maxFeatures ?? GeometryValue.MAX_FEATURES;
        if (parsed.length > maxFeatures)
        {
            return refuse(`the file has ${parsed.length} shapes, more than the ${maxFeatures} allowed`);
        }

        info.vertices = parsed.reduce((sum, s) => sum + GeometryValue._vertexCount(s), 0);
        const maxVertices = settings.maxVertices ?? GeometryValue.MAX_VERTICES;
        if (info.vertices > maxVertices)
        {
            return refuse(`the file has ${info.vertices} points, more than the ${maxVertices} allowed`);
        }

        if (settings.dims === 2 && parsed.some(s => s instanceof Solid))
        {
            return refuse('a 3D model is not taken here, only 2D drawings (curves)');
        }

        const curves = parsed.filter(s => s instanceof Curve) as Array<Curve>;
        info.closed = curves.filter(c => c.isClosed()).length;
        info.open = curves.length - info.closed;

        if (format === 'geojson' || format === 'cityjson')
        {
            // read as a site above
            return GeometryValue._siteResult(site as GeoSite, format, parsed, name, info, ctx, warn, settings, label, con);
        }

        //// units, flip, origin, fit ////

        const units = GeometryValue.sourceUnits(decoded.bytes, format, (settings as any).units);
        if (units.note) warn(units.note);
        info.sourceUnits = units.units;

        const toModelUnits = (units.mmPerUnit ?? MM_PER[modelUnits]) / MM_PER[modelUnits];
        const flip = (format === 'svg' && settings.flipY !== false) ? -1 : 1;
        if (format === 'svg' && flip === 1) info.north = [0, -1, 0];

        const shapes = (settings.faces) ? GeometryValue._faces(parsed, warn) : parsed;
        const collection = new ShapeCollection(shapes as any);

        if (flip === -1) collection.mirrorY(0);
        if (toModelUnits !== 1) collection.scale(toModelUnits, [0, 0, 0]);

        const placed = collection.bbox();
        if (!placed)
        {
            return refuse('the file has no extent');
        }
        const center = (settings.center === false) ? [0, 0, 0] : AXES.map(a => (placed.min()[a] + placed.max()[a]) / 2);
        if (center.some(c => c !== 0)) collection.translate(-center[0], -center[1], -center[2]);

        const size = AXES.map(a => placed.max()[a] - placed.min()[a]);
        if (settings.dims === 3 && size[2] === 0) warn('the model is flat (no height)');

        const fit = GeometryValue._fitFactor(size, settings.fit);
        if (fit !== 1) collection.scale(fit, [0, 0, 0]);

        //// into the scene ////

        const layered = GeometryValue._toLayer(collection, name, ctx, warn);

        info.empty = false;
        info.shapes = parsed.length;
        const scaleAxes: [number, number, number] = [toModelUnits, flip * toModelUnits, toModelUnits];
        const result = GeometryValue._result(layered, info, scaleAxes, center as [number, number, number], fit);
        con?.info?.(`${label}: ${info.shapes} shape(s) from ${format.toUpperCase()} (${GeometryValue._kb(info.bytes)}), ` +
                    `1 ${info.sourceUnits ?? 'unit'} = ${GeometryValue._round(info.scale)} ${modelUnits}`);
        return result;
    }

    /** The GeoJSON and CityJSON settings of a param, with `origin: '<NAME>'` looked up */
    static _geoSettings(settings: GeometryParamSettings, ctx: GeometryBuildContext, warn: (msg: string) => void): GeoSiteSettings & CitySiteSettings
    {
        const named = (typeof settings.origin === 'string' && !['plot', 'center'].includes(settings.origin)) ? settings.origin : undefined;
        const shared = named ? ctx.originOf?.(named) : undefined;
        if (named && !shared) warn(`no origin from "${named}" (no such geometry param, or it has no file): the plot's is used`);
        return {
            crs:     settings.crs,
            origin:  named ? shared : settings.origin as GeoSiteSettings['origin'],
            extrude: settings.extrude,
            faces:   settings.faces,
            lod:      settings.lod,
            surfaces: settings.surfaces,
            select:   settings.select,
        };
    }

    /** A read GeoJSON or CityJSON into the scene, with the site's own mapping. Never fitted
     *  or centred again: the origin is the plot's, and the size is real */
    static _siteResult(site: GeoSite, format: 'geojson' | 'cityjson', parsed: Array<any>, name: string, info: GeometryParamInfo, ctx: GeometryBuildContext,
        warn: (msg: string) => void, settings: GeometryParamSettings, label: string, con: any): GeometryBuild
    {
        if (settings.fit) warn(`fit does not apply to a ${format === 'geojson' ? 'GeoJSON' : 'CityJSON'}: a site keeps its real size`);
        const layered = GeometryValue._toLayer(new ShapeCollection(parsed as any), name, ctx, warn);

        info.empty = false;
        info.shapes = parsed.length;
        info.format = format;
        info.crs = site.crs.name;
        info.sourceUnits = site.sourceUnits;
        info.scale = GeometryValue._round(site.scale);
        info.origin = site.origin.map(n => GeometryValue._round(n)) as [number, number, number];
        info.north = [0, 1, 0];
        info.roles = site.roles;
        if (site.plot) info.plot = site.plot;
        const bb = layered.bbox();
        info.bbox = bb ? {
            min: AXES.map(a => GeometryValue._round(bb.min()[a])) as [number, number, number],
            max: AXES.map(a => GeometryValue._round(bb.max()[a])) as [number, number, number],
        } : undefined;

        con?.info?.(`${label}: ${info.shapes} shape(s) from ${format.toUpperCase()} (${GeometryValue._kb(info.bytes)}) in ${info.crs ?? 'metres'}, ` +
                    `origin ${info.origin.slice(0, 2).join(', ')}`);
        return { shapes: layered, info, toModel: site.toModel, toSource: site.toSource };
    }

    /** Fill in the mapping between file and model, and the final bbox:
     *      model = (file ⊙ scaleAxes − center) × fit */
    static _result(shapes: ShapeCollection, info: GeometryParamInfo, scaleAxes: [number, number, number], center: [number, number, number], fit: number): GeometryBuild
    {
        // `+ 0` turns a -0 (from the y flip) into 0
        const toModel = (p: Array<number>): [number, number, number] =>
            [0, 1, 2].map(i => ((p[i] ?? 0) * scaleAxes[i] - center[i]) * fit + 0) as [number, number, number];
        const toSource = (p: Array<number>): [number, number, number] =>
            [0, 1, 2].map(i => ((p[i] ?? 0) / fit + center[i]) / scaleAxes[i] + 0) as [number, number, number];

        info.scale = Math.abs(scaleAxes[0]) * fit;
        info.origin = toSource([0, 0, 0]).map(GeometryValue._round) as [number, number, number];
        const bb = info.empty ? undefined : shapes.bbox();
        info.bbox = bb ? {
            min: AXES.map(a => GeometryValue._round(bb.min()[a])) as [number, number, number],
            max: AXES.map(a => GeometryValue._round(bb.max()[a])) as [number, number, number],
        } : undefined;

        return { shapes, info, toModel, toSource };
    }

    /** The factor that fits `size` into the box `fit` (only the sides it gives), else 1 */
    static _fitFactor(size: Array<number>, fit?: Array<number>): number
    {
        if (!Array.isArray(fit) || fit.length === 0) return 1;
        const factors = fit
            .map((box, i) => (box > 0 && size[i] > 0) ? box / size[i] : undefined)
            .filter((f): f is number => f !== undefined);
        return (factors.length > 0) ? Math.min(...factors) : 1;
    }

    /** Closed curves → faces; a closed curve inside another is a hole of the smallest one
     *  around it, and an island in a hole is a face again (even-odd). Open curves stay. */
    static _faces(shapes: Array<any>, warn: (msg: string) => void): Array<any>
    {
        const closed = shapes.filter(s => s instanceof Curve && s.isClosed()) as Array<Curve>;
        const others = shapes.filter(s => !closed.includes(s));
        const area = new Map(closed.map(c => [c, Math.abs(c.area() ?? 0)]));

        const parents = new Map(closed.map(c =>
        {
            const start = c.start();
            const around = closed.filter(o => o !== c && (area.get(o) ?? 0) > (area.get(c) ?? 0) && o.containsPoint(start));
            return [c, around] as const;
        }));

        const outers = closed.filter(c => (parents.get(c)?.length ?? 0) % 2 === 0);
        const holesOf = (outer: Curve) => closed.filter(c =>
        {
            const around = parents.get(c) ?? [];
            const nearest = around.reduce<Curve | undefined>((best, o) => (!best || (area.get(o) ?? 0) < (area.get(best) ?? 0)) ? o : best, undefined);
            return around.length % 2 === 1 && nearest === outer;
        });

        const faces = outers
            .map(outer =>
            {
                holesOf(outer).forEach(hole => outer.addHole(hole));
                return outer.toFace();
            })
            .filter(f => f !== undefined);

        const openCount = shapes.filter(s => s instanceof Curve && !s.isClosed()).length;
        if (openCount > 0)
        {
            warn(`${openCount} open path(s) cannot be faces; they are kept as lines`);
        }
        return [...faces, ...others];
    }

    /** Put the shapes under their own layer, named after the param, as $import() does */
    static _toLayer(collection: ShapeCollection, name: string, ctx: GeometryBuildContext, warn: (msg: string) => void): ShapeCollection
    {
        if (typeof ctx.modeler?.group !== 'function')
        {
            return collection;
        }
        try
        {
            const layer = ctx.modeler.group();
            layer.add((collection as any).toArray());
            layer.name?.(name);
            return layer;
        }
        catch (e)
        {
            warn(`could not make a layer for it: ${(e as Error)?.message ?? e}`);
            return collection;
        }
    }

    static _vertexCount(shape: any): number
    {
        if (shape instanceof Curve) return shape.segmentCount() + 1;
        if (shape instanceof Solid) return shape.vertices().count();
        return 0;
    }

    static _kb(bytes: number): string
    {
        return (bytes >= 1_000_000) ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.ceil(bytes / 1000)} KB`;
    }

    static _round(n: number): number
    {
        return Math.round(n * 1e6) / 1e6;
    }
}
