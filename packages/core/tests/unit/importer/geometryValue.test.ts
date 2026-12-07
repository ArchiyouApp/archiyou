/**
 * tests/unit/importer/geometryValue.test.ts
 *
 * The value of a 'geometry' param: a file as base64 (gzip and data: prefix optional),
 * decoded and read synchronously, kept at its real size (the file's unit → model units),
 * checked against the param's limits, and mapped both ways between file and model.
 */
import { beforeAll, describe, it, expect } from 'vitest';
import { gzipSync } from 'fflate';

import { GeometryValue } from '../../../src/importer/GeometryValue';
import { initAsync, ShapeCollection, Polygon } from '@archiyou/meshup';

beforeAll(async () => { await initAsync(); });

//// helpers ////

const b64 = (text: string) => btoa(text);

/** A fake console + modeler: group() gives a plain collection, units() the model unit */
function makeCtx(units = 'mm')
{
    const messages: Array<{ level: string, msg: string }> = [];
    const log = (level: string) => (msg: string) => messages.push({ level, msg });
    const layers: Array<any> = [];
    const modeler = {
        units: () => units,
        group: () => { const c = new ShapeCollection(); layers.push(c); return c; },
    };
    return { messages, layers, ctx: { modeler, console: { info: log('info'), warn: log('warn'), error: log('error') } } };
}

const size = (c: any) =>
{
    const bb = c.bbox();
    return [bb.max().x - bb.min().x, bb.max().y - bb.min().y].map(n => Math.round(n * 1000) / 1000);
};

/** A 10 × 5 rectangle in a 100mm wide SVG with a viewBox 10 wide: 1 user unit = 10 mm */
const SVG_MM = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 10 10"><rect x="0" y="0" width="10" height="5"/></svg>`;

/** No width, no viewBox: user units are CSS px (1/96 in) */
const SVG_PX = `<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="96" height="48"/></svg>`;

/** A square with a square hole and an island inside the hole */
const SVG_NESTED = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100">
    <rect x="0" y="0" width="100" height="100"/>
    <rect x="20" y="20" width="60" height="60"/>
    <rect x="40" y="40" width="20" height="20"/>
    <path d="M 0 120 L 50 120"/>
