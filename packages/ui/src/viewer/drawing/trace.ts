/**
 * trace.ts — which face is seen where, and the lines between them.
 *
 * The model is filled into a raster that holds for every pixel the face nearest to the eye.
 * The borders between the areas of that raster are then traced as lines (borders.ts), each
 * once, so a face and the line along it share the same points. That makes the cost depend on
 * the size of the picture, not on the number of parts: exact hidden line removal takes tens
 * of seconds on a detailed house, this a few hundred milliseconds.
 *
 * Coordinates: the model's (z up) → the raster's pixels → units of the drawing's viewBox.
 * The loops over pixels are plain loops on purpose: they run millions of times.
 */

import { bordersOf, simplifyLine, type Border, type Point } from './borders.js';
import type { ModelParts, SolidPart, Vec3 } from './glb-parts.js';

/** Dark, middle and light: which way a face is turned. */
export type Tone = 0 | 1 | 2;

/** An area of the drawing: the paper, the shadow on the ground, or one face of a part. */
export interface Region
{
  kind: 'paper' | 'shadow' | 'face';
  /** What is seen of it, in square units. */
  area: number;
  part: number;
  /** Faces that flow into each other without a fold have the same number. */
  surface: number;
  tone: Tone;
  normal: Vec3;
  /** How far the face lies from the origin along its normal, as part of the model's size. */
  offset: number;
}

export interface Tracing
{
  width: number;
  height: number;
  regions: Array<Region>;
  borders: Array<Border>;
  /** The edges of the parts where something lies in front of them. */
  hidden: Array<Array<Point>>;
  /** The edges in view of parts one can see through; these have no face in the drawing. */
  seeThrough: Array<Array<Point>>;
  /** What is in view of the model's own lines and curves. */
  curves: Array<Array<Point>>;
  /** How many parts can be seen. */
  partCount: number;
}

/** A part as it lies in the raster: x and y in pixels, z towards the eye in the same measure. */
interface PlacedPart extends SolidPart
{
  at: Array<Vec3>;
  normals: Array<Vec3>;
}

interface Raster
{
  width: number;
  height: number;
  /** Per pixel the number of its region. */
  ids: Int32Array;
  depth: Float32Array;
}

/** Raster pixels per unit of the drawing. More makes no visible difference, and costs time. */
const SCALE = 2;
/** Room around the drawing, in units. */
const MARGIN = 18;
/** True isometric, from above front left, as all pictures of a model are taken. */
const VIEW_DIRECTION: Vec3 = normalize([-1, -1, 1]);
/** The way the light falls that throws the shadow on the ground, from the upper left. */
const LIGHT_FALL: Vec3 = normalize([0.5, 0.07, -1.1]);
/** Faces that meet at less than this angle are one surface. */
const SMOOTH = Math.cos(35 * Math.PI / 180);
/** Below this alpha a part does not cover what is behind it. */
const SEE_THROUGH = 0.6;
/** Areas of fewer pixels are specks: they take the region around them. */
const MIN_PIXELS = 26;

/** An upright model with less than this width per height is laid over in the picture: standing
 *  it would be a thin line in the middle of the frame. A tower of 1:5 stays up. */
const SLENDER = 0.22;
const LAID_OVER = 52 * Math.PI / 180;

const PAPER = 0;
const SHADOW = 1;
const FAR = -1e30;

