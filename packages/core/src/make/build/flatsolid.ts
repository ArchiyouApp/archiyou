/**
 * @file flatsolid.ts
 * @description Solids as lists of flat faces, each a ring of points seen from outside: cut, measured and
 *  compared without a kernel. For parts made in numbers by the hundreds, as in make.panelize().
 */

import type { Point3 } from '../../modeler/topology/Topology';

//// VECTORS ////

export const dot = (a: Point3, b: Point3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Point3, b: Point3): Point3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const plus = (p: Point3, a: Point3, f = 1): Point3 => [p[0] + a[0] * f, p[1] + a[1] * f, p[2] + a[2] * f];
export const minus = (a: Point3, b: Point3): Point3 => plus(a, b, -1);
export const size = (a: Point3): number => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: Point3): Point3 => { const l = size(a); return [a[0] / l, a[1] / l, a[2] / l]; };
export const centerOf = (points: Point3[]): Point3 => points.reduce((sum: Point3, p) => plus(sum, p, 1 / points.length), [0, 0, 0]);
export const degrees = (radians: number): number => radians * 180 / Math.PI;

//// SOLIDS WITH FLAT FACES ////

/** Keeps points x with normal · x <= at */
export interface HalfSpace { normal: Point3; at: number }

export const planesOf = (faces: Point3[][]): HalfSpace[] => faces.map(face =>
{
    const normal = unit(areaVector(face));
    return { normal, at: dot(normal, face[0]!) };
});

export const areaVector = (face: Point3[]): Point3 => face.slice(2).reduce(
    (sum: Point3, p, i) => plus(sum, cross(minus(face[i + 1]!, face[0]!), minus(p, face[0]!)), 0.5), [0, 0, 0]);

/** Volume inside flat faces that are all seen from outside */
export function volumeOf(faces: Point3[][]): number
{
    const from = faces[0]?.[0];
    return from ? faces.reduce((sum, face) => sum + dot(minus(face[0]!, from), areaVector(face)) / 3, 0) : 0;
}

/** What is left of a convex solid on one side of a plane */
export function clip(faces: Point3[][], { normal, at }: HalfSpace, tolerance: number): Point3[][]
{
    const cut: Point3[] = [];
    const over = faces.map(face => face.map(p => { const d = dot(normal, p) - at; return Math.abs(d) < tolerance ? 0 : d; }));
    if (!over.some(ds => ds.some(d => d > 0))) { return faces; }
    const left = faces.map((face, f) => face.flatMap((p, i) =>
    {
        const j = (i + 1) % face.length, d = over[f]![i]!, e = over[f]![j]!;
        const crossing = d * e < 0 ? [plus(p, minus(face[j]!, p), d / (d - e))] : [];
        if (d === 0) { cut.push(p); }
        cut.push(...crossing);
        return [...(d <= 0 ? [p] : []), ...crossing];
    })).filter(face => face.length > 2 && size(areaVector(face)) > tolerance * tolerance);
    if (!left.length) { return []; }

    // the new face: the points on the plane, in order around its normal
    const around = cut.filter((p, i) => cut.findIndex(q => size(minus(p, q)) < tolerance) === i);
    if (around.length < 3) { return left; }
    const middle = centerOf(around);
    const x = unit(minus(around.reduce((a, b) => size(minus(b, middle)) > size(minus(a, middle)) ? b : a), middle)), y = cross(normal, x);
    const turn = (p: Point3): number => Math.atan2(dot(minus(p, middle), y), dot(minus(p, middle), x));
    return [...left, [...around].sort((a, b) => turn(a) - turn(b))];
}

/** The volume two convex solids share */
export const shared = (a: Point3[][], b: Point3[][], tolerance: number): number =>
    Math.max(0, volumeOf(planesOf(b).reduce((rest, plane) => rest.length ? clip(rest, plane, tolerance) : rest, a)));

/** The faces between a ring and the same ring further on, the first one seen from outside. Points of a
 *  ring can coincide, in the one and not in the other */
export const between = (outside: Point3[], inside: Point3[], tolerance: number): Point3[][] =>
    [outside, [...inside].reverse(), ...outside.map((p, i) =>
    {
        const j = (i + 1) % outside.length;
        return [outside[j]!, p, inside[i]!, inside[j]!];
    })].map(face => face.filter((p, i) => size(minus(p, face[(i + 1) % face.length]!)) > tolerance)).filter(face => face.length > 2);

/** A solid with inward corners and holes: the holes are solids too */
export interface FlatSolid { faces: Point3[][]; holes: Point3[][][] }

/** What is left of any solid on one side of a plane, as loose pieces. Within a hair of a corner the plane
 *  gives way, so that it never runs through one */
export function slice({ faces, holes }: FlatSolid, planes: HalfSpace[], tolerance: number): FlatSolid[]
{
    // the rings in one plane together, those of holes the other way round
    const flats = faces.map(face => ({ rings: [face], normal: unit(areaVector(face)) }));
    holes.flat().map(ring => [...ring].reverse()).forEach(ring =>
    {
        const normal = unit(areaVector(ring));
        const around = flats.find(flat => dot(flat.normal, normal) < -1 + 1e-9 && Math.abs(dot(normal, minus(ring[0]!, flat.rings[0]![0]!))) < tolerance);
        if (around) { around.rings.push(ring); } else { flats.push({ rings: [ring], normal }); }
    });
    return loose(planes.reduce((left, plane) => cutAway(left, plane, tolerance), flats).flatMap(flat => flat.rings), tolerance);
}

