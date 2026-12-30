/**
 *  regularPolygon(), star() and arcAround() on both kernels, connect() of curves that already
 *  meet, and fillet() on a closed outline.
 *
 *  They replace the corners that a script would work out with sines and cosines. The answer must
 *  be the same on mesh and brep, and an arc stays an arc: lengths are exact on both kernels, only
 *  the volume of a solid made from one follows the facets of the mesh kernel.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'

import { Modeler } from '../../../../src/modeler/Modeler'

// both kernels are loaded here: room for when the whole suite runs at once
vi.setConfig({ testTimeout: 60_000 })

/** how much of a fillet's two straight ends is left out when they become a quarter circle, per unit of radius */
const ROUNDED = 2 - Math.PI / 2

describe.each(['mesh', 'brep'] as const)('curve primitives on %s', (kernel) =>
{
    let m: any

    beforeAll(async () =>
    {
        m = new Modeler(kernel)
        await m.load()
    }, 180_000)

    beforeEach(() => { m.reset() })

    const size = (shape: any): Array<number> => [shape.bbox().width(), shape.bbox().depth(), shape.bbox().height()]
    const at = (point: any): Array<number> => point.toArray().map((v: number) => Math.round(v * 1000) / 1000 + 0)
    /** a solid on the mesh kernel has facets: within 1.5 % of the exact volume */
    const expectVolume = (solid: any, exact: number) => expect(Math.abs(solid.volume() - exact) / exact).toBeLessThan(0.015)

    describe('regularPolygon()', () =>
    {
        it('measures its radius to the corners', () =>
        {
            const hexagon = m.regularPolygon(6, 10)
            expect(hexagon.isClosed()).toBe(true)
            expect(size(hexagon)[0]).toBeCloseTo(20, 2)
            expect(size(hexagon)[1]).toBeCloseTo(10 * Math.sqrt(3), 2)
        })

        it('measures its radius to the flats, as the size of a wrench does', () =>
        {
            const hexagon = m.regularPolygon(6, 13 / 2, [0, 0, 0], 'flats')
            expect(size(hexagon)[0]).toBeCloseTo(26 / Math.sqrt(3), 2)
            expect(size(hexagon)[1]).toBeCloseTo(13, 2)
            expect(hexagon.extrude(5, [0, 0, 1]).volume()).toBeCloseTo(Math.sqrt(3) / 2 * 13 * 13 * 5, 1)
        })

        it('lies around its centre, on the plane that is asked for', () =>
        {
            const square = m.regularPolygon(4, 10, [100, 5, 20], 'corners', 'xz')
            expect(size(square).map(v => Math.round(v * 100) / 100)).toEqual([20, 0, 20])
            expect(at(square.center())).toEqual([100, 5, 20])
        })

        it('refuses fewer than 3 sides and a radius of nothing', () =>
        {
            expect(() => m.regularPolygon(2, 10)).toThrow()
            expect(() => m.regularPolygon(6, 0)).toThrow()
            expect(() => m.regularPolygon(6, 10, [0, 0, 0], 'edges')).toThrow()
        })
    })

    describe('star()', () =>
    {
        it('is a closed outline with a point on the outer radius and a dent on the inner one, in turns', () =>
        {
            const star = m.star(6, 10, 5)
            expect(star.isClosed()).toBe(true)
            expect(size(star)[0]).toBeCloseTo(20, 2)
            // six points and six dents: 12 triangles from the middle, each 1/2 * 10 * 5 * sin(30)
            expect(star.extrude(2, [0, 0, 1]).volume()).toBeCloseTo(12 * 0.5 * 10 * 5 * 0.5 * 2, 1)
        })

        it('refuses fewer than 2 points', () =>
        {
            expect(() => m.star(1, 10, 5)).toThrow()
        })
    })

    describe('arcAround()', () =>
    {
        it('is a part of a circle between two angles, counterclockwise', () =>
        {
            const quarter = m.arcAround([10, 20, 0], 5, 0, 90)
            expect(quarter.length()).toBeCloseTo(Math.PI * 5 / 2, 3)
            expect(at(quarter.start())).toEqual([15, 20, 0])
            expect(at(quarter.end())).toEqual([10, 25, 0])
        })

        it('runs clockwise when it ends on a smaller angle', () =>
        {
            const half = m.arcAround([0, 0, 0], 10, 90, -90)
            expect(at(half.start())).toEqual([0, 10, 0])
            expect(at(half.end())).toEqual([0, -10, 0])
            expect(half.bbox().max().x).toBeCloseTo(10, 2)
            expect(half.bbox().min().x).toBeCloseTo(0, 2)
        })

        it('stands up on the plane xz or yz: the angle goes from the first axis of the plane to z', () =>
        {
            const front = m.arcAround([0, 0, 50], 10, 0, 90, 'xz')
            expect(at(front.start())).toEqual([10, 0, 50])
            expect(at(front.end())).toEqual([0, 0, 60])

            const side = m.arcAround([0, 0, 50], 10, 0, 90, 'yz')
            expect(at(side.start())).toEqual([0, 10, 50])
            expect(at(side.end())).toEqual([0, 0, 60])
        })

        it('is a part of an ellipse with two radii', () =>
        {
            const quarter = m.arcAround([0, 0, 50], [10, 4], 0, 90, 'xz')
            expect(at(quarter.start())).toEqual([10, 0, 50])
            expect(at(quarter.end())).toEqual([0, 0, 54])
        })

        it('is the ellipse itself, not a line through points of it: every point lies on it, also once it is joined', () =>
        {
            const onEllipse = (p: any) => (p.x / 10) ** 2 + ((p.z - 50) / 4) ** 2
            const quarter = m.arcAround([0, 0, 50], [10, 4], 0, 90, 'xz')
            const outline = m.polyline([0, 0, 50], quarter.start())
                .connect(m.arcAround([0, 0, 50], [10, 4], 0, 90, 'xz'))
            const along = [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95]
            // to 3 decimals: brep gives a point in whole thousandths of a millimetre
            along.forEach(t => expect(onEllipse(quarter.pointAtPerc(t))).toBeCloseTo(1, 3))
            // the round part of the outline: beyond the straight 10 it starts with
            along.forEach(t => expect(onEllipse(outline.pointAtLength(10 + t * quarter.length()))).toBeCloseTo(1, 3))
            // a quarter of the perimeter, which Ramanujan gives to 1e-6 at this shape
            expect(quarter.length()).toBeCloseTo(Math.PI * (3 * 14 - Math.sqrt(34 * 22)) / 4, 2)
            // on mesh the joined outline still holds one conic, not the lines of a curve in space
            if (kernel === 'mesh') { expect(outline.spanParams().map((span: any) => span.kind)).toEqual(['line', 'conic']) }
        })

        it('is a closed circle for a whole turn', () =>
        {
            const whole = m.arcAround([0, 0, 0], 10, 0, 360)
            expect(whole.isClosed()).toBe(true)
            expect(whole.length()).toBeCloseTo(2 * Math.PI * 10, 2)
        })

        it('can be the round part of an outline that is turned around an axis', () =>
        {
            // half an ellipsoid of 10 wide and 4 high on a cylinder of 50 high
            const dome = m.arcAround([0, 0, 50], [10, 4], 0, 90, 'xz')
            const solid = m.polyline([0, 0, 0], [10, 0, 0], dome.start())
                .connect(dome)
                .close()
                .revolve(360, [0, 0, 0], [0, 0, 1], 48)
            expectVolume(solid, Math.PI * 100 * 50 + 2 / 3 * Math.PI * 100 * 4)
        })

        it('refuses a radius of nothing', () =>
        {
            expect(() => m.arcAround([0, 0, 0], 0, 0, 90)).toThrow()
            expect(() => m.arcAround([0, 0, 0], [10, 0], 0, 90)).toThrow()
        })
    })

    describe('connect()', () =>
    {
        it('only joins two curves that already meet at both ends: no line of no length', () =>
        {
            // a tongue of 8 wide with a round end
            const tongue = m.polyline([-4, 0, 6], [-4, 0, 0], [4, 0, 0], [4, 0, 6])
                .connect(m.arcAround([0, 0, 6], 4, 0, 180, 'xz'))
            expect(tongue.isClosed()).toBe(true)
            expect(tongue.length()).toBeCloseTo(6 + 8 + 6 + Math.PI * 4, 3)
            expectVolume(tongue.extrude(1, [0, -1, 0]), 48 + Math.PI * 8)
        })

        it('still bridges the ends that do not meet', () =>
        {
            const section = m.arcAround([0, 0, 0], [100, 60], 0, 180, 'yz')
                .connect(m.arcAround([0, 0, 0], [90, 50], 0, 180, 'yz'))
            expect(section.isClosed()).toBe(true)
            expectVolume(section.extrude(300, [1, 0, 0]), Math.PI / 2 * (100 * 60 - 90 * 50) * 300)
        })
    })

    describe('fillet() on an outline', () =>
    {
        const rectangle = () => m.polyline([0, 0, 0], [30, 0, 0], [30, 20, 0], [0, 20, 0], [0, 0, 0])
        /** the side of a corner of sheet, 2 thick with legs of 40: it starts at the outer corner */
        const corner = () => m.polyline([0, 0, 0], [40, 0, 0], [40, 0, 2], [2, 0, 2], [2, 0, 40], [0, 0, 40], [0, 0, 0])

        it('rounds every corner of a closed outline, the one it starts at too', () =>
        {
            const rounded = rectangle().fillet(3)
            expect(rounded.isClosed()).toBe(true)
            expect(rounded.length()).toBeCloseTo(100 - 4 * ROUNDED * 3, 2)
            expectVolume(rounded.extrude(10, [0, 0, 1]), 10 * (600 - 9 * (4 - Math.PI)))
        })

        it('rounds the corner a closed outline starts at, when that one is asked for', () =>
        {
            expect(corner().fillet(4, [0, 0, 0]).length()).toBeCloseTo(160 - ROUNDED * 4, 2)
        })

        it('rounds one corner after another', () =>
        {
            const bent = corner().fillet(4, [0, 0, 0]).fillet(2, [2, 0, 2])
            expect(bent.isClosed()).toBe(true)
            expect(bent.length()).toBeCloseTo(160 - ROUNDED * 6, 2)
        })

        it('leaves the ends of an open line alone', () =>
        {
            const bow = m.polyline([0, 0, 0], [30, 0, 0], [30, 20, 0], [0, 20, 0]).fillet(3)
            expect(bow.length()).toBeCloseTo(80 - 2 * ROUNDED * 3, 2)
        })
    })
})