/** The drawing of a model in a frame of `width` × `height` units, or null when there is nothing in it. */
export function traceModel({ solids, curves }: ModelParts, width: number, height: number): Tracing | null
{
  // Something of glass only is drawn as if it were solid
  const covering = solids.filter(p => p.alpha >= SEE_THROUGH);
  const solid = covering.length > 0 ? covering : solids;
  const clear = covering.length > 0 ? solids.filter(p => p.alpha < SEE_THROUGH) : [];
  const allPoints = [...solids.map(p => p.verts), ...curves];
  if (!allPoints.some(points => points.length > 1)) return null;

  const { project, roll } = viewOf(allPoints);
  const ground = allPoints.reduce((min, points) => points.reduce((m, p) => Math.min(m, p[2]), min), Infinity);
  const shade = ([x, y, z]: Vec3): Vec3 =>
  {
    const t = (z - ground) / -LIGHT_FALL[2];
    return project([x + LIGHT_FALL[0] * t, y + LIGHT_FALL[1] * t, ground]);
  };
  // No ground under a model that is laid at an angle
  const shadows = roll === 0 ? solid.map(p => p.verts.map(shade)) : [];

  const frame = frameOf([...allPoints.map(points => points.map(project)), ...shadows], width * SCALE, height * SCALE);
  const place = (part: SolidPart): PlacedPart => ({ ...part, at: part.verts.map(v => frame.toRaster(project(v))), normals: normalsOf(part) });
  const placed = solid.map(place);

  const raster: Raster = {
    width: Math.round(width * SCALE), height: Math.round(height * SCALE), ids: new Int32Array(0), depth: new Float32Array(0),
  };
  raster.ids = new Int32Array(raster.width * raster.height);
  raster.depth = new Float32Array(raster.width * raster.height).fill(FAR);

  const regions = fillFaces(raster, placed, frame.size);
  shadows.forEach((points, i) =>
  {
    const at = points.map(frame.toRaster);
    solid[i].tris.forEach(([a, b, c]) => fillTriangle(raster, at[a], at[b], at[c], SHADOW, true));
  });
  removeSpecks(raster);

  const pixels = new Float64Array(regions.length);
  for (let i = 0; i < raster.ids.length; i++) pixels[raster.ids[i]]++;
  regions.forEach((region, i) => { region.area = pixels[i] / SCALE ** 2; });

  const inUnits = (line: Array<Point>): Array<Point> => line.map(([x, y]) => [x / SCALE, y / SCALE]);
  const solidEdges = placed.flatMap(edgesOf);
  const clearEdges = clear.map(place).flatMap(edgesOf);
  const curveLines = curves.map(points => points.map(p => frame.toRaster(project(p))));
  const seen = new Set<string>();

  return {
    width,
    height,
    regions,
    borders: bordersOf(raster, regions).map(b => ({ ...b, points: inUnits(b.points) })),
    hidden: [...solidEdges, ...clearEdges].filter(edge => isNew(edge, seen)).flatMap(edge => stretches(raster, edge, 'behind')).map(inUnits),
    seeThrough: clearEdges.flatMap(edge => stretches(raster, edge, 'front')).map(inUnits),
    curves: curveLines.flatMap(line => stretches(raster, line, 'front')).map(line => inUnits(simplifyLine(line, 0.5))),
    partCount: new Set(regions.filter(r => r.kind === 'face' && r.area > 0).map(r => r.part)).size + clear.length + curves.length,
  };
}

//// VIEW ////

/** From the model to the plane of the picture. */
function viewOf(lines: Array<Array<Vec3>>): { project: (p: Vec3) => Vec3; roll: number }
{
  const right = normalize(cross([0, 0, 1], VIEW_DIRECTION));
  const up = cross(VIEW_DIRECTION, right);
  const flat = (p: Vec3): Vec3 => [dot(p, right), dot(p, up), dot(p, VIEW_DIRECTION)];
  const roll = rollOf(lines.map(points => points.map(flat)));
  const [cos, sin] = [Math.cos(roll), Math.sin(roll)];
  return {
    roll,
    project: (p) =>
    {
      const [x, y, z] = flat(p);
      return [x * cos - y * sin, x * sin + y * cos, z];
    },
  };
}

/** How far to turn a slender, upright model in the picture; 0 for all others. */
function rollOf(lines: Array<Array<Vec3>>): number
{
  const box = lines.reduce((b, points) => points.reduce((q, [x, y]) => q.add(x, y), b), new Box());
  return box.width < box.height * SLENDER ? LAID_OVER : 0;
}

class Box
{
  x0 = Infinity; x1 = -Infinity; y0 = Infinity; y1 = -Infinity;

  add(x: number, y: number): this
  {
    this.x0 = Math.min(this.x0, x); this.x1 = Math.max(this.x1, x);
    this.y0 = Math.min(this.y0, y); this.y1 = Math.max(this.y1, y);
    return this;
  }

  get width(): number { return this.x1 - this.x0; }
  get height(): number { return this.y1 - this.y0; }
}

/** The projected model in the middle of the raster, as large as fits. */
function frameOf(lines: Array<Array<Vec3>>, width: number, height: number): { toRaster: (p: Vec3) => Vec3; size: number }
{
  const box = lines.reduce((b, points) => points.reduce((q, [x, y]) => q.add(x, y), b), new Box());
  const margin = MARGIN * SCALE;
  const scale = Math.min((width - 2 * margin) / (box.width || 1e-9), (height - 2 * margin) / (box.height || 1e-9));
  const [cx, cy] = [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2];
  return {
    size: Math.max(box.width, box.height) || 1,
    toRaster: ([x, y, z]) => [(x - cx) * scale + width / 2, height / 2 - (y - cy) * scale, z * scale],
  };
}

