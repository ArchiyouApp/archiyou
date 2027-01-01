/**
 * @file panelseams.ts
 * @description Boards that are larger than a sheet: where to divide them, and the studs behind the seams.
 *
 *  The seams are straight over the whole panel, one way or two ways, along or square to one of its sides.
 *  Of all the ways that give boards that fit a sheet it takes the one with the fewest, whose studs have
 *  a beam or a stud at both ends. Studs run from beam to beam, and stop at holes; where seams cross, those
 *  of the second way are short ones in between.
 */

import type { Point3 } from '../../modeler/topology/Topology';
import { areaVector, cross, dot, minus, plus, size, slice, unit, volumeOf } from './flatsolid';
import type { FlatSolid, HalfSpace } from './flatsolid';

type Quad = [Point3, Point3, Point3, Point3];

/** Corners as of a beam: start and end of the one edge, end and start of the other */
export interface SeamStud { outside: Quad; inside: Quad; along: Point3 }

export interface SeamsOptions
{
    /** What is free within the beams, as rings: on the outside of the panel and on its inside */
    free: [Point3[][], Point3[][]];
    boards: FlatSolid[];
    /** The sides of the panel: the ways seams can run */
    sides: Point3[];
    normal: Point3;
    /** Of a stud */
    width: number;
    sheet: [number, number];
    /** Between two boards */
    gap: number;
    tolerance: number;
}

/** The rectangles around an outline that have a side along two of its corners */
export function rectangles(outline: Point3[], normal: Point3): Array<{ length: number, width: number }>
{
    return outline.flatMap((p, i) => outline.slice(i + 1).map(q =>
    {
        const x = unit(minus(q, p)), y = cross(normal, x);
        const [length, width] = [x, y].map(way => { const [low, high] = span(outline.map(point => dot(point, way))); return high - low; }).sort((a, b) => b - a) as [number, number];
        return { length, width };
    }));
}

/** If one of them comes out of a sheet */
export const fitsIn = ([a, b]: [number, number], tolerance: number) => ({ length, width }: { length: number, width: number }): boolean =>
    length <= Math.max(a, b) + tolerance && width <= Math.min(a, b) + tolerance;

const span = (values: number[]): [number, number] => [Math.min(...values), Math.max(...values)];
const largest = (faces: Point3[][]): Point3[] => faces.reduce((a, b) => size(areaVector(b)) > size(areaVector(a)) ? b : a);

