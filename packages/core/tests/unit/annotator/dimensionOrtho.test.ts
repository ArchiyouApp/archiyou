/** Ortho dimension lines between two points on a slope: the line is level or plumb, and so are
 *  its arrowheads and its value. They were turned along the slope between the points instead.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'

import { Modeler } from '../../../src/modeler/Modeler'
import { Annotator } from '../../../src/annotator/Annotator'
import type { ArchiyouModules } from '../../../src/types'

describe('ortho dimension lines in SVG', () =>
{
    let modeler: Modeler
    let annotator: Annotator

    beforeAll(async () =>
    {
        modeler = new Modeler()
        await modeler.load()
        annotator = new Annotator()
        const modules = { modeler, annotator } as unknown as ArchiyouModules
        modeler.setArchiyou(modules)
        annotator.setArchiyou(modules)
    })

    beforeEach(() => { modeler.reset(); annotator.reset() })

    /** Every angle written in the SVG of a dimension, from 0 up to 180: two arrowheads and a value */
    const angles = (svg: string): Array<number> =>
        [...svg.matchAll(/rotate\(([-\d.e]+)/g)].map(m => ((Math.round(Number(m[1])) % 180) + 180) % 180)

    /** The two ends of the drawn line */
    const drawn = (svg: string): Array<number> =>
        ['x1', 'y1', 'x2', 'y2'].map(k => Number(svg.match(new RegExp(`${k}="([-\\d.e]+)"`))![1]))

    // the arrowhead glyph points up, so along a level line it is turned by 90
    it.each([
        ['x', [300, 100], 300, [90, 90, 0]],
        ['y', [300, 100], 100, [0, 0, 90]],
        ['x', [300, -100], 300, [90, 90, 0]],
        ['y', [-300, 100], 100, [0, 0, 90]],
    ] as Array<['x'|'y', [number, number], number, Array<number>]>)('%s to %j', (axis, [x, y], value, turned) =>
    {
        const dim = annotator.dimensionLine([0, 0, 0], [x, y, 0], { ortho: axis, offset: 50 })
        const svg = dim.toSVG({ drawingSize: 300 })
        const [x1, y1, x2, y2] = drawn(svg)

        expect(axis === 'x' ? y1 - y2 : x1 - x2).toBeCloseTo(0)
        expect(Math.abs(axis === 'x' ? x1 - x2 : y1 - y2)).toBeCloseTo(value)
        expect(svg).toContain(`>${value}<`)
        expect(angles(svg)).toEqual(turned)
    })

    it('a plain dimension still reads along the slope it measures', () =>
    {
        const svg = annotator.dimensionLine([0, 0, 0], [300, 300, 0], { offset: 50 }).toSVG({ drawingSize: 300 })
        expect(angles(svg)).toEqual([45, 45, 135])
    })

    // an elevation modelled on XZ: x to the right, z up
    it.each([[false, [0, 0, 100]], ['z', [300, 0, 100]]] as Array<[false|'z', Array<number>]>)
    ('a plumb dimension of a drawing on XZ is written plumb (ortho: %s)', (ortho, end) =>
    {
        const projector = { point: (p: any) => ({ x: p.x, y: p.z, z: 0 }), normal: { x: 0, y: -1, z: 0 } }
        const dim = annotator.dimensionLine([0, 0, 0], end as any, { ortho: ortho as any, offset: 50, offsetVec: [-1, 0, 0] })
        expect(angles(dim.toSVG({ drawingSize: 300, projector } as any))).toEqual([0, 0, 90])
    })
})