interface Flat { rings: Point3[][]; normal: Point3 }

function cutAway(flats: Flat[], { normal, at }: HalfSpace, tolerance: number): Flat[]
{
    const hair = 20 * tolerance, heights = flats.flatMap(flat => flat.rings.flat()).map(p => dot(normal, p));
    const clear = (at: number): number => heights.some(h => Math.abs(h - at) < hair) ? clear(at - 2 * hair) : at;
    const level = clear(at), over = (p: Point3): number => dot(normal, p) - level;
    // from the kept side, so that two faces find the very same point
    const crossing = (p: Point3, q: Point3): Point3 => { const [a, b] = over(p) < 0 ? [p, q] : [q, p]; return plus(a, minus(b, a), over(a) / (over(a) - over(b))); };
    const seams: Array<[from: Point3, to: Point3]> = [];

    const left = flats.flatMap((flat): Flat[] =>
    {
        const whole = flat.rings.filter(ring => ring.every(p => over(p) < 0));
        // the rest as chains, from where a ring comes in to where it goes out again
        const chains = flat.rings.filter(ring => ring.some(p => over(p) < 0) && ring.some(p => over(p) > 0)).flatMap(ring =>
        {
            const first = ring.findIndex(p => over(p) > 0), turned = [...ring.slice(first), ...ring.slice(0, first)];
            return turned.reduce((all: Point3[][], p, i) =>
            {
                const q = turned[(i + 1) % turned.length]!;
                const comes = over(p) > 0 && over(q) < 0, goes = over(p) < 0 && over(q) > 0;
                if (over(p) < 0) { all.at(-1)!.push(p); }
                if (comes) { all.push([crossing(p, q)]); }
                if (goes) { all.at(-1)!.push(crossing(p, q)); }
                return all;
            }, []);
        });
        if (!chains.length) { return whole.length ? [{ ...flat, rings: whole }] : []; }

        // along the cut one goes out where the next comes in
        const way = cross(flat.normal, normal);
        const byPlace = (place: (chain: Point3[]) => Point3): Point3[][] => [...chains].sort((a, b) => dot(place(a), way) - dot(place(b), way));
        const out = byPlace(chain => chain.at(-1)!), into = byPlace(chain => chain[0]!);
        const next = new Map(out.map((chain, i) => [chain, into[i]!]));
        next.forEach((to, from) => seams.push([to[0]!, from.at(-1)!]));
        return [{ ...flat, rings: [...whole, ...loops(chains, chain => next.get(chain)!).map(some => some.flat())] }];
    });

    const near = (p: Point3): Array<[Point3, Point3]> => [...seams].sort((a, b) => size(minus(a[0], p)) - size(minus(b[0], p)));
    const caps = loops(seams, ([, to]) => near(to)[0]!).map(some => some.map(([from]) => from));
    return [...left, ...caps.filter(ring => ring.length > 2).map(ring => ({ rings: [ring], normal }))];
}

/** Things that follow each other, as rounds */
function loops<T>(things: T[], next: (thing: T) => T): T[][]
{
    const done = new Set<T>();
    const follow = (thing: T): T[] => done.has(thing) ? [] : (done.add(thing), [thing, ...follow(next(thing))]);
    return things.map(follow).filter(round => round.length);
}

/** Rings that share points belong together. What is inside out is a hole in one of the others */
function loose(rings: Point3[][], tolerance: number): FlatSolid[]
{
    const same = (a: Point3, b: Point3): boolean => a === b || size(minus(a, b)) < 10 * tolerance;
    const groups = rings.reduce((all: Point3[][][], ring) =>
    {
        const [mine, others] = [true, false].map(own => all.filter(group => group.some(other => other.some(p => ring.some(q => same(p, q)))) === own));
        return [...others!, [...mine!.flat(), ring]];
    }, []);
    const solids = groups.filter(group => volumeOf(group) > 0).map((faces): FlatSolid => ({ faces, holes: [] }));
    groups.filter(group => volumeOf(group) < 0).forEach(group =>
    {
        const hole = group.map(ring => [...ring].reverse()), at = hole[0]![0]!;
        (solids.find(({ faces }) => solids.length === 1 || holds(faces, at)) ?? solids[0])?.holes.push(hole);
    });
    return solids;
}

/** If a point on the largest face of a solid is within it */
function holds(faces: Point3[][], point: Point3): boolean
{
    const large = faces.reduce((a, b) => size(areaVector(b)) > size(areaVector(a)) ? b : a), normal = unit(areaVector(large));
    const x = unit(minus(large[1]!, large[0]!)), y = cross(normal, x);
    const flat = large.map(p => [dot(minus(p, point), x), dot(minus(p, point), y)] as const);
    return flat.filter(([ax, ay], i) => { const [bx, by] = flat[(i + 1) % flat.length]!; return (ay > 0) !== (by > 0) && ax + (bx - ax) * ay / (ay - by) > 0; }).length % 2 === 1;
}