//// RASTER ////

/** Fill every triangle in the raster, and give back the region behind each number in it. */
function fillFaces(raster: Raster, parts: Array<PlacedPart>, size: number): Array<Region>
{
  const none = { area: 0, part: -1, surface: -1, tone: 2 as Tone, normal: [0, 0, 1] as Vec3, offset: 0 };
  const regions: Array<Region> = [{ kind: 'paper', ...none }, { kind: 'shadow', ...none }];
  parts.forEach((p, part) =>
  {
    const surfaces = surfacesOf(p);
    const known = new Map<number, number>(); // surface and tone → region
    p.tris.forEach(([a, b, c], i) =>
    {
      const normal = dot(p.normals[i], VIEW_DIRECTION) < 0 ? p.normals[i].map(v => -v) as Vec3 : p.normals[i];
      const tone = toneOf(normal);
      const key = surfaces[i] * 3 + tone;
      if (!known.has(key))
      {
        known.set(key, regions.length);
        regions.push({ kind: 'face', area: 0, part, surface: surfaces[i], tone, normal, offset: dot(normal, p.verts[a]) / size });
      }
      fillTriangle(raster, p.at[a], p.at[b], p.at[c], known.get(key)!, false);
    });
  });
  return regions;
}

/** The top is light, the left side middle, the right side dark. */
function toneOf([x, y, z]: Vec3): Tone
{
  const light = z * z * (z > 0 ? 1 : 0.1) + x * x * (x < 0 ? 0.6 : 0.4) + y * y * (y < 0 ? 0.18 : 0.5);
  return light > 0.78 ? 2 : light > 0.36 ? 1 : 0;
}

/** Every pixel whose middle lies in the triangle, where it is nearest or, for a shadow, where nothing is. */
function fillTriangle({ width, height, ids, depth }: Raster, a: Vec3, b: Vec3, c: Vec3, id: number, onlyPaper: boolean): void
{
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) < 1e-9) return;
  const y0 = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5));
  const y1 = Math.min(height - 1, Math.floor(Math.max(a[1], b[1], c[1]) - 0.5));
  const x0 = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]) - 0.5));
  const x1 = Math.min(width - 1, Math.floor(Math.max(a[0], b[0], c[0]) - 0.5));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++)
  {
    const [px, py] = [x + 0.5, y + 0.5];
    const u = ((c[1] - b[1]) * (b[0] - px) - (c[0] - b[0]) * (b[1] - py)) / area;
    const v = ((a[1] - c[1]) * (c[0] - px) - (a[0] - c[0]) * (c[1] - py)) / area;
    const w = 1 - u - v;
    if (u < 0 || v < 0 || w < 0) continue;
    const i = y * width + x;
    if (onlyPaper)
    {
      if (ids[i] === PAPER) ids[i] = id;
      continue;
    }
    const z = u * a[2] + v * b[2] + w * c[2];
    if (z > depth[i] + 0.05)
    {
      depth[i] = z;
      ids[i] = id;
    }
  }
}

/** Areas too small to see take the region most around them. */
function removeSpecks({ width, ids }: Raster): void
{
  const mark = new Int32Array(ids.length);
  const cells = new Int32Array(MIN_PIXELS);
  for (let start = 0, run = 1; start < ids.length; start++)
  {
    const id = ids[start];
    // Seen before, from the pixel to the left or above
    if ((start % width > 0 && ids[start - 1] === id) || (start >= width && ids[start - width] === id)) continue;
    run++;
    let count = 1;
    cells[0] = start;
    mark[start] = run;
    const around = new Map<number, number>();
    for (let k = 0; k < count && count < MIN_PIXELS; k++)
    {
      const i = cells[k];
      const x = i % width;
      for (let d = 0; d < 4 && count < MIN_PIXELS; d++)
      {
        const j = d === 0 ? (x > 0 ? i - 1 : -1) : d === 1 ? (x < width - 1 ? i + 1 : -1) : d === 2 ? i - width : i + width;
        if (j < 0 || j >= ids.length || mark[j] === run) continue;
        if (ids[j] !== id)
        {
          around.set(ids[j], (around.get(ids[j]) ?? 0) + 1);
          continue;
        }
        mark[j] = run;
        cells[count++] = j;
      }
    }
    if (count >= MIN_PIXELS || around.size === 0) continue;
    const [to] = [...around].reduce((most, next) => next[1] > most[1] ? next : most);
    for (let k = 0; k < count; k++) ids[cells[k]] = to;
  }
}

