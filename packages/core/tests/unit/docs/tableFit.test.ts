/** A table narrower than its text: the text gets smaller until every column fits, and no cell
 *  is cut off. The case it came from: ur_house_sketch's spec sheet, where 5000 became "50…". */
import { describe, expect, it } from 'vitest'

import { Docs } from '../../../src/docs/Docs'
import { block, growColumns, linesOf, measureCell, textWidth } from '../../../src/docs/tableLayout'
import { readFileSync } from 'node:fs'
import { FONT_WIDTHS_FILE, fontWidthsSource } from '../../../scripts/generate-font-widths'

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

/** The part list of ur_floor_foundation: one long text and two long lists of sizes */
const PARTS = [
    { label: 'A', part: 'Beam center, Beam back, Beam front', product: 'SLS stud 38x235', size: '38 × 235 × 3772', qty: 9 },
    { label: 'B', part: 'Insulation', product: 'Flexible wood fiber insulation board (houtwol) 240 mm', size: '235×237×3772, 3× 235×294×3772, 2× 235×313×3772, 235×332×3772, 235×351×3772', qty: 8 },
    { label: 'C', part: 'Boards', product: 'OSB/3 board 18 mm', size: '18×340×760, 18×340×2240, 18×560×1220, 18×1120×1220, 18×1220×1320, 18×1220×1680, 18×1220×1880, 18×1220×2440', qty: 8 },
    { label: '', part: 'Rim beams laminated every 400 mm, 3 per span beam end, 4 per pile head', product: 'Wood screw', size: '', qty: '156 pcs' },
]
const LOOK = {
    label: { badge: true, label: '' }, part: { under: 'product', bold: true, wrap: true }, size: { small: true, wrap: true },
    qty: { align: 'right' }, product: { wrap: 'words' },
}

describe('a part list with long texts', () =>
{
    const drawParts = async (width:number, height:number) =>
    {
        const doc = makeDocs().create('d')
        doc.page('p').table(PARTS, { columns: LOOK } as any).width(width).height(height).position(0, 1)
        const table = (doc as any)._pages[0]._containers[0]
        const svg:string = (await doc.toSVGPages())[0].svg
        const texts = (cls:string) => [...svg.matchAll(new RegExp(`<text class="${cls}"[^>]*>([^<]*)</text>`, 'g'))].map(m => m[1])
        return { m: table._metrics(), cells: texts('cell'), under: texts('cell under') }
    }

    it('puts a long part on two lines instead of making all text smaller, and the sizes beside each other', async () =>
    {
        const { m, cells, under } = await drawParts(0.5, 0.9)

        expect(m.scale).toBe(1)
        expect(m.compact).toBe(false)
        expect(cells).toEqual(expect.arrayContaining(['Rim beams laminated every 400 mm,', '3 per span beam end, 4 per pile head']))
        // eight sizes of the boards on fewer lines than eight
        expect(cells.filter(c => c.startsWith('18×')).length).toBeLessThanOrEqual(4)
        expect([...cells, ...under].some(c => c.includes('…'))).toBe(false)
    })

    it('every line fits in its column', async () =>
    {
        const widths = [0.25, 0.35, 0.5, 0.9]
        const drawn = await Promise.all(widths.map(w => drawParts(w, 0.9)))

        drawn.forEach(({ m }) =>
        {
            expect(m.width).toBeLessThanOrEqual(m.colXs[m.colXs.length - 1] + m.colWs[m.colWs.length - 1] + 1e-6)
            m.blocks.forEach((row:any) => row.forEach((cell:any, i:number) => cell.filter(() => !m.shown[i].badge).forEach((b:any, k:number) =>
                linesOf(b, m.inner[i]).forEach(line =>
                    expect(textWidth(line, m.shown[i].bold && k === 0) * b.size).toBeLessThanOrEqual(m.inner[i] + 1e-6)))))
        })
    })
})

describe('table layout', () =>
{
    it('measures text as the font of the document does', () =>
    {
        expect(readFileSync(FONT_WIDTHS_FILE, 'utf8')).toBe(fontWidthsSource())
        // narrow and wide characters, and bold wider than regular
        expect(textWidth('iiii')).toBeLessThan(textWidth('mmmm') / 2)
        expect(textWidth('Ring beam', true)).toBeGreaterThan(textWidth('Ring beam'))
    })

    it('knows from which width on a cell takes fewer lines', () =>
    {
        const b = block('100x200, 100x300, 100x400, 100x500', { wrap: true })
        const levels = measureCell([b])

        // (the last, without its comma, fits beside another a little earlier: three lines)
        expect(levels.map(l => linesOf(b, l.width).length)).toEqual([4, 3, 2, 1])
        // just under it, it takes one line more
        levels.slice(1).forEach((l, i) => expect(linesOf(b, l.width - 1e-3).length).toBe(linesOf(b, levels[i]!.width).length))
    })

    it('widens two columns together when both keep a row high', () =>
    {
        const cell = () => measureCell([block('aaaa, bbbb', { wrap: true })])
        const cells = [cell(), cell()]
        const start = cells.map(levels => levels[0]!.width)
        const whole = cells.map(levels => levels[1]!.width)
        const cost = whole.reduce((s, w, i) => s + w - start[i]!, 0)

        expect(growColumns([cells], start, [false, false], cost, 1.3)).toEqual(whole)
        // one of the two alone saves nothing, so nothing is spent
        expect(growColumns([cells], start, [false, false], cost * 0.9, 1.3)).toEqual(start)
    })
})