/** The boards in pieces, a list for each, and the studs. Boards that fit stay whole */
export function divide({ free, boards, sides, normal, width, sheet, gap, tolerance }: SeamsOptions): { pieces: FlatSolid[][], studs: SeamStud[] }
{
    const [L, W] = [Math.max(...sheet), Math.min(...sheet)];
    const fits = ({ faces }: FlatSolid): boolean => rectangles(largest(faces), normal).some(fitsIn(sheet, tolerance));
    const large = boards.filter(board => !fits(board));
    if (!large.length) { return { pieces: boards.map(board => [board]), studs: [] }; }

    const origin = free[0][0]![0]!, points = large.flatMap(board => board.faces.flat());
    const least = Math.max(...large.map(({ faces }) => size(areaVector(largest(faces))))) / (L * W);
    const ways = sides.flatMap(side => [side, cross(normal, side)])
        .filter((way, i, all) => all.findIndex(other => Math.abs(dot(way, other)) > Math.cos(Math.PI / 360)) === i);
    // square to a way, and the same one every time
    const squares = new Map<Point3, Point3>();
    const acrossOf = (way: Point3): Point3 => squares.get(way) ?? squares.set(way, cross(normal, way)).get(way)!;

    interface Plan { pieces: FlatSolid[][], studs: SeamStud[], score: number[] }
    const better = (a: number[], b: number[]): boolean =>
    {
        const i = a.findIndex((x, k) => Math.abs(x - b[k]!) > 1e-3 * width);
        return i >= 0 && a[i]! < b[i]!;
    };

    // how often to divide, one way and the other: rows of sheets always do
    const extent = (way: Point3): [number, number] => span(points.map(p => dot(minus(p, origin), way)));
    const counts = ways.flatMap((along): Array<{ along: Point3, n: number, m: number }> =>
    {
        const [x, y] = [cross(normal, along), along].map(way => { const [low, high] = extent(way); return high - low; }) as [number, number];
        const times = (by: number, of: number): number => Math.max(1, Math.ceil(by / of - 1e-9));
        const rows = [[times(x, W), times(y, L)], [times(x, L), times(y, W)]] as const, most = Math.min(...rows.map(([n, m]) => n * m));
        return Array.from({ length: Math.max(...rows.map(([n]) => n)) }, (_, i) => i + 1).flatMap(n =>
            Array.from({ length: Math.floor(most / n) }, (_, i) => i + 1).map(m => ({ along, n, m })))
            .filter(({ n, m }) => n * m > 1 && n * m >= least - 1e-9);
    }).sort((a, b) => a.n * a.m - b.n * b.m);

    // what is free, flat on the panel: along the seams of each way
    const flats = new Map<Point3, Flat>();
    const flatOn = (along: Point3, across: Point3): Flat =>
    {
        const flat = flats.get(along) ?? flatten(free, origin, normal, along, across);
        flats.set(along, flat);
        return flat;
    };
    const plansOf = ({ along, n, m }: typeof counts[number]): Plan[] =>
    {
        // seams one way, and the other way between the studs of the first
        const across = acrossOf(along), back = acrossOf(across);
        const evenly = (out: Point3, count: number): number[] =>
        {
            const [low, high] = extent(out);
            return Array.from({ length: count - 1 }, (_, i) => low + (high - low) * (i + 1) / count);
        };
        const cellsOf = (out: Point3, lines: number[]): HalfSpace[][] => [null, ...lines].map((line, i) => [
            ...(line === null ? [] : [{ normal: plus([0, 0, 0], out, -1), at: -(dot(origin, out) + line + gap / 2) }]),
            ...(i < lines.length ? [{ normal: out, at: dot(origin, out) + lines[i]! - gap / 2 }] : []),
        ]);
        const cut = (first: number[], second: number[]): FlatSolid[][] | null =>
        {
            const cells = cellsOf(across, first).flatMap(a => cellsOf(back, second).map(b => [...a, ...b]));
            const pieces = large.map(board => cells.reduce((all: FlatSolid[] | null, cell) =>
            {
                const some = all && slice(board, cell, tolerance);
                return some && some.every(fits) ? [...all, ...some] : null;
            }, []));
            return pieces.includes(null) ? null : pieces as FlatSolid[][];
        };
        // a seam with its stud a little to the side, when that stands better
        const moved = (flat: Flat, line: Line, between: number[]): Line => !line.open && !line.loose ? line
            : [0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2, 3, -3].map(nudge => lineAt(flat, { at: line.at + nudge * width, width, between, nudge: Math.abs(nudge) * width }))
                .reduce((a, b) => better([b.open, b.loose, b.nudge], [a.open, a.loose, a.nudge]) ? b : a, line);
        const plan = (pieces: FlatSolid[][], lines: Line[]): Plan =>
        {
            const sum = (of: (line: Line) => number): number => lines.reduce((total, line) => total + of(line), 0), all = pieces.flat();
            return {
                pieces, studs: lines.flatMap(line => line.studs),
                score: [sum(line => line.open), all.length, sum(line => line.loose), sum(line => line.nudge), sum(line => line.length), Math.max(...all.map(({ faces }) => volumeOf(faces))) / (L * W)],
            };
        };

        const xs = evenly(across, n), ys = evenly(back, m), pieces = cut(xs, ys);
        if (!pieces) { return []; }
        const one = flatOn(along, across), two = flatOn(across, back);
        const first = xs.map(at => lineAt(one, { at, width, between: [], nudge: 0 })), second = ys.map(at => lineAt(two, { at, width, between: xs, nudge: 0 }));
        const even = plan(pieces, [...first, ...second]);
        if (![...first, ...second].some(line => line.open || line.loose)) { return [even]; }
        const firstMoved = first.map(line => moved(one, line, [])), at = firstMoved.map(line => line.at);
        const secondMoved = ys.map(y => moved(two, lineAt(two, { at: y, width, between: at, nudge: 0 }), at));
        const other = cut(at, secondMoved.map(line => line.at));
        return [even, ...(other ? [plan(other, [...firstMoved, ...secondMoved])] : [])];
    };
    const best = counts.reduce((best: Plan | null, count) =>
    {
        if (best && best.score[0]! < tolerance && count.n * count.m > best.score[1]! / large.length) { return best; }
        return plansOf(count).reduce((a: Plan | null, b) => !a || better(b.score, a.score) ? b : a, best);
    }, null);
    if (!best) { return { pieces: boards.map(board => [board]), studs: [] }; }
    return { pieces: boards.map(board => large.includes(board) ? best.pieces[large.indexOf(board)]! : [board]), studs: best.studs };
}

//// THE STUDS OF ONE SEAM ////

interface Line
{
    at: number;
    nudge: number;
    studs: SeamStud[];
    length: number;
    /** How much of the seam has no stud behind it */
    open: number;
    /** Ends that are not flat against one beam */
    loose: number;
}

type Range = [from: number, to: number];

/** What a straight line has within a ring, by even and odd crossings */
function inRing(ring: Ring2, x: number): Range[]
{
    const at = ring.flatMap(([ax, ay], i) =>
    {
        const [bx, by] = ring[(i + 1) % ring.length]!;
        return (ax > x) !== (bx > x) ? [ay + (by - ay) * (x - ax) / (bx - ax)] : [];
    }).sort((a, b) => a - b);
    return at.flatMap((y, i): Range[] => i % 2 === 0 && i + 1 < at.length ? [[y, at[i + 1]!]] : []);
}

