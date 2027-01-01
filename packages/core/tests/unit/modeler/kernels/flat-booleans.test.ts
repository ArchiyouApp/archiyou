/**
 *  Booleans, offsets and splits of flat faces on both kernels: a cut inside a face leaves a hole, holes
 *  stay in what follows, and a closed outline counts as the region it bounds. The mesh kernel used to leave the
 *  face whole and drop its holes, brep did nothing with an outline.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'

import { Modeler } from '../../../../src/modeler/Modeler'

describe.each(['mesh', 'brep'] as const)('booleans of a face on %s', (kernel) =>
{
    let m: any

    beforeAll(async () =>
    {
        m = new Modeler(kernel)
        await m.load()
    }, 180_000)

    beforeEach(() => { m.reset() })

    const FACE = 400 * 300
    const face = () => m.plane(400, 300)
    const patch = (w: number, h: number, x = 0) => m.plane(w, h).move(x, 0, 0)
    const outline = (w: number, h: number, x = 0) => m.rect(w, h).move(x, 0, 0)
    /** a circle in facets on mesh, and exact on brep */
    const DISC = Math.PI * 50 ** 2

    it.each([
        ['a hole', () => face().subtract(patch(200, 100)), FACE - 20000],
        ['two holes', () => face().subtract(patch(50, 50, -100)).subtract(patch(50, 50, 100)), FACE - 5000],
        ['two holes in a collection', () => face().subtract(m.collection(patch(50, 50, -100), patch(50, 50, 100))), FACE - 5000],
        ['a bite, then a hole', () => face().subtract(patch(200, 100, 200)).subtract(patch(50, 50, -100)), FACE - 12500],
        ['a hole, then a bite', () => face().subtract(patch(50, 50, -100)).subtract(patch(200, 100, 200)), FACE - 12500],
        ['a bite into a hole', () => face().subtract(patch(100, 100)).subtract(patch(200, 50, 100)), FACE - 17500],
        ['holes that overlap', () => face().subtract(patch(100, 100)).subtract(patch(100, 100, 50)), FACE - 15000],
        ['a cutter that misses', () => face().subtract(patch(50, 50, 1000)), FACE],
        ['a hole by an outline', () => face().subtract(outline(200, 100)), FACE - 20000],
        ['the part in an outline', () => face().intersection(outline(200, 200)), 40000],
        ['a hole in the shared part', () => face().subtract(patch(100, 100)).intersection(patch(200, 200)), 30000],
        ['an outline added', () => face().union(outline(100, 100, 200)), FACE + 5000],
        ['a union beside a hole', () => face().subtract(patch(100, 100)).union(patch(100, 100, 200)), FACE - 5000],
    ] as Array<[string, () => any, number]>)('%s', (_, make, area) =>
    {
        expect(make().area()).toBeCloseTo(area, 3)
    })

    it('a round hole and a round part', () =>
    {
        expect(Math.abs(face().subtract(m.circle(50)).area() - (FACE - DISC))).toBeLessThan(DISC * 0.003)
        expect(Math.abs(face().intersection(m.circle(50)).area() - DISC)).toBeLessThan(DISC * 0.003)
    })

    it('a hole goes along in a copy and through an extrusion', () =>
    {
        const holed = face().subtract(patch(200, 100))
        expect(holed.copy().area()).toBeCloseTo(FACE - 20000, 3)
        expect(holed.extrude(10).volume()).toBeCloseTo((FACE - 20000) * 10, 2)
    })

    describe('a face with a hole', () =>
    {
        const holed = () => face().subtract(patch(200, 100))
        const upright = (x: number) => m.line([x, -500, 0], [x, 500, 0])
        const areas = (pieces: any): Array<number> => pieces.toArray().map((p: any) => Math.round(p.area() * 1e4) / 1e4).sort((a: number, b: number) => b - a)

        it.each([
            ['grows, and its hole shrinks', 10, 420 * 320 - 180 * 80, 1],
            ['shrinks, and its hole grows', -10, 380 * 280 - 220 * 120, 1],
            ['grows until the hole closes', 50, 500 * 400, 0],
            ['grows past that', 70, 540 * 440, 0],
        ] as Array<[string, number, number, number]>)('%s', (_, distance, area, holes) =>
        {
            const offset = holed().offset(distance)
            expect(offset.area()).toBeCloseTo(area, 3)
            expect(offset.holeCount()).toBe(holes)
        })

        it('shrinks until its hole runs into the edge', () =>
        {
            const open = face().subtract(patch(100, 100, 130)).offset(-15)
            expect(open.area()).toBeCloseTo(370 * 270 - 130 * 120, 3)
            expect(open.holeCount()).toBe(0)
        })

        it('stays as it was when nothing would be left', () =>
        {
            const [same, plain] = [holed(), face()]
            same.offset(-120)
            plain.offset(-160)
            expect([same.area(), plain.area()].map(Math.round)).toEqual([FACE - 20000, FACE])
        })

        it('is split beside its hole and through it', () =>
        {
            expect(areas(holed().split(upright(150)))).toEqual([85000, 15000])
            expect(areas(holed().split(upright(-50)))).toEqual([60000, 40000])
            expect(areas(face().subtract(patch(50, 50, -100)).subtract(patch(50, 50, 100)).split(m.line([-500, 0, 0], [500, 0, 0])))).toEqual([57500, 57500])
        })

        it('is cut off beside its hole and through it, also standing up', () =>
        {
            expect(holed().cutoff('x', 150).area()).toBeCloseTo(85000, 3)
            expect(holed().cutoff('x', -50).area()).toBeCloseTo(60000, 3)
            expect(holed().cutoffBy(upright(-50)).area()).toBeCloseTo(60000, 3)
            expect(holed().rotateX(90).cutoffBy(m.line([-50, 0, -500], [-50, 0, 500])).area()).toBeCloseTo(60000, 3)
        })
    })

    it('an outline that is not in the plane of the face is left out of it', () =>
    {
        // meshup projects a cutter onto the face, brep cuts only what lies in it
        const tilted = m.rect(50, 50).rotateX(90)
        expect(face().subtract(tilted).area()).toBeCloseTo(FACE, 3)
    })
})
