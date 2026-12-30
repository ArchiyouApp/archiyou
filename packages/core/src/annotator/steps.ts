/**
 *  steps.ts
 *    Where the outline of a flat drawing jumps: the underside of the head of a bolt, the inside of
 *    the leg of an angle. Those are the sizes to give next to the overall ones (Annotator.autoDimView).
 *
 *    Works on the lines of a drawing as they are seen from its four sides, so it does not matter
 *    how they are cut into curves, which differs between the kernels. Plain numbers, no shapes.
 */

export type Axis = 'x' | 'y';
export type Point2D = { x: number, y: number };
export type Segment2D = [Point2D, Point2D];

/** A jump counts from this part of the size of the drawing on: more than the teeth of a thread */
const MIN_JUMP = 0.1;

/** Positions closer together than this part of the size are one */
const SAME_POSITION = 1e-3;

/** A piece longer than this part of the whole says nothing: it is the whole without a thin plate */
const MAX_PIECE = 0.95;

/** With more pieces than this it is a pattern (teeth, waves), not a few sizes */
const MAX_PIECES = 5;

/** The pieces between the jumps of the outline along `axis`, as [from, to]. Without the ones that
 *  follow from the others: none for an outline without jumps, and only the middle of a | b | a. */
export function stepsAlong(segments: Array<Segment2D>, axis: Axis): Array<[number, number]>
{
    const across: Axis = (axis === 'x') ? 'y' : 'x';
    const [min, max] = rangeOf(segments, axis);
    const [low, high] = rangeOf(segments, across);
    const same = (max - min) * SAME_POSITION;
    if (!(max > min) || !(high > low)) return [];

    const isJump = (at: number): boolean =>
    {
        const [before, after] = [at - same, at + same].map(position => outlineAt(segments, axis, position));
        return !!before && !!after
            && [0, 1].some(side => Math.abs(before[side]! - after[side]!) >= (high - low) * MIN_JUMP);
    };

    // a jump has a line across the axis
    const positions = segments
        .filter(([a, b]) => Math.abs(a[axis] - b[axis]) <= same / 10)
        .map(([a]) => a[axis])
        .filter(at => at - min > 2 * same && max - at > 2 * same)
        .sort((a, b) => a - b)
        .reduce((unique: Array<number>, at) =>
            (unique.length && at - unique.at(-1)! <= 2 * same) ? unique : [...unique, at], [])
        .filter(isJump);
    if (!positions.length) return [];

    const ends = [min, ...positions, max];
    const pieces = ends
        .slice(1)
        .map((to, i) => [ends[i]!, to] as [number, number]);
    if (pieces.length > MAX_PIECES) return [];

    return withoutMirrored(pieces, 2 * same)
        .filter(([from, to]) => to - from <= (max - min) * MAX_PIECE);
}

/** Pieces that are the same from both ends: the outer two follow from the rest and the whole, and
 *  of the others one of each pair is enough */
function withoutMirrored(pieces: Array<[number, number]>, tolerance: number): Array<[number, number]>
{
    const lengths = pieces.map(([from, to]) => to - from);
    const mirrored = pieces.length > 1
        && lengths.every((length, i) => Math.abs(length - lengths.at(-1 - i)!) <= tolerance);
    if (!mirrored) return pieces;
    return (pieces.length === 2)
        ? pieces.slice(0, 1)
        : pieces.slice(1, Math.ceil(pieces.length / 2));
}

/** The smallest and largest coordinate on an axis */
function rangeOf(segments: Array<Segment2D>, axis: Axis): [number, number]
{
    return segments
        .flat()
        .reduce(([min, max], point) => [Math.min(min, point[axis]), Math.max(max, point[axis])], [Infinity, -Infinity]);
}

/** The lowest and highest point of the drawing across `axis` at a position on it; null where it is empty */
function outlineAt(segments: Array<Segment2D>, axis: Axis, position: number): [number, number] | null
{
    const across: Axis = (axis === 'x') ? 'y' : 'x';
    const hits = segments
        .filter(([a, b]) => (a[axis] - position) * (b[axis] - position) < 0)
        .map(([a, b]) => a[across] + (position - a[axis]) / (b[axis] - a[axis]) * (b[across] - a[across]));
    return hits.length
        ? hits.reduce(([min, max], hit) => [Math.min(min, hit), Math.max(max, hit)], [Infinity, -Infinity])
        : null;
}
