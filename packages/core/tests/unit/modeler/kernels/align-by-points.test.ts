/**
 *  alignByPoints() (modeler/placing.ts) on both kernels, for shapes and collections: the first
 *  point lands, the second is on the line, the third in the plane, whichever way it is turned.
 */

import { describe, it, expect, beforeAll } from 'vitest'

import { Modeler } from '../../../../src/modeler/Modeler'

type Vec = [number, number, number]

const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const size = (a: Vec) => Math.hypot(...a)
const unit = (a: Vec): Vec => a.map(v => v / size(a)) as Vec
const vec = (p: any): Vec => [p.x, p.y, p.z]
const corners = (shape: any): Array<Vec> => shape.vertices().toArray().map(vec)
const misses = (shape: any, points: Array<Vec>) => Math.max(...points.map(p => Math.min(...corners(shape).map(c => size(c.map((v, i) => v - p[i]!) as Vec)))))

// the 24 ways round along the axes, where Euler angles break, and a few in between
const AXES: Array<Vec> = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0], [0, -1, 0], [0, 0, -1]]
const FRAMES = [
    ...AXES.flatMap(x => AXES.filter(y => size(cross(x, y)) > 0.5).map(y => [x, y, cross(x, y)])),
    ...([[1, 2, 3], [-3, 1, 0.5], [0.2, -4, 1], [0, 1, 1]] as Array<Vec>).map(a =>
    {
        const x = unit(a), z = unit(cross(x, [0.3, -0.2, 0.9]))
        return [x, cross(z, x), z]
    }),
]
const to = ([x, y, z]: Array<Vec>) => (q: Vec): Vec => [0, 1, 2].map(i => x![i]! * q[0] + y![i]! * q[1] + z![i]! * q[2] + [5, -6, 7][i]!) as Vec

const STARTS: Record<string, Array<Vec>> = {
    'along x, then y': [[0, 0, 0], [100, 0, 0], [0, 70, 0]],
    'along y, then back': [[100, 0, 0], [100, 70, 0], [0, 0, 0]],
    'skew': [[100, 70, 30], [0, 0, 0], [100, 0, 0]],
}
const CORNERS: Array<Vec> = [[0, 0, 0], [100, 0, 0], [0, 70, 0], [0, 0, 30], [100, 70, 30]]

describe.each(['mesh', 'brep'] as const)('alignByPoints on %s', kernel =>
{
    let m: any
    beforeAll(async () => { m = new Modeler(kernel); await m.load() }, 60_000)

    const block = () => m.box(100, 70, 30).move(50, 35, 15)
    // the same block in two halves
    const halves = () => m.collection(m.box(50, 70, 30).move(25, 35, 15), m.box(50, 70, 30).move(75, 35, 15))
    // a brep collection of its own class, as selections and copies give
    const faces = () => block().faces()

    describe.each(Object.entries({ 'a solid': block, 'a collection': halves, 'a collection of faces': faces }))('%s', (_what, make) =>
    {
        it.each(Object.entries(STARTS))('by three points %s, every way round', { timeout: 30_000 }, (_name, from) =>
        {
            FRAMES.forEach(frame => expect(misses(make().alignByPoints(from, from.map(to(frame))), CORNERS.map(to(frame)))).toBeLessThan(1e-3))
        })

        it('by two points: the first lands, the second is on the line, and up stays up', { timeout: 30_000 }, () =>
        {
            FRAMES.forEach(frame =>
            {
                const from = STARTS['along x, then y']!.slice(0, 2)
                const made = make().alignByPoints(from, from.map(to(frame)))
                expect(misses(made, from.map(to(frame)))).toBeLessThan(1e-3)
                // level again: the block stands on its underside, not on a side or its head
                if (Math.abs(frame[0]![2]) < 1e-9) { expect(made.bbox().max().z - made.bbox().min().z).toBeCloseTo(30, 3) }
            })
        })

        it('by one point only moves; the copy leaves the original', () =>
        {
            const own = make()
            const copy = own.alignedByPoints([[100, 0, 0]], [[0, 0, 50]])
            expect(misses(copy, [[0, 0, 50], [-100, 70, 80]])).toBeLessThan(1e-3)
            expect(misses(own, CORNERS)).toBeLessThan(1e-3)
        })

        it('with scale both points land', () =>
        {
            expect(misses(make().alignByPoints([[0, 0, 0], [100, 0, 0], [0, 70, 0]], [[10, 0, 0], [10, 200, 0], [-20, 0, 0]], true),
                [[10, 0, 0], [10, 200, 0], [-130, 0, 0], [10, 0, 60]])).toBeLessThan(1e-3)
        })
    })

    it('a face and a curve too', () =>
    {
        const from = STARTS['along x, then y']!
        FRAMES.forEach(frame =>
        {
            const flat = from.map(to(frame))
            expect(misses(block().select('F||bottom').copy().alignByPoints(from, flat), flat)).toBeLessThan(1e-3)
            expect(misses(m.polyline(from[1], from[0], from[2]).alignByPoints(from, flat), flat)).toBeLessThan(1e-3)
        })
    })

    it('takes places on the part by name', () =>
    {
        const made = halves().alignByPoints(['leftfrontbottom', 'rightfrontbottom'], [[0, 0, 0], [0, 1, 0]])
        expect(misses(made, [[0, 0, 0], [0, 100, 0]])).toBeLessThan(1e-3)
    })

    it('says what it cannot do', () =>
    {
        expect(() => block().alignByPoints([[0, 0, 0], [1, 0, 0]], [[0, 0, 0]])).toThrow(/as many to put them on/)
        expect(() => block().alignByPoints([[0, 0, 0], [0, 0, 0]], [[0, 0, 0], [1, 0, 0]])).toThrow(/of the part are the same/)
        expect(() => block().alignByPoints([[0, 0, 0], [1, 0, 0], [0, 1, 0]], [[0, 0, 0], [1, 0, 0], [2, 0, 0]])).toThrow(/to put it on are on one line/)
        expect(() => block().alignByPoints(['nowhere'], [[0, 0, 0]])).toThrow(/'nowhere' is no place on a shape/)
    })
})
