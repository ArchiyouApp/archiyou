/**
 * tests/explode-layers.test.ts — how a model is taken apart for its card picture, on the
 * shapes it was made for: a wall, a gable roof, a table, and things that must stay whole.
 */

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';

import { explodeOffsets, type ExplodeGroup } from '../src/viewer/explode-layers';

/** A box by size and centre, turned about y by `slope` degrees after placing. */
function block(size: [number, number, number], at: [number, number, number], slope = 0): ExplodeGroup
{
  const geometry = new THREE.BoxGeometry(...size).translate(...at).rotateY(THREE.MathUtils.degToRad(slope));
  return { positions: [geometry.attributes.position.array] };
}

const rounded = (offsets: Array<THREE.Vector3>) => offsets.map(o => o.toArray().map(x => Math.round(x) + 0));

describe('explodeOffsets', () =>
{
  it('opens a wall both ways along its thickness, in the order of its layers', () =>
  {
    const [inside, frame, outside] = explodeOffsets([
      block([3000, 12, 2700], [0, 126, 0]), block([3000, 235, 2700], [0, 0, 0]), block([3000, 15, 2700], [0, -125, 0]),
    ]);
    expect(frame.length()).toBeCloseTo(0);
    expect(inside.y).toBeCloseTo(510); // 0.17 of the largest side
    expect(outside.y).toBeCloseTo(-510);
    expect([inside.x, inside.z, outside.x, outside.z].every(v => Math.abs(v) < 1e-6)).toBe(true);
  });

  it('opens the slopes of a roof outward, each from its own inner layer', () =>
  {
    const slope = (angle: number) => [block([3000, 5000, 170], [0, 0, 2000], angle), block([3000, 5000, 20], [0, 0, 2120], angle)];
    const [leftInner, leftOuter, rightInner, rightOuter] = explodeOffsets([...slope(-40), ...slope(40)]);
    expect(leftInner.length()).toBeCloseTo(0);
    expect(rightInner.length()).toBeCloseTo(0);
    expect(leftOuter.x).toBeLessThan(-100);
    expect(rightOuter.x).toBeGreaterThan(100);
    expect(leftOuter.z).toBeGreaterThan(100);
    expect(rightOuter.z).toBeCloseTo(leftOuter.z);
  });

  it('keeps together what sits inside each other', () =>
  {
    const [rafters, insulation, board] = explodeOffsets([
      block([3000, 5000, 170], [0, 0, 0]), block([2800, 4800, 150], [0, 0, 5]), block([3000, 5000, 20], [0, 0, 100]),
    ]);
    expect(insulation.toArray()).toEqual(rafters.toArray());
    expect(board.z).toBeGreaterThan(rafters.z);
  });

  it('leaves what sits within another group in its place there', () =>
  {
    // The walls of a house, a window just proud of the front one, a floor inside, the roof on top
    const walls = { positions: [
      ...block([5000, 200, 3000], [0, -2000, 0]).positions, ...block([5000, 200, 3000], [0, 2000, 0]).positions,
    ] };
    const [house, window, floor, roof] = explodeOffsets([
      walls, block([1000, 220, 1200], [500, -2000, 0]), block([4800, 3800, 200], [0, 0, 0]), block([5600, 4800, 300], [0, 0, 1700]),
    ]);
    expect(window.toArray()).toEqual(house.toArray());
    expect(floor.toArray()).toEqual(house.toArray());
    expect(roof.z).toBeGreaterThan(house.z + 500);
  });

  it('opens a stack of many layers into four at most', () =>
  {
    const offsets = explodeOffsets(Array.from({ length: 9 }, (_, i) => block([3000, 2000, 10 + i], [0, 0, i * 40])));
    expect(new Set(offsets.map(o => Math.round(o.z))).size).toBe(4);
    expect(offsets.every((o, i) => i === 0 || o.z >= offsets[i - 1].z)).toBe(true);
  });

  it('leaves whole what has nothing to take apart', () =>
  {
    expect(explodeOffsets([])).toEqual([]);
    expect(rounded(explodeOffsets([block([10, 10, 10], [0, 0, 0])]))).toEqual([[0, 0, 0]]);
    expect(rounded(explodeOffsets([{ positions: [] }, { positions: [] }]))).toEqual([[0, 0, 0], [0, 0, 0]]);
    const pile = Array.from({ length: 41 }, (_, i) => block([10, 10, 1], [0, 0, i * 5]));
    expect(explodeOffsets(pile).every(o => o.length() === 0)).toBe(true);
  });
});
