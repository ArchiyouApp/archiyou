/** The dimension lines along a drawing's sides are put in rows on paper: the first row a fixed
 *  distance from the drawing, each next one as far again, whatever their offsets in the model
 *  (a 600 mm offset meant for a drag handle in 3D is 24 mm at 1:25). */
import { describe, expect, it } from 'vitest'

import { Modeler } from '../../../src/modeler/Modeler'
import { Annotator } from '../../../src/annotator/Annotator'
import { Docs } from '../../../src/docs/Docs'
import { dimensionRows, dimensionRowDepth, stackedOffsets, rowLabelPlacements } from '../../../src/annotator/annotationLayer'
import type { ArchiyouModules } from '../../../src/types'

async function setup()
{
    const modeler = new Modeler()
    await modeler.load()
    const annotator = new Annotator()
    const modules = { modeler, annotator } as unknown as ArchiyouModules
    modeler.setArchiyou(modules)
    annotator.setArchiyou(modules)
    return { modeler, annotator }
}

/** A 3000 x 2000 drawing (in XY, y up) with a chain under it at 100, the overall width at 600,
 *  the height on the right at 600, and a dimension across the middle */
function dimensioned(annotator: Annotator)
{
    const dim = (a: [number, number], b: [number, number], offset: number, offsetVec: [number, number, number]) =>
        annotator.dimensionLine([a[0], a[1], 0], [b[0], b[1], 0], { offset, offsetVec })
    return {
        chain: [dim([0, 0], [1000, 0], 100, [0, -1, 0]), dim([1000, 0], [3000, 0], 100, [0, -1, 0])],
        width: dim([0, 0], [3000, 0], 600, [0, -1, 0]),
        height: dim([3000, 0], [3000, 2000], 600, [1, 0, 0]),
        across: dim([500, 1000], [2500, 1000], 0, [0, 1, 0]),
    }
}

// the drawing's box in SVG coordinates (y down)
const BOX = { minX: 0, minY: -2000, maxX: 3000, maxY: 0 }

describe('dimension rows', () =>
{
    it('sorts the lines outside a drawing into rows per side, as they were made, the chain first', async () =>
    {
        const { annotator } = await setup()
        const d = dimensioned(annotator)
        const rows = dimensionRows([d.width, ...d.chain, d.height, d.across], BOX)
        expect(rows.sides.bottom.map(row => row.map(r => r.dim))).toEqual([d.chain, [d.width]])
        expect(rows.sides.right.map(row => row.map(r => r.dim))).toEqual([[d.height]])
        expect(rows.sides.left).toEqual([])
        expect(rows.stacked.has(d.across)).toBe(false)
        expect(dimensionRowDepth(rows)).toBe(2)
    })

    it('puts each row a spacing further out on paper, whatever its offset in the model', async () =>
    {
        const { annotator } = await setup()
        const d = dimensioned(annotator)
        const rows = dimensionRows([d.width, ...d.chain, d.height], BOX)
        // 1:25 for a model in mm: 25 units a millimeter; rows 7 mm apart
        const offsets = stackedOffsets(rows, 25, 7)
        const lineAt = (dim: any) => { const own = dim.offsetLength; dim.offsetLength = offsets.get(dim); const p = dim._calculatePoint('start'); dim.offsetLength = own; return p }
        expect(d.chain.map(c => Math.round(lineAt(c).y))).toEqual([-175, -175])
        expect(Math.round(lineAt(d.width).y)).toBe(-350)
        expect(Math.round(lineAt(d.height).x)).toBe(3175)
        // the dimension lines themselves keep their own offsets
        expect([d.chain[0]!.offsetLength, d.width.offsetLength]).toEqual([100, 600])
    })

    it('keeps the values of short dimensions side by side apart: past the end of the row, or moved along it', async () =>
    {
        const { annotator } = await setup()
        // a chain up the left side: a stud, then two 38 mm plates on top (too short for their values at 1:25)
        const up = (a:number, b:number) => annotator.dimensionLine([0, a, 0], [0, b, 0], { offset: 100, offsetVec: [-1, 0, 0] })
        const top = [up(0, 2586), up(2586, 2624), up(2624, 2662)]
        const placed = rowLabelPlacements(dimensionRows(top, { minX: 0, minY: -2662, maxX: 3000, maxY: 0 }), 25)
        // the last one writes its value above the chain, in line; the other stays where it was
        expect([...placed.keys()]).toEqual([top[2]])
        const { at, from } = placed.get(top[2])!
        expect(from).toEqual({ x: -100, y: 2662 })
        expect(at.x).toBe(-100)
        expect(at.y).toBeGreaterThan(2662 + top[2]!._labelMetrics(25).width / 2)

        // two short ones in the middle of a chain: their values move apart along it, beside it
        const along = (a:number, b:number) => annotator.dimensionLine([a, 0, 0], [b, 0, 0], { offset: 100, offsetVec: [0, -1, 0] })
        const chain = [along(0, 1000), along(1000, 1038), along(1038, 1076), along(1076, 3000)]
        const apart = rowLabelPlacements(dimensionRows(chain, { minX: 0, minY: -2000, maxX: 3000, maxY: 0 }), 25)
        expect([...apart.keys()]).toEqual([chain[1], chain[2]])
        const [a, b] = [apart.get(chain[1])!, apart.get(chain[2])!]
        expect(b.at.x - a.at.x).toBeGreaterThanOrEqual(chain[1]!._labelMetrics(25).width)
        expect((a.at.x + b.at.x) / 2).toBeCloseTo(1038, 6)  // centred on where they were
        expect([a.at.y, b.at.y].every(y => y < -100)).toBe(true) // beside the line, away from the drawing
        expect([a.from, b.from]).toEqual([{ x: 1019, y: -100 }, { x: 1057, y: -100 }])
    })

    it('is what a document view does, unless it is told not to', async () =>
    {
        const { modeler, annotator } = await setup()
        const shapes = modeler.collection(modeler.rect(3000, 2000).moveTo(1500, 1000, 0)) as any
        const d = dimensioned(annotator)
        ;[...d.chain, d.width, d.height].forEach(dim => dim.link(shapes))
        const view = async (options: any) =>
        {
            const docs = new Docs(null, { runner: { getActiveScope: () => ({}) }, calc: { metrics: () => ({}) }, annotator } as any)
            const doc = docs.create('d').pipeline(() => ({ v: shapes })).page('p').view('v', { scale: '1:25', ...options }).shapes('v').width(0.9).height(0.9)
            const container = (doc as any)._activeContainer
            const svg = await docs.toSVG() as string
            return { container, svg }
        }
        const stacked = await view({})
        expect(stacked.svg).toContain('dimensionline')
        expect(stacked.container._dimSpacing()).toBe(7)
        expect(dimensionRowDepth(stacked.container._dimRows())).toBe(2)
        // 2 rows of 7 mm on the deepest side: the room the view leaves for them
        expect(stacked.container._dimRowsMm()).toBe(14)
        const own = await view({ dimSpacing: false })
        expect(own.container._dimSpacing()).toBe(0)
        expect(own.container._dimRows()).toBeNull()
        expect((await view({ dimSpacing: '9mm' })).container._dimRowsMm()).toBe(18)
    })
})