//// EDGES ////

/** An edge as one number: the lower index of its two points first. */
const EDGE_BASE = 1e7;
const edgeKey = (a: number, b: number): number => a < b ? a * EDGE_BASE + b : b * EDGE_BASE + a;

function normalsOf({ verts, tris }: SolidPart): Array<Vec3>
{
  return tris.map(([a, b, c]) => normalize(cross(subtract(verts[b], verts[a]), subtract(verts[c], verts[a]))));
}

/** A number per triangle: the same for triangles that flow into each other without a fold. */
function surfacesOf({ tris, normals }: PlacedPart): Array<number>
{
  const parent = tris.map((_, i) => i);
  const find = (i: number): number =>
  {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const edges = new Map<number, number>();
  tris.forEach(([a, b, c], i) => [edgeKey(a, b), edgeKey(b, c), edgeKey(c, a)].forEach((key) =>
  {
    const other = edges.get(key);
    if (other === undefined) edges.set(key, i);
    else if (dot(normals[other], normals[i]) > SMOOTH) parent[find(i)] = find(other);
  }));
  return tris.map((_, i) => find(i));
}

/** The edges one would draw: the folds, the open ends, and where something round turns away. */
function edgesOf({ tris, normals, at }: PlacedPart): Array<Array<Vec3>>
{
  const sides = new Map<number, [number, number | null]>();
  tris.forEach(([a, b, c], i) => [edgeKey(a, b), edgeKey(b, c), edgeKey(c, a)].forEach((key) =>
  {
    const first = sides.get(key);
    sides.set(key, first ? [first[0], i] : [i, null]);
  }));
  const facing = (n: Vec3): boolean => dot(n, VIEW_DIRECTION) > 0;
  return [...sides].filter(([, [i, j]]) =>
  {
    if (j === null) return true;
    const [n, m] = [normals[i], normals[j]];
    return dot(n, m) <= SMOOTH || facing(n) !== facing(m);
  }).map(([key]) => [at[Math.floor(key / EDGE_BASE)], at[key % EDGE_BASE]]);
}

/** Parts that touch have the same edge in the same place: once is enough. */
function isNew(edge: Array<Vec3>, seen: Set<string>): boolean
{
  const name = edge.map(p => `${Math.round(p[0] / 2)},${Math.round(p[1] / 2)}`).sort().join();
  if (seen.has(name)) return false;
  seen.add(name);
  return true;
}

/** The stretches of a line that lie behind a face, or in front of all of them. */
function stretches(raster: Raster, line: Array<Vec3>, want: 'behind' | 'front'): Array<Array<Point>>
{
  const NEAR = 4;
  const STEP = 2;
  const SHORT = 8;
  const { width, height, depth } = raster;

  // Behind when everything around the point is nearer: or an edge would hide behind its own face
  const behind = ([x, y, z]: Vec3): boolean => [-2, 0, 2].every(dx => [-2, 0, 2].every((dy) =>
  {
    const [i, j] = [Math.floor(x) + dx, Math.floor(y) + dy];
    return i >= 0 && j >= 0 && i < width && j < height && depth[j * width + i] > z + NEAR;
  }));

  const points = line.slice(1).reduce<Array<Vec3>>((all, q, i) =>
  {
    const p = line[i];
    const count = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / STEP));
    all.push(...Array.from({ length: count }, (_, k): Vec3 =>
    {
      const t = (k + 1) / count;
      return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
    }));
    return all;
  }, [line[0]]);

  const runs = points.reduce<Array<Array<Vec3>>>((all, p, i) =>
  {
    if (behind(p) !== (want === 'behind')) return all;
    const run = all[all.length - 1];
    if (run && run[run.length - 1] === points[i - 1]) run.push(p);
    else all.push([p]);
    return all;
  }, []);

  const least = Math.min(SHORT, lengthOf(points) * 0.8);
  const straight = line.length === 2;
  return runs.filter(run => run.length > 1 && lengthOf(run) >= least)
    .map(run => (straight ? [run[0], run[run.length - 1]] : run).map(([x, y]): Point => [x, y]));
}

function lengthOf(points: Array<Vec3>): number
{
  return points.reduce((sum, p, i) => i ? sum + Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) : 0, 0);
}

//// VECTORS ////

function subtract(a: Vec3, b: Vec3): Vec3
{
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Vec3, b: Vec3): number
{
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3
{
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(a: Vec3): Vec3
{
  const length = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
}