</svg>`;

/** A DXF circle of radius 5 in metres */
const DXF_METRES = `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n6\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nCIRCLE\n8\n0\n10\n0.0\n20\n0.0\n30\n0.0\n40\n5.0\n0\nENDSEC\n0\nEOF\n`;

const STL_TRIANGLE = `solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid t\n`;

//// decode / encode ////

describe('GeometryValue: decode and encode', () =>
{
    it('reads plain base64, base64url and a data: URI with its mime', () =>
    {
        const text = 'any file ~~~ ???';
        const plain = btoa(text);
        const url = plain.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

        expect(new TextDecoder().decode(GeometryValue.decode(plain).bytes)).toBe(text);
        expect(new TextDecoder().decode(GeometryValue.decode(url).bytes)).toBe(text);

        const decoded = GeometryValue.decode(`data:image/svg+xml;base64,${plain}`);
        expect(decoded.mime).toBe('image/svg+xml');
        expect(new TextDecoder().decode(decoded.bytes)).toBe(text);
    });

    it('unpacks gzip, and encode() round-trips', () =>
    {
        const value = GeometryValue.encode(SVG_MM);
        expect(value).not.toMatch(/[+/=]/);    // base64url: safe in a URL as is
        const decoded = GeometryValue.decode(value);
        expect(decoded.gzipped).toBe(true);
        expect(new TextDecoder().decode(decoded.bytes)).toBe(SVG_MM);
    });

    it('refuses a value that is not base64, and a gzip that unpacks too large before unpacking it', () =>
    {
        expect(() => GeometryValue.decode('<svg>not base64</svg>')).toThrow(/not base64/);

        const big = gzipSync(new Uint8Array(2_000_000));    // 2 MB of zeros packs to ~2 KB
        const value = btoa(String.fromCharCode(...big));
        expect(() => GeometryValue.decode(value, 1_000_000)).toThrow(/unpacks to 2.0 MB/);
    });
});

//// units ////

describe('GeometryValue: real sizes', () =>
{
    it('reads SVG width and viewBox: 1 user unit = width / viewBox width', () =>
    {
        const { ctx } = makeCtx();
        const built = GeometryValue.build('LOGO', b64(SVG_MM), {}, ctx);

        expect(size(built.shapes)).toEqual([100, 50]);
        expect(built.info.sourceUnits).toBe('mm');
        expect(built.info.scale).toBe(10);
        expect(built.info.units).toBe('mm');
    });

    it('converts to the model unit', () =>
    {
        const { ctx } = makeCtx('cm');
        const built = GeometryValue.build('LOGO', b64(SVG_MM), {}, ctx);
        expect(size(built.shapes)).toEqual([10, 5]);
        expect(built.info.units).toBe('cm');
    });

    it('takes CSS px (1/96 inch) for an SVG without width or viewBox', () =>
    {
        const { ctx } = makeCtx();
        const built = GeometryValue.build('LOGO', b64(SVG_PX), {}, ctx);
        expect(size(built.shapes)).toEqual([25.4, 12.7]);
        expect(built.info.sourceUnits).toBe('px');
    });

    it('reads DXF $INSUNITS (metres)', () =>
    {
        const { ctx } = makeCtx();
        const built = GeometryValue.build('PLAN', b64(DXF_METRES), {}, ctx);
        expect(built.info.format).toBe('dxf');
        expect(built.info.sourceUnits).toBe('m');
        expect(size(built.shapes)[0]).toBeCloseTo(10_000, 0);
    });

    it('fits into a box only when asked, keeping proportions', () =>
    {
        const { ctx } = makeCtx();
        const built = GeometryValue.build('LOGO', b64(SVG_MM), { fit: [20, 20] }, ctx);
        expect(size(built.shapes)).toEqual([20, 10]);
        expect(built.info.scale).toBe(2);   // 10 mm per unit × fit 0.2
    });
});

//// orientation and mapping ////

describe('GeometryValue: orientation and mapping', () =>
{
    const TWO = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" viewBox="0 0 100 100">
        <rect x="0" y="0" width="10" height="10"/>
        <rect x="0" y="90" width="10" height="10"/>
    </svg>`;

    it('flips SVG y-down to y-up, so what is on top in the drawing is on top in the model', () =>
    {
        const { ctx } = makeCtx();
        const built = GeometryValue.build('LOGO', b64(TWO), {}, ctx);
        const [top, bottom] = built.shapes.toArray().map((s: any) => s.bbox().center().y);
        expect(top).toBeGreaterThan(bottom);
        expect(built.info.north).toEqual([0, 1, 0]);
    });

    it('leaves the y-down when flipY is false, and says so in north', () =>
    {
        const { ctx } = makeCtx();
        const built = GeometryValue.build('LOGO', b64(TWO), { flipY: false }, ctx);
        const [top, bottom] = built.shapes.toArray().map((s: any) => s.bbox().center().y);
        expect(top).toBeLessThan(bottom);
        expect(built.info.north).toEqual([0, -1, 0]);
    });

    it('maps points both ways: the file point at the model origin is info.origin', () =>
    {
        const { ctx } = makeCtx();
        const built = GeometryValue.build('LOGO', b64(SVG_MM), {}, ctx);

        // the rectangle is 0..10 × 0..5 user units: its middle (5, 2.5) is the model origin
        expect(built.info.origin).toEqual([5, 2.5, 0]);
        expect(built.toModel([5, 2.5, 0])).toEqual([0, 0, 0]);
        expect(built.toModel([10, 0, 0])).toEqual([50, 25, 0]);     // SVG top right → model top right
        expect(built.toSource([50, 25, 0])).toEqual([10, 0, 0]);
    });

    it('keeps file coordinates when center is false', () =>
    {
        const { ctx } = makeCtx();
        const built = GeometryValue.build('LOGO', b64(SVG_MM), { center: false, flipY: false }, ctx);
        expect(built.info.origin).toEqual([0, 0, 0]);
        expect(built.info.bbox).toEqual({ min: [0, 0, 0], max: [100, 50, 0] });
    });
});

