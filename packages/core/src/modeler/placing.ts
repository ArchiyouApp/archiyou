/**
 *  placing.ts — move and turn a part as one, on both kernels: a shape or a collection.
 *
 *  What place() (anchors.ts) and alignByPoints() have in common: the rotation is worked out here
 *  from two directions on the part and two in the model, and put on every shape of the part about
 *  one point. On the mesh kernel this takes the place of meshup's own alignByPoints(), so both
 *  kernels know the same: places by name ('topleft'), one point, and the same errors.
 */

import * as meshup from '@archiyou/meshup'

/** A point or a direction */
export type Vec = [number, number, number]

//// VECTORS ////

export const EPS = 1e-9
export const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const times = (a: Vec, f: number): Vec => [a[0] * f, a[1] * f, a[2] * f]
export const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const size = (a: Vec): number => Math.hypot(...a)
export const unit = (a: Vec): Vec | null => (size(a) > EPS ? times(a, 1 / size(a)) : null)
/** The part of a direction square to `axis`, or null when it runs along it */
export const square = (a: Vec, axis: Vec): Vec | null =>
{
    const rest = sub(a, times(axis, dot(a, axis)))
    return size(rest) > 1e-6 ? unit(rest) : null
}
export const clean = (a: Vec): Vec => a.map(v => Math.round(v * 1e9) / 1e9 + 0) as Vec

/** A point in any of the forms a script writes it, or null when it is none */
export function pointOf(p: any): Vec | null
{
    const given = Array.isArray(p) ? p : (p && typeof p.x === 'number' ? [p.x, p.y, p.z] : null)
    if (!given || !given.length || given.length > 3) { return null }
    const at = [given[0], given[1] ?? 0, given[2] ?? 0]
    return at.every(v => typeof v === 'number' && Number.isFinite(v)) ? at as Vec : null
}

//// SHAPES ////

export const isCollection = (o: any): boolean => o?.type === 'ShapeCollection' || o?.isShapeCollection?.() === true
export const isShape = (o: any): boolean => !!o && typeof o === 'object' && !isCollection(o) && typeof o.isShapeClass === 'function'
export const shapesOf = (o: any): Array<any> => (isCollection(o) ? o.toArray().flatMap(shapesOf) : [o])

/** The words align() knows for a place on the bounding box, and what they make together ('topleft') */
export const ALIGN_WORDS = /^(left|right|front|back|top|bottom|center|start|end)+$/i

/** A place on a shape's bounding box, as align() reads it ('topleft', [0.5, 0.5, 0], 'start' of a curve) */
export function alignPoint(target: any, spec: any, says = 'anchor()'): Vec
{
    // align() takes a word it does not know for the center: here that would hide a typing mistake
    if (typeof spec === 'string' && !ALIGN_WORDS.test(spec)) { throw new Error(`${says}: '${spec}' is no place on a shape. Give one like 'top', 'bottomleft' or 'center', or a point like [0, 0, 0]`) }
    const brepCollection = isCollection(target) && Array.isArray(target.shapes)
    const found = typeof target?._alignPosition === 'function' ? target._alignPosition(spec)
        : brepCollection ? target.bbox().getPositionAtPerc(target.bbox().shape()._alignPerc(spec))
        : (meshup.Shape as any).alignPointOf(target, spec)
    const at = pointOf(found)
    if (!at) { throw new Error(`${says}: '${spec}' is no place on this ${target?.type ?? 'shape'}`) }
    return at
}

//// TURNING ////

export type Rotation = [Vec, Vec, Vec] // its rows

/** The rotation that takes direction a to b, and as near as it can a2 to b2 */
export function rotationOf(a: Vec, b: Vec, a2: Vec, b2: Vec): Rotation
{
    const from = [a, a2, cross(a, a2)], to = [b, b2, cross(b, b2)]
    return [0, 1, 2].map(r => [0, 1, 2].map(c => [0, 1, 2].reduce((sum, i) => sum + to[i]![r]! * from[i]![c]!, 0))) as Rotation
}

/** The shortest turn from a to b: what stands stays standing when they are opposite */
export function shortestTurn(a: Vec, b: Vec): Rotation
{
    const around = unit(cross(a, b)) ?? square([1, 0, 0], a) ?? square([0, 1, 0], a)!
    return rotationOf(a, b, around, around)
}

