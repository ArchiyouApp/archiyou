/** The dimension lines along a drawing's sides are put in rows on paper: the first row a fixed
 *  distance from the drawing, each next one as far again, whatever their offsets in the model
 *  (a 600 mm offset meant for a drag handle in 3D is 24 mm at 1:25). */
import { describe, expect, it } from 'vitest'

import { Modeler } from '../../../src/modeler/Modeler'
import { Annotator } from '../../../src/annotator/Annotator'
import { Docs } from '../../../src/docs/Docs'
import { sortIntoRows, rowOffsets, rowValues } from '../../../src/annotator/layout'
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

// how the layout sees a dimension line, and its value at 1:25 for a model in mm
const lineOf = (dim: any) => dim._rowLine()
const dimensionRows = (dims: Array<any>, box: typeof BOX) => sortIntoRows(dims, lineOf, box)
const depthOf = (rows: ReturnType<typeof dimensionRows>) => Math.max(0, ...Object.values(rows.sides).map(r => r.length))
const valuesAt25 = (rows: ReturnType<typeof dimensionRows>) =>
    rowValues(rows, lineOf, (dim: any, offset?: number) => dim._valueMetrics(25, undefined, offset))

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
        expect(depthOf(rows)).toBe(2)
    })

    it('puts each row a spacing further out on paper, whatever its offset in the model', async () =>
    {
        const { annotator } = await setup()
        const d = dimensioned(annotator)
        const rows = dimensionRows([d.width, ...d.chain, d.height], BOX)
        // 1:25 for a model in mm: 25 units a millimeter; rows 7 mm apart
        const offsets = rowOffsets(rows, lineOf, 25, 7)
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
        const placed = valuesAt25(dimensionRows(top, { minX: 0, minY: -2662, maxX: 3000, maxY: 0 }))
        // the last one writes its value above the chain, in line; the other stays where it was
        expect([...placed.keys()]).toEqual([top[2]])
        const { at, from } = placed.get(top[2])!
        expect(from).toEqual({ x: -100, y: 2662 })
        expect(at.x).toBe(-100)
        expect(at.y).toBeGreaterThan(2662 + top[2]!._labelMetrics(25).width / 2)

        // two short ones in the middle of a chain: their values move apart along it, beside it
        const along = (a:number, b:number) => annotator.dimensionLine([a, 0, 0], [b, 0, 0], { offset: 100, offsetVec: [0, -1, 0] })
        const chain = [along(0, 1000), along(1000, 1038), along(1038, 1076), along(1076, 3000)]
        const apart = valuesAt25(dimensionRows(chain, { minX: 0, minY: -2000, maxX: 3000, maxY: 0 }))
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
        // the room the view leaves under the drawing for its rows, in mm at the scale it is drawn at
        const perMm = (v: any) => v.container._resolvedScale.unitsPerMm
        const roomBelow = (v: any) => v.container._annotationRoomMm(perMm(v)).bottom
        const stacked = await view({})
        expect(stacked.svg).toContain('dimensionline')
        expect(stacked.container._dimSpacing()).toBe(7)
        // 2 rows of 7 mm, and the value text and arrowheads of the outer one
        expect(roomBelow(stacked)).toBeGreaterThan(14)
        expect(roomBelow(stacked)).toBeLessThan(14 + 5)
        const own = await view({ dimSpacing: false })
        expect(own.container._dimSpacing()).toBe(0)
        // where the model put them: the overall width 600 mm out
        expect(roomBelow(own)).toBeGreaterThan(600 / perMm(own))
        expect(roomBelow(own)).toBeLessThan(600 / perMm(own) + 5)
        expect(roomBelow(await view({ dimSpacing: '9mm' }))).toBeGreaterThan(18)
    })

    it('fits a drawing with its dimensions to the view, where the model put them or in rows', async () =>
    {
        const { modeler, annotator } = await setup()
        const shapes = modeler.collection(modeler.rect(3000, 2000).moveTo(1500, 1000, 0)) as any
        const d = dimensioned(annotator)
        ;[...d.chain, d.width, d.height].forEach(dim => dim.link(shapes))

        const used = async (options: any) =>
        {
            const docs = new Docs(null, { runner: { getActiveScope: () => ({}) }, calc: { metrics: () => ({}) }, annotator } as any)
            const doc = docs.create('d').pipeline(() => ({ v: shapes })).page('p').view('v', options).shapes('v').width(0.9).height(0.9)
            const view = (doc as any)._activeContainer
            await docs.toSVG()
            // what the drawing and its annotations take of a 100 x 100 mm view, at the scale fitted to it
            const scale = view._scaleFor({ width: 3000, height: 2000 }, 100, 100, 'fit')
            const room = view._annotationRoomMm(scale.unitsPerMm)
            return { w: 3000 / scale.unitsPerMm + room.left + room.right, h: 2000 / scale.unitsPerMm + room.top + room.bottom }
        }

        // the overall width 600 mm out in the model takes more room the smaller the drawing gets
        // on the page; the rows take millimeters whatever the scale. Either way it fills the
        // view across, and no more.
        await Promise.all([{ dimSpacing: false }, {}].map(async options =>
        {
            const { w, h } = await used(options)
            expect(w).toBeCloseTo(100, 1)
            expect(h).toBeLessThanOrEqual(100 + 1e-6)
        }))
    })

    it('keeps a share of a view too narrow for its annotations for the drawing, rather than 1:1', async () =>
    {
        const { modeler, annotator } = await setup()
        const shapes = modeler.collection(modeler.rect(3000, 2000).moveTo(1500, 1000, 0)) as any
        const d = dimensioned(annotator)
        ;[...d.chain, d.width, d.height].forEach(dim => dim.link(shapes))

        const docs = new Docs(null, { runner: { getActiveScope: () => ({}) }, calc: { metrics: () => ({}) }, annotator } as any)
        const doc = docs.create('d').pipeline(() => ({ v: shapes })).page('p').view('v').shapes('v').width(0.9).height(0.9)
        const view = (doc as any)._activeContainer
        await docs.toSVG()

        // 10 mm across: less than the row on the right and its values take
        const warn = console.warn
        const warnings: Array<string> = []
        console.warn = (m: string) => { warnings.push(m) }
        try
        {
            const scale = view._scaleFor({ width: 3000, height: 2000 }, 10, 100, 'fit')
            const drawn = 3000 / scale.unitsPerMm
            expect(drawn).toBeGreaterThanOrEqual(10 * 0.25 - 1e-6)
            expect(drawn).toBeLessThan(10)
            view._scaleFor({ width: 3000, height: 2000 }, 10, 100, 'fit')
        }
        finally { console.warn = warn }
        expect(warnings.filter(m => m.includes('want'))).toHaveLength(1)
    })
})