//// faces ////

describe('GeometryValue: faces', () =>
{
    it('makes faces of closed curves, with the curves inside as holes (even-odd), and keeps open paths', () =>
    {
        const { ctx, messages } = makeCtx();
        const built = GeometryValue.build('LOGO', b64(SVG_NESTED), { faces: true }, ctx);
        const shapes = built.shapes.toArray();

        const faces = shapes.filter((s: any) => s instanceof Polygon) as Array<Polygon>;
        expect(faces.length).toBe(2);                                   // the frame and the island
        expect(faces.map(f => f.holeCount()).sort()).toEqual([0, 1]);   // the frame has the hole
        expect(shapes.length).toBe(3);                                  // + the open path
        expect(built.info.closed).toBe(3);
        expect(built.info.open).toBe(1);
        expect(messages.some(m => m.level === 'warn' && /1 open path/.test(m.msg))).toBe(true);
    });
});

//// checks ////

describe('GeometryValue: checks', () =>
{
    it('gives an empty collection and no messages without a value', () =>
    {
        const { ctx, messages } = makeCtx();
        const built = GeometryValue.build('LOGO', '', {}, ctx);
        expect(built.info.empty).toBe(true);
        expect(built.shapes.toArray().length).toBe(0);
        expect(messages).toEqual([]);
    });

    it('refuses a format the param does not take', () =>
    {
        const { ctx, messages } = makeCtx();
        const built = GeometryValue.build('LOGO', b64(DXF_METRES), { formats: ['svg'] }, ctx);
        expect(built.info.empty).toBe(true);
        expect(built.info.errors[0]).toMatch(/DXF file is not taken here, only SVG/);
        expect(messages.some(m => m.level === 'error' && m.msg.startsWith('$PARAMS.LOGO:'))).toBe(true);
    });

    it('refuses a solid for a 2D param', () =>
    {
        const { ctx } = makeCtx();
        const built = GeometryValue.build('LOGO', b64(STL_TRIANGLE), { dims: 2 }, ctx);
        expect(built.info.format).toBe('stl');
        expect(built.info.errors[0]).toMatch(/only 2D/);
    });

    it('refuses a file that is too large, or has too many points', () =>
    {
        const { ctx } = makeCtx();
        expect(GeometryValue.build('LOGO', b64(SVG_NESTED), { maxBytes: 100 }, ctx).info.errors[0]).toMatch(/more than the 1 KB allowed/);
        expect(GeometryValue.build('LOGO', b64(SVG_NESTED), { maxVertices: 4 }, ctx).info.errors[0]).toMatch(/points, more than the 4 allowed/);
    });

    it('refuses a value that is no file and a file without geometry', () =>
    {
        const { ctx } = makeCtx();
        expect(GeometryValue.build('LOGO', 'not base64!', {}, ctx).info.errors[0]).toMatch(/not base64/);
        expect(GeometryValue.build('LOGO', b64('just some text'), {}, ctx).info.errors[0]).toMatch(/could not tell the file format/);
    });

    it('warns that SVG text is left out', () =>
    {
        const { ctx } = makeCtx();
        const svg = `<svg xmlns="http://www.w3.org/2000/svg"><text x="0" y="10">Hi</text><rect x="0" y="0" width="1" height="1"/></svg>`;
        const built = GeometryValue.build('LOGO', b64(svg), {}, ctx);
        expect(built.info.warnings[0]).toMatch(/convert the text to paths/);
        expect(built.info.empty).toBe(false);
    });

    it('puts the geometry in a layer named after the param', () =>
    {
        const { ctx, layers } = makeCtx();
        const built = GeometryValue.build('LOGO', b64(SVG_MM), {}, ctx);
        expect(layers.length).toBe(1);
        expect(built.shapes).toBe(layers[0]);
        expect(built.shapes.name()).toBe('LOGO');
    });
});
