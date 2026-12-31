/**
 *  Booleans of flat faces on both kernels: a cut inside a face leaves a hole, holes stay in what
 *  follows, and a closed outline counts as the region it bounds. The mesh kernel used to leave the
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

    it('an outline that is not in the plane of the face is left out of it', () =>
    {
        // meshup projects a cutter onto the face, brep cuts only what lies in it
        const tilted = m.rect(50, 50).rotateX(90)
        expect(face().subtract(tilted).area()).toBeCloseTo(FACE, 3)
    })
})
