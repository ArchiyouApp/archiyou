/**
 * explode-layers.ts — taking any model apart for a picture, without being told how.
 *
 * A model is a handful of groups (the layers of a wall, the top and the trestles of a
 * table). Most are flat, and flat things lie on each other: so every group gets a normal
 * (the direction it is thinnest in), groups with the same normal form a stack, and a stack
 * opens along that normal in the order it already has. A wall opens into its boards and its
 * frame, a gable roof into two stacks that each open outward, a table lifts its top. What
 * sits within another group (windows and floors within the walls) stays in its place there.
 *
 * Pure geometry, no scene: positions in, one offset per group out. card-picture.ts draws it.
 */

import * as THREE from 'three';

/** A group of parts that moves as one: the vertex positions (x, y, z, …) of its parts. */
export interface ExplodeGroup
{
  positions: Array<ArrayLike<number>>;
}

/** The room between two layers, as a part of the model's largest side. */
const GAP = 0.17;
/** A stack never opens further than this many gaps, however many layers it has. */
const MAX_GAPS = 2.6;
const MAX_LAYERS = 4;
/** More groups than this is not a set of layers but a pile of parts: leave it whole. */
const MAX_GROUPS = 40;
/** Normals within about 14° are the same direction. */
const PARALLEL = 0.97;
/** How far a group may stick out of another and still be within it, as a part of the
 *  model's largest side: a window frame a little proud of the wall. */
const WITHIN = 0.005;

interface Layer
{
  groups: Array<number>;
  lo: number;
  hi: number;
}

/** How far each group moves, in the order given. All zero when there is nothing to take apart. */
export function explodeOffsets(groups: Array<ExplodeGroup>): Array<THREE.Vector3>
{
  if (groups.length > MAX_GROUPS) return groups.map(() => new THREE.Vector3());

  const holders = holdersOf(groups);
  const outer = [...new Set(holders)];
  const offsets = stackOffsets(outer.map(h => ({ positions: groups.filter((_, i) => holders[i] === h).flatMap(g => g.positions) })));
  return holders.map(h => offsets[outer.indexOf(h)].clone());
}

/** For each group the index of the group it moves with: the largest one it sits within, or
 *  itself. */
function holdersOf(groups: Array<ExplodeGroup>): Array<number>
{
  const boxes = groups.map(boxOf);
  const size = boxes.reduce((all, b) => all.union(b), new THREE.Box3()).getSize(new THREE.Vector3());
  const tolerance = Math.max(size.x, size.y, size.z) * WITHIN;
  const volumes = boxes.map((b) => { const s = b.getSize(new THREE.Vector3()); return s.x * s.y * s.z; });

  const within = (i: number, j: number) => volumes[j] > volumes[i]
    && boxes[j].containsPoint(boxes[i].getCenter(new THREE.Vector3())) // not a board lying against it
    && boxes[j].clone().expandByScalar(tolerance).containsBox(boxes[i]);

  // Always to a larger one, so this ends
  const holder = (i: number): number =>
  {
    const around = boxes.map((_, j) => j).filter(j => within(i, j));
    return around.length ? holder(around.reduce((a, b) => (volumes[b] > volumes[a] ? b : a))) : i;
  };
  return groups.map((_, i) => (boxes[i].isEmpty() ? i : holder(i)));
}

function boxOf(group: ExplodeGroup): THREE.Box3
{
  const box = new THREE.Box3();
  eachVertex(group, v => box.expandByPoint(v));
  return box;
}

function stackOffsets(groups: Array<ExplodeGroup>): Array<THREE.Vector3>
{
  const offsets = groups.map(() => new THREE.Vector3());
  if (groups.length < 2) return offsets;

  const box = groups.map(boxOf).reduce((all, b) => all.union(b), new THREE.Box3());
  if (box.isEmpty()) return offsets;
  const size = box.getSize(new THREE.Vector3());
  const middle = box.getCenter(new THREE.Vector3());
  const gap = Math.max(size.x, size.y, size.z) * GAP;

  const normals = groups.map(flatNormal);
  const stacks = normals.reduce<Array<Array<number>>>((acc, normal, i) =>
  {
    const same = acc.find(stack => Math.abs(normals[stack[0]].dot(normal)) > PARALLEL);
    if (!same) return [...acc, [i]];
    same.push(i);
    return acc;
  }, []);

  stacks.forEach((stack) =>
  {
    const normal = normals[stack[0]];
    const layers = layersOf(stack.map(i => ({ groups: [i], ...extentAlong(groups[i], normal) })));
    const off = layers.reduce((sum, l) => sum + (l.lo + l.hi) / 2, 0) / layers.length - middle.dot(normal);
    const step = Math.min(gap, gap * MAX_GAPS / Math.max(layers.length - 1, 1));
    // A stack beside the middle (a roof slope) opens outward from its inner layer, one
    // around the middle (a wall) opens both ways.
    const side = Math.abs(off) > gap * 0.5 ? Math.sign(off) : 0;
    const first = layers.length === 1 ? side
      : side > 0 ? 0
      : side < 0 ? -(layers.length - 1)
      : -(layers.length - 1) / 2;
    layers.forEach((layer, k) => layer.groups.forEach(i => offsets[i].copy(normal).multiplyScalar((first + k) * step)));
  });

  return offsets;
}

