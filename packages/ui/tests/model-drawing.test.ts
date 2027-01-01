/**
 * tests/model-drawing.test.ts — the drawing on script thumbnails and social cards, from a
 * GLB to its SVG (viewer/drawing). Without a browser: the worker and the PNG are not here.
 */

import { inflateSync } from 'node:zlib';

import { describe, it, expect } from 'vitest';

import type { SceneNodeData } from '@archiyou/core/src/modeler/types';

import { drawModel } from '../src/viewer/drawing/draw-model.js';
import { encodeIndexedPng } from '../src/viewer/drawing/indexed-png.js';
import { partsOf } from '../src/viewer/drawing/glb-parts.js';
import { traceModel, type Tone } from '../src/viewer/drawing/trace.js';

interface TestObject
{
  name: string;
  /** A box from here, of this size; or a line through these points. */
  at?: [number, number, number];
  size?: [number, number, number];
  line?: Array<[number, number, number]>;
  alpha?: number;
  hidden?: boolean;
}

const BOX_TRIANGLES = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];

/** A GLB as the exporter writes it: root → object → its mesh, on a node of its own. */
function glbOf(objects: Array<TestObject>): ArrayBuffer
{
  const chunks: Array<Uint8Array> = [];
  const views: Array<{ buffer: number; byteOffset: number; byteLength: number }> = [];
  const accessors: Array<object> = [];
  const add = (data: Float32Array | Uint32Array, type: string): number =>
  {
    const byteOffset = chunks.reduce((sum, c) => sum + c.length, 0);
    views.push({ buffer: 0, byteOffset, byteLength: data.byteLength });
    chunks.push(new Uint8Array(data.buffer));
    return accessors.push({ bufferView: views.length - 1, componentType: data instanceof Float32Array ? 5126 : 5125, count: data.length / (type === 'VEC3' ? 3 : 1), type }) - 1;
  };
  const meshes = objects.map(({ size = [1, 1, 1], line }, i) =>
  {
    const [x, y, z] = size;
    const points = line ?? [[0, 0, 0], [x, 0, 0], [x, y, 0], [0, y, 0], [0, 0, z], [x, 0, z], [x, y, z], [0, y, z]];
    const POSITION = add(new Float32Array(points.flat()), 'VEC3');
    return { primitives: [line ? { attributes: { POSITION }, mode: 3 } : { attributes: { POSITION }, mode: 4, indices: add(new Uint32Array(BOX_TRIANGLES), 'SCALAR'), material: i }] };
  });
  const nodes = [
    { name: 'root', children: objects.map((_, i) => 1 + 2 * i) },
    ...objects.flatMap(({ name, at, hidden }, i) => [
      { name, children: [2 + 2 * i], ...(hidden ? { extras: { defaultVisible: false } } : {}) },
      { name: `${name}_shape_0`, mesh: i, translation: at ?? [0, 0, 0] },
    ]),
  ];
  const buffer = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
  chunks.reduce((at, c) => { buffer.set(c, at); return at + c.length; }, 0);
  const text = JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes, meshes, accessors, bufferViews: views,
    buffers: [{ byteLength: buffer.length }],
    materials: objects.map(o => ({ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, o.alpha ?? 1] } })),
  });
  const json = new TextEncoder().encode(text.padEnd(Math.ceil(text.length / 4) * 4));
  const glb = new Uint8Array(28 + json.length + buffer.length);
  const view = new DataView(glb.buffer);
  [0x46546c67, 2, glb.length, json.length, 0x4e4f534a].forEach((v, i) => view.setUint32(4 * i, v, true));
  glb.set(json, 20);
  view.setUint32(20 + json.length, buffer.length, true);
  view.setUint32(24 + json.length, 0x004e4942, true);
  glb.set(buffer, 28 + json.length);
  return glb.buffer;
}

function graphOf(names: Array<string>, hidden: Array<string>): SceneNodeData
{
  const node = (name: string, children: Array<unknown> = []) => ({ name, style: hidden.includes(name) ? { visible: false } : {}, children });
  return node('root', names.map(n => node(n))) as unknown as SceneNodeData;
}

