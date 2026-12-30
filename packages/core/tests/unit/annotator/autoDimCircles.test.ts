/**
 *  The diameters of the circles in a flat drawing: autoDim('circles'), as part of autoDim() of a
 *  flat part, and in make.foldoutView(). On both kernels, which draw a circle differently.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'

import { Modeler } from '../../../src/modeler/Modeler'
import { Annotator } from '../../../src/annotator/Annotator'
import { circlesOf } from '../../../src/annotator/circles'
import type { ArchiyouModules } from '../../../src/types'

describe.each(['mesh', 'brep'] as const)('diameters on %s', (kernel) =>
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
    const diameters = () => texts().filter((text: string) => text.includes('Ø'))
    const drill = (plate: any, radius: number, x: number, y: number) => plate.subtract(m.cylinder(radius, 40).move(x, y, 0).tmp())

    /** 100 x 60 x 10, with four holes of 5 and one of 4.5 with a recess of 9 */
    const plate = () =>
    {
        const shape = m.box(100, 60, 10)
        const corners = [[-40, 20], [40, 20], [-40, -20], [40, -20]]
        corners.forEach(([x, y]) => drill(shape, 2.5, x!, y!))
        drill(shape, 2.25, 10, 5)
        shape.subtract(m.cylinder(4.5, 10).move(10, 5, 2).tmp())
        return shape
    }

    it('gives every diameter once, with how many there are of it', () =>
    {
        const drawing = m.collection(plate()).elevation('top')
        drawing.autoDim('circles')
        expect(texts()).toEqual(['Ø4.5', '4x Ø5', 'Ø9'])
    })

    it('draws the line through the middle of the circle, from side to side', () =>
    {
        const shape = m.box(100, 60, 10)
        drill(shape, 5, 20, 10)
        const [dim] = annotator.autoDimCircles(m.collection(shape).elevation('top'))
        const [start, end] = ['start', 'end'].map(at => dim._calculatePoint(at))
        expect(end.x - start.x).toBeCloseTo(10, 2)
        expect(end.y - start.y).toBeCloseTo(0, 6)
        // the drawing lies centred or not: from its own left and front side
        const { x, y } = m.collection(shape).elevation('top').bbox().min()
        expect((start.x + end.x) / 2 - x).toBeCloseTo(70, 2)
        expect(start.y - y).toBeCloseTo(40, 2)
    })

    it('turns the line of a circle around another one', () =>
    {
        const shape = m.box(100, 60, 10)
        drill(shape, 5, 0, 0)
        shape.subtract(m.cylinder(10, 10).move(0, 0, 2).tmp())
        const [inner, outer] = annotator.autoDimCircles(m.collection(shape).elevation('top'))
        const angleOf = (dim: any) =>
        {
            const [start, end] = ['start', 'end'].map(at => dim._calculatePoint(at))
            return Math.round(Math.atan2(end.y - start.y, end.x - start.x) * 180 / Math.PI)
        }
        expect(angleOf(inner)).toBe(0)
        expect(angleOf(outer)).toBe(45)
        expect(outer.value).toBeCloseTo(20, 2)
    })

    it('leaves out a circle as large as the drawing, polygons and holes seen from the side', () =>
    {
        m.collection(m.cylinder(20, 10)).elevation('top').autoDim('circles')
        m.collection(m.regularPolygon(8, 10).extrude(5, [0, 0, 1]), m.box(100, 60, 1)).elevation('top').autoDim('circles')
        m.collection(plate()).elevation('front').autoDim('circles')
        expect(texts()).toEqual([])
    })

    it('reads a drawn circle, not half a one or one that stands up', () =>
    {
        expect(circlesOf(m.circle(10)).map(circle => circle.diameter)).toEqual([expect.closeTo(20, 3)])
        expect(circlesOf(m.arcAround([0, 0, 0], 10, 0, 180))).toEqual([])
        expect(circlesOf(m.arcAround([0, 0, 0], 10, 0, 180).close())).toEqual([])
        expect(circlesOf(m.circle(10).rotateX(90))).toEqual([])
        // nearly straight: a small piece of a very large circle
        const bow = Array.from({ length: 13 }, (_, i) => [i * 10, (i * 10) ** 2 / 20000, 0])
        expect(circlesOf(m.polyline(...bow))).toEqual([])
    })

    it('rounds to whole millimeters when that is asked for', () =>
    {
        const shape = m.box(100, 60, 10)
        drill(shape, 5.6, 0, 0)
        annotator.autoDimCircles(m.collection(shape).elevation('top'), { roundDecimals: 0 })
        expect(texts()).toEqual(['Ø11'])
    })

    it('is a part of make.foldoutView(), which has one decimal by default', () =>
    {
        const shape = plate()
        const values = (options: any) =>
        {
            annotator.reset()
            m.make.foldoutView(m.collection(shape), { views: ['front'], ...options })
            return texts()
        }
        expect(values({})).toEqual(['100', '60', 'Ø4.5', '4x Ø5', 'Ø9', '10'])
        expect(values({ diameters: false })).toEqual(['100', '60', '10'])
        expect(values({ dims: false })).toEqual([])
        expect(values({ roundDecimals: 0 })).toEqual(['100', '60', 'Ø5', '4x Ø5', 'Ø9', '10'])

        annotator.reset()
        m.make.foldoutView(m.collection(m.box(100.4, 60.25, 10)), { views: ['front'] })
        expect(texts().slice(0, 1)).toEqual(['100.4'])
    })

    it('goes to a viewer and onto paper with its sign', () =>
    {
        const drawing = m.collection(plate()).elevation('top')
        const dims = annotator.autoDimCircles(drawing)
        expect(dims[1].toData()).toMatchObject({ prefix: '4x Ø', value: expect.closeTo(5, 2) })
        expect(drawing.toSVG()).toContain('4x Ø5')
    })
})

describe('autoDim() of a flat part with a round hole', () =>
{
    const setup = async (kernel: 'mesh' | 'brep') =>
    {
        const m = new Modeler(kernel) as any
        await m.load()
        const annotator = new Annotator() as any
        const modules = { modeler: m, annotator } as unknown as ArchiyouModules
        m.setArchiyou(modules)
        annotator.setArchiyou(modules)
        return { m, texts: () => annotator.getAnnotations().map((dim: any) => dim._formatValueText()) }
    }

    it('gives its size and the diameter of the hole on brep', async () =>
    {
        const { m, texts } = await setup('brep')
        const plate = m.box(100, 60, 10).subtract(m.cylinder(5, 40).move(20, 10, 0).tmp())
        plate.select('F||top').autoDim()
        expect(texts()).toEqual(['100', '60', 'Ø10'])
    }, 180_000)

    it('gives its size and the diameter of the hole on mesh', async () =>
    {
        const { m, texts } = await setup('mesh')
        m.collection(m.rect(100, 60).subtract(m.circle(5).move(20, 10, 0).tmp())).autoDim()
        expect(texts()).toEqual(['100', '60', 'Ø10'])
    })
})
