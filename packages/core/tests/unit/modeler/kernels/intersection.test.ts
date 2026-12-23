/**
 *  intersection() and intersect() on both kernels: one shared shape comes back as that shape,
 *  several as a ShapeCollection (isShapeCollection() tells which), nothing as null for lines.
 *  brep used to give the first piece only, and so did parts of meshup.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'

import { Modeler } from '../../../../src/modeler/Modeler'

describe.each(['mesh', 'brep'] as const)('intersection() on %s', (kernel) =>
{
    let m: any

    beforeAll(async () =>
    {
        m = new Modeler(kernel)
        await m.load()
    }, 180_000)

    beforeEach(() => { m.reset() })

    /** a U in plan: 300 x 100, open to the front, with two legs of 100 */
    const u = () => m.box(300, 100, 100).subtract(m.box(100, 60, 200).moveY(-20).tmp())
    /** a bar through both legs */
    const bar = () => m.box(400, 40, 40).moveY(-30)
    const line = (y: number) => m.line([-300, y, 0], [300, y, 0])
    /** two sides of a triangle, crossed twice by line(0) */
    const roof = () => m.polyline([-50, -50, 0], [0, 50, 0], [50, -50, 0])

    const volumes = (c: any): Array<number> => c.toArray().map((s: any) => Math.round(s.volume())).sort((a: number, b: number) => a - b)

    it('of two solids that meet once is that solid', () =>
    {
        const shared = m.box(100).intersection(m.box(100).move(50))
        expect(shared.isShapeCollection()).toBe(false)
        expect(shared.volume()).toBeCloseTo(500_000, 2)
    })

    it('of two solids that meet twice is a collection with both volumes, in the scene', () =>
    {
        const a = u(), b = bar()
        const before = m.all().length
        const shared = a.intersection(b)
        expect(shared.isShapeCollection()).toBe(true)
        expect(volumes(shared)).toEqual([160_000, 160_000])
        expect(m.all().length).toBe(before + 2)
        expect(a.volume()).toBeCloseTo(300 * 100 * 100 - 100 * 60 * 100, 0) // left as it was
    })

    it('of a line and a solid it crosses twice is both pieces', () =>
    {
        const shared = line(-30).intersection(u())
        expect(shared.isShapeCollection()).toBe(true)
        expect(shared.toArray().map((l: any) => Math.round(l.length()))).toEqual([100, 100])
    })

    it('of lines is the point, the points or null', () =>
    {
        const once = line(0).intersection(m.line([0, -30, 0], [0, 30, 0]))
        expect(once.isShapeCollection()).toBe(false)
        expect(once.type).toBe('Vertex')

        const twice = line(0).intersection(roof())
        expect(twice.isShapeCollection()).toBe(true)
        expect(twice.toArray().map((v: any) => Math.round(v.x)).sort((a: number, b: number) => a - b)).toEqual([-25, 25])

        expect(line(0).intersection(m.line([0, 30, 0], [0, 60, 0]))).toBeNull()
    })

    it('of a collection is every piece', () =>
    {
        const boxes = m.collection(m.box(100), m.box(100).moveX(300))
        const shared = boxes.intersection(m.box(800, 20, 20))
        expect(shared.isShapeCollection()).toBe(true)
        expect(volumes(shared)).toEqual([40_000, 40_000])
    })

    it('of solids that only touch is no volume and no edges', () =>
    {
        const touching = m.box(100).intersection(m.box(100).moveX(100))
        expect(touching?.volume() ?? 0).toBeCloseTo(0, 6)

        // the bar ends against the second box
        const shared = m.collection(m.box(100), m.box(100).moveX(300)).intersection(m.box(500, 20, 20))
        expect(shared.isShapeCollection()).toBe(false)
        expect(shared.volume()).toBeCloseTo(40_000, 2)
    })

    it('intersect() becomes the one piece, or is replaced by the several', () =>
    {
        const a = m.box(100)
        expect(a.intersect(m.box(100).move(50).tmp())).toBe(a)
        expect(a.volume()).toBeCloseTo(500_000, 2)
        m.reset()

        const pieces = u().intersect(bar().tmp())
        expect(pieces.isShapeCollection()).toBe(true)
        expect(volumes(m.all())).toEqual([160_000, 160_000]) // the U itself is gone
    })
})

/** Where faces almost coincide brep's boolean can fail on one order of the two solids only (the
 *  seat and back beam of the garden chair at BEAM_WIDTH 60): that read as "nothing shared". */
describe('intersection() on brep when the kernel fails', () =>
{
    let m: any

    beforeAll(async () =>
    {
        m = new Modeler('brep')
        await m.load()
    }, 180_000)

    afterEach(() => { vi.restoreAllMocks() })

    const fail = () => { throw new Error('the boolean left an open shell') }

    it('tries the other way round', () =>
    {
        const a = m.box(100), b = m.box(100).move(50)
        const common = vi.spyOn(a._k, 'common').mockImplementationOnce(fail)
        expect(a.intersection(b).volume()).toBeCloseTo(500_000, 2)
        expect(common).toHaveBeenCalledTimes(2)
    })

    it('says so when that fails too', () =>
    {
        const a = m.box(100), b = m.box(100).move(50)
        vi.spyOn(a._k, 'common').mockImplementation(fail)
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        expect(a.intersection(b)).toBeNull()
        expect(warn.mock.calls.flat().join(' ')).toMatch(/could not work out.*open shell/)
    })
})