const CUBE: TestObject = { name: 'cube', size: [100, 100, 100] };
const FRAME = { width: 640, height: 400 };
const draw = (objects: Array<TestObject>, name = 'chair') => drawModel({ glb: glbOf(objects), name, ...FRAME });
const trace = (objects: Array<TestObject>) => traceModel(partsOf(glbOf(objects)), FRAME.width, FRAME.height)!;

describe('partsOf — what is visible in a GLB', () =>
{
  const objects = [{ ...CUBE, name: 'a' }, { ...CUBE, name: 'b', at: [200, 0, 0] as [number, number, number], hidden: true }];

  it('places the parts and joins the corners of their faces', () =>
  {
    const { solids, curves } = partsOf(glbOf([{ ...CUBE, at: [10, 20, 30] }]));
    expect(curves).toEqual([]);
    expect(solids).toHaveLength(1);
    expect(solids[0].verts).toHaveLength(8);
    expect(solids[0].tris).toHaveLength(12);
    expect(solids[0].verts[0]).toEqual([10, 20, 30]);
  });

  it('leaves out what the script hid', () =>
  {
    expect(partsOf(glbOf(objects)).solids).toHaveLength(1);
  });

  it('follows the scenegraph when there is one, whatever the GLB says', () =>
  {
    const { solids } = partsOf(glbOf(objects), graphOf(['a', 'b'], ['a']));
    expect(solids).toHaveLength(1);
    expect(solids[0].verts[0][0]).toBe(200); // b: shown again in the scene tree, and a hidden there
  });

  it('refuses what is no GLB', () =>
  {
    expect(() => partsOf(new ArrayBuffer(64))).toThrow();
  });
});

describe('traceModel — what is seen where', () =>
{
  it('sees three equal sides of a cube, and draws each of its nine edges once', () =>
  {
    const { regions, borders, hidden, partCount } = trace([CUBE]);
    const faces = regions.filter(r => r.kind === 'face' && r.area > 0);
    expect(faces.map(r => r.tone).sort()).toEqual([0, 1, 2]);
    const [least, most] = [Math.min(...faces.map(r => r.area)), Math.max(...faces.map(r => r.area))];
    expect(most / least).toBeLessThan(1.02);
    expect(borders.filter(b => b.kind === 'edge')).toHaveLength(3);
    // Around it a hexagon, as high as the frame allows: 364 units, so sides of 182
    const outline = borders.filter(b => b.kind === 'outline')
      .reduce((sum, { points }) => sum + points.slice(1).reduce((l, p, i) => l + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0), 0);
    expect(outline / (6 * 182)).toBeCloseTo(1, 1);
    expect(hidden).toHaveLength(3); // the three behind it
    expect(partCount).toBe(1);
  });

  it('keeps the drawing inside the frame', () =>
  {
    trace([CUBE]).borders.flatMap(b => b.points).forEach(([x, y]) =>
    {
      expect(x).toBeGreaterThan(10); expect(x).toBeLessThan(630);
      expect(y).toBeGreaterThan(10); expect(y).toBeLessThan(390);
    });
  });

  it('lays a long upright model over, without a shadow, and leaves a tower standing', () =>
  {
    const shadow = (size: [number, number, number]) => trace([{ name: 'x', size }]).regions.find(r => r.kind === 'shadow')!.area;
    const across = (size: [number, number, number]) =>
    {
      const xs = trace([{ name: 'x', size }]).borders.flatMap(b => b.points.map(p => p[0]));
      return Math.max(...xs) - Math.min(...xs);
    };
    expect(shadow([10, 10, 200])).toBe(0);
    expect(across([10, 10, 200])).toBeGreaterThan(400);
    expect(shadow([40, 40, 200])).toBeGreaterThan(0);
    expect(across([40, 40, 200])).toBeLessThan(250);
  });

  it('looks through glass, but draws its edges', () =>
  {
    const inside: TestObject = { name: 'inside', at: [30, 30, 30], size: [40, 40, 40] };
    const { regions, seeThrough } = trace([inside, { ...CUBE, alpha: 0.3 }]);
    expect(new Set(regions.filter(r => r.kind === 'face').map(r => r.part)).size).toBe(1);
    expect(seeThrough.length).toBeGreaterThan(8);
    // Of glass only: then the glass is the model
    expect(trace([{ ...CUBE, alpha: 0.3 }]).regions.some(r => r.kind === 'face' && r.area > 0)).toBe(true);
  });

  it('draws the curves of a model, also when it has nothing else', () =>
  {
    const { curves } = trace([{ name: 'line', line: [[0, 0, 0], [100, 0, 0], [100, 100, 0]] }]);
    expect(curves).toHaveLength(1);
    expect(curves[0]).toHaveLength(3); // straight parts stay two points
  });
});

