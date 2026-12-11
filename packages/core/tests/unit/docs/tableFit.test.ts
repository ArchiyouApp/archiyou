/** A table narrower than its text: the text gets smaller until every column fits, and no cell
 *  is cut off. The case it came from: ur_house_sketch's spec sheet, where 5000 became "50…". */
import { describe, expect, it } from 'vitest'

import { Docs } from '../../../src/docs/Docs'

const STATS = [
    { what: 'Width', description: 'from outside', value: 5000, unit: 'mm' },
    { what: 'Depth', description: 'from outside', value: 8000, unit: 'mm' },
    { what: 'Height', description: '~ maximum height', value: 6500, unit: 'mm' },
    { what: 'Gutter height max', description: '', value: 3200, unit: 'mm' },
    { what: 'Gutter height min', description: '', value: 3200, unit: 'mm' },
    { what: 'Number of levels', description: 'including groundfloor', value: 2, unit: '#' },
]

const mm = (pt:number) => pt * 25.4 / 72

function makeDocs()
{
    return new Docs(null, {
        runner: { getActiveScope: () => ({}) },
        calc: { metrics: () => ({}) },
    } as any)
}

/** The table on an A4 page as the spec sheet places it, `width` of the content area wide */
async function draw(width:number, options?:any)
{
    const doc = makeDocs().create('d')
    doc.page('p').table(STATS, { fontsize: 6, ...options }).width(width).height(0.3).position(0, 0.2)
    const table = (doc as any)._pages[0]._containers[0]
    const svg:string = (await doc.toSVGPages())[0].svg
    return {
        svg,
        widthMm: table._widthMm() as number,
        drawnMm: table._metrics().width as number,
        cells: [...svg.matchAll(/<text class="cell"[^>]*>([^<]*)<\/text>/g)].map(m => m[1]),
        sizes: [...new Set([...svg.matchAll(/<text class="cell"[^>]*font-size="([\d.]+)"/g)].map(m => Number(m[1])))],
    }
}

describe('a table too narrow for its text', () =>
{
    it('keeps a value that just fits whole (the spec sheet: a quarter of an A4 page)', async () =>
    {
        const { cells } = await draw(0.25)

        expect(cells.some(c => c.includes('…'))).toBe(false)
        expect(cells).toEqual(expect.arrayContaining(['5000', '8000', '6500', '3200', 'including groundfloor']))
    })

    it('writes its text smaller until every column fits, and cuts off nothing', async () =>
    {
        const { cells, sizes, widthMm, drawnMm } = await draw(0.12)

        expect(cells.some(c => c.includes('…'))).toBe(false)
        expect(cells).toEqual(expect.arrayContaining(['5000', 'Gutter height max', 'including groundfloor']))
        expect(sizes).toHaveLength(1)
        expect(sizes[0]).toBeLessThan(mm(6))
        expect(drawnMm).toBeLessThanOrEqual(widthMm + 1e-6)
    })

    it('keeps the size it was given when it fits', async () =>
    {
        const { sizes } = await draw(0.5)

        expect(sizes.map(s => +s.toFixed(3))).toEqual([+mm(6).toFixed(3)])
    })
})
