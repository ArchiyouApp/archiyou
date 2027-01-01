/**
 * borders.ts — the borders between the areas of a raster as clean lines.
 *
 * A border is walked once, from one point where three areas meet to the next. The steps of the
 * pixels are taken out by cutting it into straight runs, fitting a line to each, and putting
 * the corners where two of those lines cross.
 */

import type { Region } from './trace.js';

export type Point = [number, number];

export interface Border
{
  /** Numbers of the regions on either side. */
  left: number;
  right: number;
  /** Between two faces, around the model, or around the shadow. A 'band' is no edge: the
   *  same round surface goes from one tone to the next there. */
  kind: 'edge' | 'outline' | 'shadow' | 'band';
  points: Array<Point>;
}

interface Cells
{
  width: number;
  height: number;
  ids: Int32Array;
  depth: Float32Array;
}

/** A step in depth this large within one surface is an edge too: it passes in front of itself. */
const JUMP = 0.012;
/** How far a line may lie from the pixels it replaces. */
const TOLERANCE = 0.95;
/** A run with fewer points says too little about its direction to fit a line to. */
const MIN_RUN = 8;

/** The ways on from a corner of a pixel: right, down, left, up. */
const WAYS: Array<Point> = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const EVERY_WAY = [0, 1, 2, 3];

/** All borders, in raster pixels. */
export function bordersOf(cells: Cells, regions: Array<Region>): Array<Border>
{
  const { width, height, ids, depth } = cells;
  const outside = (x: number, y: number): boolean => x < 0 || y < 0 || x >= width || y >= height;
  const idAt = (x: number, y: number): number => outside(x, y) ? 0 : ids[y * width + x];
  const depthAt = (x: number, y: number): number => outside(x, y) ? -1e30 : depth[y * width + x];

  // The pixels left and right of each way on from a corner
  const leftOf = (x: number, y: number, way: number): Point => way === 0 ? [x, y - 1] : way === 1 ? [x, y] : way === 2 ? [x - 1, y] : [x - 1, y - 1];
  const rightOf = (x: number, y: number, way: number): Point => way === 0 ? [x, y] : way === 1 ? [x - 1, y] : way === 2 ? [x - 1, y - 1] : [x, y - 1];
  const isBorder = (x: number, y: number, way: number): boolean => idAt(...leftOf(x, y, way)) !== idAt(...rightOf(x, y, way));
  const waysFrom = (x: number, y: number): Array<number> => EVERY_WAY.filter(way => isBorder(x, y, way));

  const columns = width + 1;
  const walked = new Uint8Array(columns * (height + 1)); // bit n: way n from here was walked
  const borders: Array<Border> = [];

  const walk = (startX: number, startY: number, startWay: number): void =>
  {
    const left = idAt(...leftOf(startX, startY, startWay));
    const right = idAt(...rightOf(startX, startY, startWay));
    const points: Array<Point> = [[startX, startY]];
    const jumps: Array<number> = [];
    let [x, y, way] = [startX, startY, startWay];
    for (;;)
    {
      jumps.push(Math.abs(depthAt(...leftOf(x, y, way)) - depthAt(...rightOf(x, y, way))));
      const back = (way + 2) % 4;
      walked[y * columns + x] |= 1 << way;
      x += WAYS[way][0];
      y += WAYS[way][1];
      walked[y * columns + x] |= 1 << back;
      points.push([x, y]);
      if (x === startX && y === startY) break;
      const ways = waysFrom(x, y);
      if (ways.length !== 2) break;
      way = ways[0] === back ? ways[1] : ways[0];
    }
    jumps.sort((a, b) => a - b);
    const kind = kindOf(regions[left], regions[right], jumps[jumps.length >> 1] > width * JUMP);
    borders.push({ left, right, kind, points: smooth(points) });
  };

  // First from where three or four areas meet, then the rings that are left
  const onRing: Array<Point> = [];
  for (let y = 0; y <= height; y++) for (let x = 0; x <= width; x++)
  {
    if (x > 0 && y > 0 && x < width && y < height)
    {
      const i = y * width + x;
      if (ids[i] === ids[i - 1] && ids[i] === ids[i - width] && ids[i] === ids[i - width - 1]) continue;
    }
    const ways = waysFrom(x, y);
    if (ways.length === 2) onRing.push([x, y]);
    else ways.filter(way => !(walked[y * columns + x] & (1 << way))).forEach((way) =>
    {
      if (!(walked[y * columns + x] & (1 << way))) walk(x, y, way);
    });
  }
  onRing.forEach(([x, y]) => { if (!walked[y * columns + x]) walk(x, y, waysFrom(x, y)[0]); });
  return borders;
}

function kindOf(a: Region, b: Region, jumps: boolean): Border['kind']
{
  const faces = [a, b].filter(r => r.kind === 'face').length;
  if (faces < 2) return faces === 0 ? 'shadow' : 'outline';
  return a.part !== b.part || a.surface !== b.surface || jumps ? 'edge' : 'band';
}

//// SHAPES ////