/** The layers of a stack, in order: what sits inside each other is one layer (rafters and
 *  the insulation between them), and at most MAX_LAYERS, the thinnest joining a neighbour. */
function layersOf(parts: Array<Layer>): Array<Layer>
{
  const nested = (a: Layer, b: Layer) =>
    Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo) > 0.5 * Math.min(a.hi - a.lo, b.hi - b.lo);

  const layers = [...parts]
    .sort((a, b) => (a.lo + a.hi) - (b.lo + b.hi))
    .reduce<Array<Layer>>((acc, part) =>
    {
      const last = acc[acc.length - 1];
      return (last && nested(last, part)) ? [...acc.slice(0, -1), join(last, part)] : [...acc, part];
    }, []);

  return Array.from({ length: Math.max(0, layers.length - MAX_LAYERS) }).reduce<Array<Layer>>((acc) =>
  {
    const thickness = acc.map(l => l.hi - l.lo);
    const thin = thickness.indexOf(Math.min(...thickness));
    const before = (thin > 0) && (thin === acc.length - 1 || thickness[thin - 1] < thickness[thin + 1]);
    const a = before ? thin - 1 : thin;
    return [...acc.slice(0, a), join(acc[a], acc[a + 1]), ...acc.slice(a + 2)];
  }, layers);
}

function join(a: Layer, b: Layer): Layer
{
  return { groups: [...a.groups, ...b.groups], lo: Math.min(a.lo, b.lo), hi: Math.max(a.hi, b.hi) };
}

/** Plain loops here and nowhere else: a model has hundreds of thousands of vertices. The
 *  vector is reused; copy it to keep it. */
function eachVertex(group: ExplodeGroup, visit: (v: THREE.Vector3) => void): void
{
  const v = new THREE.Vector3();
  group.positions.forEach((p) =>
  {
    for (let i = 0; i + 2 < p.length; i += 3) visit(v.set(p[i], p[i + 1], p[i + 2]));
  });
}

function extentAlong(group: ExplodeGroup, normal: THREE.Vector3): { lo: number; hi: number }
{
  let lo = Infinity;
  let hi = -Infinity;
  eachVertex(group, (v) =>
  {
    const d = v.dot(normal);
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
  });
  return { lo, hi };
}

/** The direction a group is thinnest in: the axis of least variance of its vertices,
 *  pointing up (or back, or right, when it lies level). */
function flatNormal(group: ExplodeGroup): THREE.Vector3
{
  let n = 0;
  const mean = new THREE.Vector3();
  eachVertex(group, (v) => { mean.add(v); n++; });
  if (n === 0) return new THREE.Vector3(0, 0, 1);
  mean.divideScalar(n);

  const c = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  eachVertex(group, (v) =>
  {
    const x = v.x - mean.x;
    const y = v.y - mean.y;
    const z = v.z - mean.z;
    c[0][0] += x * x; c[0][1] += x * y; c[0][2] += x * z;
    c[1][1] += y * y; c[1][2] += y * z; c[2][2] += z * z;
  });
  c[1][0] = c[0][1];
  c[2][0] = c[0][2];
  c[2][1] = c[1][2];

  const normal = leastAxis(c);
  const leading = [normal.z, normal.y, normal.x].find(x => Math.abs(x) > 1e-3) ?? 1;
  return normal.multiplyScalar(Math.sign(leading));
}

/** The eigenvector of the smallest eigenvalue of a symmetric 3×3 matrix (Jacobi rotations). */
function leastAxis(matrix: Array<Array<number>>): THREE.Vector3
{
  const AXES = [0, 1, 2];
  const multiply = (p: Array<Array<number>>, q: Array<Array<number>>) =>
    AXES.map(i => AXES.map(j => AXES.reduce((sum, k) => sum + p[i][k] * q[k][j], 0)));
  const transpose = (p: Array<Array<number>>) => AXES.map(i => AXES.map(j => p[j][i]));

  const scale = Math.max(...matrix.flat().map(Math.abs)) || 1;
  const start = { a: matrix.map(row => row.map(x => x / scale)), e: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] };
  const sweeps = Array.from({ length: 12 }).flatMap(() => [[0, 1], [0, 2], [1, 2]]);
  const { a, e } = sweeps.reduce<typeof start>((m, [p, q]) =>
  {
    if (Math.abs(m.a[p][q]) < 1e-12) return m;
    const angle = 0.5 * Math.atan2(2 * m.a[p][q], m.a[q][q] - m.a[p][p]);
    const r = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    r[p][p] = Math.cos(angle);
    r[q][q] = Math.cos(angle);
    r[p][q] = Math.sin(angle);
    r[q][p] = -Math.sin(angle);
    return { a: multiply(multiply(transpose(r), m.a), r), e: multiply(m.e, r) };
  }, start);

  const least = AXES.reduce((best, i) => (a[i][i] < a[best][best] ? i : best), 0);
  return new THREE.Vector3(e[0][least], e[1][least], e[2][least]).normalize();
}
