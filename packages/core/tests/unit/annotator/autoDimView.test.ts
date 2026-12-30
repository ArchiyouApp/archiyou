/**
 *  autoDim('view'): the overall sizes of a flat drawing, its diameters and the steps of its outline.
 *  make.foldoutView() dimensions its views with it. The same on both kernels.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'

import { Modeler } from '../../../src/modeler/Modeler'
import { Annotator } from '../../../src/annotator/Annotator'
import { stepsAlong } from '../../../src/annotator/steps'
import type { Segment2D } from '../../../src/annotator/steps'
import type { ArchiyouModules } from '../../../src/types'

/** A closed outline through points, as separate lines */
const outline = (...points: Array<[number, number]>): Array<Segment2D> =>
    points.map(([x, y], i) =>
    {
        const [x2, y2] = points[(i + 1) % points.length]!
        return [{ x, y }, { x: x2, y: y2 }]
    })

describe('steps of an outline', () =>
{
    /** A head of 20 x 8 on a shank of 10 x 100 */
    const bolt = outline([-10, 0], [-5, 0], [-5, -100], [5, -100], [5, 0], [10, 0], [10, 8], [-10, 8])

    it('gives both sides of a step, and the middle of what is the same on both ends', () =>
    {
        expect(stepsAlong(bolt, 'y')).toEqual([[-100, 0], [0, 8]])
        expect(stepsAlong(bolt, 'x')).toEqual([[-5, 5]])
    })

    it('gives the thickness of a leg, not the rest', () =>
    {
        const angle = outline([0, 0], [90, 0], [90, 3], [3, 3], [3, 90], [0, 90])
        expect(stepsAlong(angle, 'x')).toEqual([[0, 3]])
        expect(stepsAlong(angle, 'y')).toEqual([[0, 3]])
    })

    it('gives nothing for a rectangle, small teeth, a slope or a long row of teeth', () =>
    {
        const teeth = (depth: number, count: number): Array<Segment2D> => outline(
            [0, 0], [0, 100],
            ...Array.from({ length: count }, (_, i) => [[i * 10, 100], [i * 10 + 5, 100], [i * 10 + 5, 100 - depth], [i * 10 + 10, 100 - depth]] as Array<[number, number]>).flat(),
            [count * 10, 0])
        expect(stepsAlong(outline([0, 0], [50, 0], [50, 20], [0, 20]), 'x')).toEqual([])
        expect(stepsAlong(teeth(5, 2), 'x')).toEqual([])
        expect(stepsAlong(teeth(50, 10), 'x')).toEqual([])
        expect(stepsAlong(outline([0, 0], [50, 0], [40, 20], [10, 20]), 'x')).toEqual([])
        expect(stepsAlong([], 'x')).toEqual([])
    })

    it('does not see lines inside the outline', () =>
    {
        const window: Array<Segment2D> = outline([10, 5], [30, 5], [30, 15], [10, 15])
        expect(stepsAlong([...outline([0, 0], [50, 0], [50, 20], [0, 20]), ...window], 'x')).toEqual([])
    })
})

describe.each(['mesh', 'brep'] as const)("autoDim('view') on %s", (kernel) =>
{
    let m: any
    let annotator: any

    beforeAll(async () =>
    {
        m = new Modeler(kernel)
        await m.load()
        annotator = new Annotator()
        const modules = { modeler: m, annotator } as unknown as ArchiyouModules
        m.setArchiyou(modules)
        annotator.setArchiyou(modules)
    }, 180_000)

    beforeEach(() =>
    {
        m.reset()
        annotator.reset()
    })

    const texts = () => annotator.getAnnotations().map((dim: any) => dim._formatValueText())
    /** A head of 20 x 20 x 8 on a round shank of 10, 100 long under it */
    const bolt = () => m.boxBetween([-10, -10, 0], [10, 10, 8])
        .union(m.polyline([0, 0, 1], [5, 0, 1], [5, 0, -100], [0, 0, -100], [0, 0, 1])
            .revolve(360, [0, 0, 0], [0, 0, 1], 24)
            .tmp())

    it('gives the width and the height', () =>
    {
        m.collection(bolt()).elevation('front').autoDim('view')
        expect(texts()).toEqual(['20', '108'])
    })

    it('gives the steps too when they are asked for, between the drawing and the overall sizes', () =>
    {
        const drawing = m.collection(bolt()).elevation('front')
        const dims = annotator.autoDimView(drawing, { steps: true, offset: 10 })
        expect(texts()).toEqual(['20', '108', '10', '100', '8'])
        const left = drawing.bbox().min().x
        const [height, shank] = [dims[1], dims[3]]
        expect(height._calculatePoint('start').x).toBeCloseTo(left - 10, 3)
        expect(shank._calculatePoint('start').x).toBeCloseTo(left - 5, 3)
    })

    it('puts the sizes on the sides that are asked for, and leaves out what is given', () =>
    {
        const drawing = m.collection(bolt()).elevation('front')
        const [width] = annotator.autoDimView(drawing, { sides: ['top'], offset: 10 })
        expect(texts()).toEqual(['20'])
        expect(width._calculatePoint('start').y).toBeCloseTo(drawing.bbox().max().y + 10, 3)

        annotator.reset()
        annotator.autoDimView(drawing, { sides: [], steps: true, given: { x: [10], y: [8] } })
        expect(texts()).toEqual(['100'])
    })

    it('gives a step of a foldout view once along each axis of the model', () =>
    {
        m.make.foldoutView(m.collection(bolt()), { views: ['front', 'right'], steps: true })
        // the plan, the front, and of the right side only the depth of the shank
        expect(texts()).toEqual(['20', '20', '108', '10', '100', '8', '10'])

        annotator.reset()
        m.make.foldoutView(m.collection(bolt()), { views: ['front', 'right'] })
        expect(texts()).toEqual(['20', '20', '108'])
    })
})