/** The outline of all regions `pick` is true for, as the path of an SVG with its holes. */
export function outlineOf(borders: Array<Border>, regions: Array<Region>, pick: (region: Region) => boolean): string
{
  const picked = regions.map(pick);
  // Always with the area on the left, so pieces that belong together run on into each other
  const pieces = borders.filter(b => picked[b.left] !== picked[b.right])
    .map(b => picked[b.left] ? b.points : [...b.points].reverse());

  const id = (p: Point): string => `${p[0]},${p[1]}`;
  const starts = new Map<string, Array<Array<Point>>>();
  pieces.forEach((piece) =>
  {
    const key = id(piece[0]);
    starts.set(key, [...(starts.get(key) ?? []), piece]);
  });

  const used = new Set<Array<Point>>();
  return pieces.map((first) =>
  {
    if (used.has(first)) return '';
    used.add(first);
    const ring = [...first];
    while (id(ring[0]) !== id(ring[ring.length - 1]))
    {
      const next = starts.get(id(ring[ring.length - 1]))?.find(piece => !used.has(piece));
      if (!next) break;
      used.add(next);
      ring.push(...next.slice(1));
    }
    return `${pathOf(ring.slice(0, -1))}Z`;
  }).join('');
}

/** A line as the path of an SVG. */
export function pathOf(points: Array<Point>): string
{
  const round = (v: number): number => Math.round(v * 10) / 10;
  return `M${points.map(([x, y]) => `${round(x)} ${round(y)}`).join('L')}`;
}

//// LINES ////

function smooth(points: Array<Point>): Array<Point>
{
  const last = points[points.length - 1];
  const closed = points.length > 5 && points[0][0] === last[0] && points[0][1] === last[1];
  const middles = points.slice(1).map((p, i): Point => [(p[0] + points[i][0]) / 2, (p[1] + points[i][1]) / 2]);
  if (!closed) return fitRuns([points[0], ...middles, last], false);

  // A ring has to start on a true corner: the point farthest from its middle
  const center = middleOf(middles);
  const start = middles.reduce((far, p, i) => distance(p, center) > distance(middles[far], center) ? i : far, 0);
  return fitRuns([...middles.slice(start), ...middles.slice(0, start + 1)], true);
}

/** A straight line through a run of points: a point on it and its direction. */
interface FittedLine
{
  through: Point;
  along: Point;
}

function fitRuns(points: Array<Point>, closed: boolean): Array<Point>
{
  const half = points.length >> 1;
  const corners = closed
    ? [...cornersOf(points.slice(0, half + 1), TOLERANCE).slice(0, -1), ...cornersOf(points.slice(half), TOLERANCE).map(i => i + half)]
    : cornersOf(points, TOLERANCE);
  const lines = corners.slice(1).map((to, i) => fitLine(points.slice(corners[i] + 1, to)));

  const last = corners.length - 1;
  const line = corners.map((at, i) => (i === 0 || i === last) ? points[at] : meet(points[at], lines[i - 1], lines[i]));
  if (closed) line[0] = line[last] = meet(points[corners[0]], lines[last - 1], lines[0]);
  return line;
}

function fitLine(run: Array<Point>): FittedLine | null
{
  if (run.length < MIN_RUN) return null;
  const through = middleOf(run);
  const [xx, xy, yy] = run.reduce(([a, b, c], p) =>
  {
    const [x, y] = [p[0] - through[0], p[1] - through[1]];
    return [a + x * x, b + x * y, c + y * y];
  }, [0, 0, 0]);
  const angle = Math.atan2(2 * xy, xx - yy) / 2;
  return { through, along: [Math.cos(angle), Math.sin(angle)] };
}

/** Where the lines on both sides of a corner cross, or the nearest point on the one there is. */
function meet(corner: Point, before: FittedLine | null, after: FittedLine | null): Point
{
  if (before && after)
  {
    const turn = before.along[0] * after.along[1] - before.along[1] * after.along[0];
    if (Math.abs(turn) > 0.08)
    {
      const [dx, dy] = [after.through[0] - before.through[0], after.through[1] - before.through[1]];
      const t = (dx * after.along[1] - dy * after.along[0]) / turn;
      const crossing: Point = [before.through[0] + before.along[0] * t, before.through[1] + before.along[1] * t];
      if (distance(crossing, corner) < 2.5) return crossing;
    }
  }
  const line = before ?? after;
  if (!line) return corner;
  const t = (corner[0] - line.through[0]) * line.along[0] + (corner[1] - line.through[1]) * line.along[1];
  return [line.through[0] + line.along[0] * t, line.through[1] + line.along[1] * t];
}

/** The line with only the points that matter within `tolerance`. */
export function simplifyLine(points: Array<Point>, tolerance: number): Array<Point>
{
  return cornersOf(points, tolerance).map(i => points[i]);
}

/** Douglas-Peucker: the indices of the points that make up the line within `tolerance`. */
function cornersOf(points: Array<Point>, tolerance: number): Array<number>
{
  if (points.length < 3) return points.map((_, i) => i);
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: Array<Point> = [[0, points.length - 1]];
  while (stack.length)
  {
    const [from, to] = stack.pop()!;
    const [ax, ay] = points[from];
    const [dx, dy] = [points[to][0] - ax, points[to][1] - ay];
    const length = Math.hypot(dx, dy);
    let [most, at] = [tolerance, -1];
    for (let i = from + 1; i < to; i++)
    {
      const [px, py] = [points[i][0] - ax, points[i][1] - ay];
      // Ends in one place: the distance to that place
      const off = length < 1e-9 ? Math.hypot(px, py) : Math.abs(dy * px - dx * py) / length;
      if (off > most) [most, at] = [off, i];
    }
    if (at < 0) continue;
    keep[at] = 1;
    stack.push([from, at], [at, to]);
  }
  return points.map((_, i) => i).filter(i => keep[i]);
}

function middleOf(points: Array<Point>): Point
{
  const sum = points.reduce<Point>((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0]);
  return [sum[0] / points.length, sum[1] / points.length];
}

function distance(a: Point, b: Point): number
{
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}