/** What it has within the first ring and outside the others, which are around holes. The beams around a
 *  hole close to the edge reach over those of the edge: that is not free */
const within = ([outer, ...holes]: Ring2[], x: number): Range[] =>
    holes.reduce((left, hole) => without(left, inRing(hole, x)), inRing(outer!, x));

const without = (a: Range[], b: Range[]): Range[] => b.reduce((left, [r, s]) =>
    left.flatMap(([p, q]): Range[] => [[p, Math.min(q, r)], [Math.max(p, s), q]]).filter(([from, to]) => to > from), a);

const both = (a: Range[], b: Range[]): Range[] => a.flatMap(([p, q]) => b.map(([r, s]): Range => [Math.max(p, r), Math.min(q, s)]).filter(([from, to]) => to > from));

/** Rings flat on a panel, along a way and across it, for its outside and its inside */
interface Flat { rings: [Ring2[], Ring2[]]; point: (x: number, y: number, k: number) => Point3; along: Point3 }
type Ring2 = Array<[number, number]>;

function flatten(free: [Point3[][], Point3[][]], origin: Point3, normal: Point3, along: Point3, across: Point3): Flat
{
    const deep = free.map(rings => dot(minus(rings[0]![0]!, origin), normal));
    const rings = free.map(rings => rings.map(ring => ring.map((p): [number, number] => [dot(minus(p, origin), across), dot(minus(p, origin), along)])));
    return { rings: rings as Flat['rings'], along, point: (x, y, k) => plus(plus(plus(origin, across, x), along, y), normal, deep[k]!) };
}

function lineAt({ rings: flat, point, along }: Flat, { at, width, between, nudge }: { at: number, width: number, between: number[], nudge: number }): Line
{
    const sides = [at - width / 2, at + width / 2] as const;
    // the studs that are there already: they stand square to this one, which runs along `along`
    const taken = between.map((y): Range => [y - width / 2, y + width / 2]).sort((a, b) => a[0] - b[0]);
    const room: Range[] = [-Infinity, ...taken.map(([, to]) => to)].map((from, i): Range => [from, taken[i]?.[0] ?? Infinity]);

    const four = flat.flatMap(rings => sides.map(x => within(rings, x)));
    // corners of the panel behind the stud. One right on its side is not: or which side a seam through a
    // corner moves to would depend on the last decimal
    const hair = 1e-6 * width;
    const corners = flat.flatMap(rings => rings.flat()).filter(([x]) => x > sides[0] + hair && x < sides[1] - hair).map(([, y]) => y);
    const common = both(four.reduce(both), room);
    const middle = both(within(flat[0]!, at), room).reduce((sum, [from, to]) => sum + to - from, 0);

    const made = common.map(([from, to]) =>
    {
        // where the four edges of the stud end. Corners of the panel close to that are in the way
        const ends = ([0, 1] as const).map(end =>
        {
            const own = [from, to][end]!, sign = end ? -1 : 1;
            const spots = four.map(ranges => both([ranges.find(([a, b]) => a < to && b > from)!], [room.find(([a, b]) => a < to && b > from)!])[0]![end]);
            const near = corners.filter(y => Math.abs(y - own) < Math.abs(y - [to, from][end]!) && (y - own) * sign > -3 * width);
            const flush = !near.length && Math.abs((spots[0]! - spots[1]!) - (spots[2]! - spots[3]!)) < 1e-6 * width;
            const square = Math.max(...near.map(y => y * sign), own * sign) * sign;
            return { flush, at: flush ? spots : spots.map(() => square) };
        });
        return { ends, length: Math.min(...ends[1]!.at) - Math.max(...ends[0]!.at) };
    }).filter(({ length }) => length > width);

    const studs = made.map(({ ends: [a, b] }): SeamStud =>
    {
        const quad = (k: number): Quad => [point(sides[0], a!.at[2 * k]!, k), point(sides[0], b!.at[2 * k]!, k), point(sides[1], b!.at[2 * k + 1]!, k), point(sides[1], a!.at[2 * k + 1]!, k)];
        return { outside: quad(0), inside: quad(1), along };
    });
    const mean = (values: number[]): number => values.reduce((sum, y) => sum + y, 0) / values.length;
    const length = made.reduce((sum, { ends: [a, b] }) => sum + mean(b!.at) - mean(a!.at), 0);
    const open = Math.max(0, middle - length);
    return { at, nudge, studs, length, open: open < 2 * width ? 0 : open, loose: made.flatMap(({ ends }) => ends).filter(({ flush }) => !flush).length };
}