/** Turn and move a part as one: `turn` about `from`, which then goes to `to` */
export function putAt(part: any, turn: Rotation | null, from: Vec, to: Vec): void
{
    // As turns about x, then y, then z: exact on both kernels, where the mesh kernel's own turn
    // about a free vector is not at a quarter around y (its way through Euler angles breaks there)
    const [r0, r1, r2] = turn ?? [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Rotation
    const flat = Math.hypot(r0[0], r1[0])
    const angles = flat > 1e-9
        ? [Math.atan2(r2[1], r2[2]), Math.atan2(-r2[0], flat), Math.atan2(r1[0], r0[0])]
        : [Math.atan2(-r1[2], r1[1]), Math.atan2(-r2[0], flat), 0]
    const degrees = angles.map(a => Math.round(a * 180 / Math.PI * 1e9) / 1e9)
    const axes: Array<Vec> = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
    const names = ['x', 'y', 'z']
    shapesOf(part).forEach(shape => degrees.forEach((angle, i) =>
    {
        if (angle) { shape.rotateAround(angle, shape.mode === 'mesh' ? names[i] : axes[i], [...from]) }
    }))
    part.translate(sub(to, from))
}

//// BY POINTS ////

const turned = (r: Rotation, v: Vec): Vec => r.map(row => dot(row, v)) as Vec

/** The turn from direction a to b that keeps what is up (world Z) as upright as it can be */
function uprightTurn(a: Vec, b: Vec): Rotation
{
    const shortest = shortestTurn(a, b)
    const up: Vec = [0, 0, 1]
    const leans = square(turned(shortest, up), b), upright = square(up, b)
    if (!leans || !upright) { return shortest }
    // the direction on the part that has to end up upright: turned back, as the inverse is the transpose
    const own = [0, 1, 2].map(c => [0, 1, 2].reduce((sum, r) => sum + shortest[r]![c]! * leans[r]!, 0)) as Vec
    return rotationOf(a, b, own, upright)
}

/** Move and turn a part so its points go to those given: see AlignByPoints.alignByPoints() */
export function alignPartByPoints(part: any, source: any, target: any, withScale = false): void
{
    const says = 'alignByPoints()'
    if (!Array.isArray(source) || !Array.isArray(target) || source.length !== target.length || source.length < 1 || source.length > 3)
    {
        throw new Error(`${says}: give one, two or three points of the part, and as many to put them on: alignByPoints([[0, 0, 0], [100, 0, 0]], [[50, 0, 0], [50, 100, 0]])`)
    }
    const read = (p: any): Vec =>
    {
        const at = pointOf(p)
        if (!at) { throw new Error(`${says}: ${JSON.stringify(p)} is no point. Give one like [0, 0, 0], or of the part a place on it like 'topleft'`) }
        return at
    }
    const [p1, p2, p3] = source.map((p: any) => (typeof p === 'string' ? alignPoint(part, p, says) : read(p))) as Array<Vec>
    const [q1, q2, q3] = target.map(read) as Array<Vec>
    if (!p2) { return putAt(part, null, p1!, q1!) }

    const from = unit(sub(p2, p1!)), to = unit(sub(q2!, q1!))
    if (!from || !to) { throw new Error(`${says}: the first two points ${from ? 'to put it on' : 'of the part'} are the same: they give no direction`) }
    const own = p3 ? square(sub(p3, p1!), from) : null, there = q3 ? square(sub(q3, q1!), to) : null
    if (p3 && (!own || !there)) { throw new Error(`${says}: the three points ${own ? 'to put it on' : 'of the part'} are on one line, and leave the turn around it open. Take two, or one beside the line`) }

    putAt(part, own && there ? rotationOf(from, to, own, there) : uprightTurn(from, to), p1!, q1!)
    const factor = size(sub(q2!, q1!)) / size(sub(p2, p1!))
    if (withScale && Math.abs(factor - 1) > EPS) { shapesOf(part).forEach(shape => shape.scale(factor, [...q1!])) }
}

//// THE MESH KERNEL ////

;[meshup.Solid, meshup.Curve, meshup.Polygon, meshup.ShapeCollection].forEach((Class: any) =>
{
    Class.prototype.alignByPoints = function (this: any, sourcePoints: any, targetPoints: any, withScale = false): any
    {
        alignPartByPoints(this, sourcePoints, targetPoints, withScale)
        return this
    }
    Class.prototype.alignedByPoints = function (this: any, sourcePoints: any, targetPoints: any, withScale = false): any
    {
        return this.copy().alignByPoints(sourcePoints, targetPoints, withScale)
    }
})

/** A point as a script writes it: [10, 0, 0], a vertex, a vector */
type PointGiven = Array<number> | { x: number, y: number, z?: number }

declare module '@archiyou/meshup' {
    interface Solid {
        /** A copy of it, moved and turned as alignByPoints() does */
        alignedByPoints(sourcePoints: Array<PointGiven | string>, targetPoints: Array<PointGiven>, withScale?: boolean): this
    }
    interface Curve {
        /** A copy of it, moved and turned as alignByPoints() does */
        alignedByPoints(sourcePoints: Array<PointGiven | string>, targetPoints: Array<PointGiven>, withScale?: boolean): this
    }
    interface Polygon {
        /** A copy of it, moved and turned as alignByPoints() does */
        alignedByPoints(sourcePoints: Array<PointGiven | string>, targetPoints: Array<PointGiven>, withScale?: boolean): this
    }
    interface ShapeCollection {
        /** A copy of it, moved and turned as alignByPoints() does */
        alignedByPoints(sourcePoints: Array<PointGiven | string>, targetPoints: Array<PointGiven>, withScale?: boolean): this
    }
}