describe('drawModel — the SVG', () =>
{
  it('is always the same for a script, and not the same side for every script', () =>
  {
    expect(draw([CUBE], 'chair')).toBe(draw([CUBE], 'chair'));
    const yellow = new Set(Array.from({ length: 12 }, (_, i) => draw([CUBE], `script ${i}`)!.match(/<path d="([^"]+)" fill="#ffe200"/)![1]));
    expect(yellow.size).toBe(3);
  });

  it('has one yellow area, hatches and no broken numbers', () =>
  {
    const svg = draw([CUBE, { name: 'plate', at: [150, 0, 0], size: [80, 80, 5] }])!;
    expect(svg.match(/fill="#ffe200"/g)).toHaveLength(1);
    expect(svg).toContain('clip-path');
    expect(svg).not.toMatch(/NaN|Infinity|undefined/);
  });

  it('is null when there is nothing to draw', () =>
  {
    expect(draw([])).toBeNull();
    expect(draw([{ ...CUBE, hidden: true }])).toBeNull();
  });
});

describe('tones', () =>
{
  it('gives top, left and right their own', () =>
  {
    const tones = trace([CUBE]).regions.filter(r => r.kind === 'face' && r.area > 0)
      .map((r): [Tone, string] => [r.tone, r.normal.map(v => Math.round(v)).join()]);
    expect(Object.fromEntries(tones)).toEqual({ 0: '0,-1,0', 1: '-1,0,0', 2: '0,0,1' });
  });
});

describe('encodeIndexedPng', () =>
{
  /** What a viewer makes of it: the colour of every pixel. */
  const decode = (png: Buffer) =>
  {
    const chunks = new Map<string, Buffer>();
    for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) chunks.set(png.toString('latin1', at + 4, at + 8), png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
    const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    const rows = inflateSync(chunks.get('IDAT')!);
    return Array.from({ length: width * height }, (_, i) =>
    {
      const n = rows[Math.floor(i / width) * (width + 1) + 1 + i % width];
      return [...chunks.get('PLTE')!.subarray(3 * n, 3 * n + 3), chunks.get('tRNS')![n]];
    });
  };

  it('keeps a few colours exactly, transparency too', async () =>
  {
    const colors = [[36, 71, 230, 255], [255, 226, 0, 255], [0, 0, 0, 0], [146, 95, 255, 128], [255, 255, 255, 255], [36, 71, 230, 255]];
    expect(decode(Buffer.from(await encodeIndexedPng(new Uint8ClampedArray(colors.flat()), 3, 2)))).toEqual(colors);
  });

  it('comes close with more colours than fit', async () =>
  {
    const colors = Array.from({ length: 64 * 64 }, (_, i) => [4 * (i % 64), 4 * Math.floor(i / 64), 128, 255]);
    const decoded = decode(Buffer.from(await encodeIndexedPng(new Uint8ClampedArray(colors.flat()), 64, 64)));
    const off = decoded.map((c, i) => Math.max(...c.map((v, k) => Math.abs(v - colors[i][k]))));
    expect(off.reduce((a, b) => a + b, 0) / off.length).toBeLessThan(12);
  });
});
