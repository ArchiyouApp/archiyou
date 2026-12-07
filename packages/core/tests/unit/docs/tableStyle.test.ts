/** How a table looks on a page: the presets (clean, grid, plain), a title and caption, the columns,
 *  the lines, and what a Calc table's own style says (a part list's badges and second lines). */
import { describe, expect, it } from 'vitest'

import { Docs } from '../../../src/docs/Docs'
import { Table as CalcTable } from '../../../src/calc/Table'

const ROWS = [
    { part: 'top', qty: 1, length: 3000 },
    { part: 'leg', qty: 4, length: 750 },
    { part: 'rail', qty: 2, length: 600 },
]

function makeDocs(tables:Record<string, CalcTable> = {})
{
    return new Docs(null, {
        runner: { getActiveScope: () => ({}) },
        calc: { metrics: () => ({}), tables: () => Object.keys(tables), db: { table: (name:string) => tables[name] } },
    } as any)
}

async function svgOf(rowsOrName:any, options?:any, tables:Record<string, CalcTable> = {}):Promise<string>
{
    const doc = makeDocs(tables).create('d')
    doc.page('p').table(rowsOrName, options)
    return (await doc.toSVGPages())[0].svg
}

const texts = (svg:string, cls:string) => [...svg.matchAll(new RegExp(`<text class="${cls}"[^>]*>([^<]*)</text>`, 'g'))].map(m => m[1])
const lines = (svg:string) => [...svg.matchAll(/<line x1="([\d.-]+)" y1="([\d.-]+)" x2="([\d.-]+)" y2="([\d.-]+)" stroke="([^"]+)"/g)]
    .map(m => ({ x1: +m[1], y1: +m[2], x2: +m[3], y2: +m[4], stroke: m[5] }))
const vertical = (svg:string) => lines(svg).filter(l => l.x1 === l.x2)
const horizontal = (svg:string) => lines(svg).filter(l => l.y1 === l.y2)

describe('a table on a page', () =>
{
    it('is clean by default: lines between the rows only, a header in capitals, numbers to the right', async () =>
    {
        const svg = await svgOf(ROWS)
        expect(svg).toContain('table-clean')
        expect(texts(svg, 'head')).toEqual(['PART', 'QTY', 'LENGTH'])
        expect(vertical(svg)).toEqual([])
        // above and below, under the header, and between the three rows
        expect(horizontal(svg)).toHaveLength(5)
        expect(svg).toMatch(/<text class="cell"[^>]*text-anchor="end"[^>]*>4<\/text>/)
        expect(svg).not.toMatch(/<text class="cell"[^>]*text-anchor="end"[^>]*>leg<\/text>/)
    })

    it('boxes every cell in grid, as tables were, and draws no lines in plain', async () =>
    {
        const grid = await svgOf(ROWS, { style: 'grid' })
        expect(texts(grid, 'head')).toEqual(['part', 'qty', 'length'])
        expect(grid).toContain('fill="#eeeeee"')
        expect(vertical(grid).length).toBe(4) // two between the columns, two sides
        const plain = await svgOf(ROWS, { style: 'plain' })
        expect(lines(plain)).toEqual([])
    })

    it('has a title above it and a caption under it', async () =>
    {
        const svg = await svgOf(ROWS, { title: 'Cut list', caption: { text: '3 parts', align: 'left' } })
        expect(texts(svg, 'table-title')).toEqual(['Cut list'])
        expect(texts(svg, 'table-caption')).toEqual(['3 parts'])
        const y = (cls:string) => Number(svg.match(new RegExp(`<text class="${cls}"[^>]* y="([\\d.]+)"`))![1])
        expect(y('table-title')).toBeLessThan(y('head'))
        expect(y('table-caption')).toBeGreaterThan(Math.max(...horizontal(svg).map(l => l.y1)))
    })

    it('shows the columns asked for, in that order, with their own labels and widths', async () =>
    {
        const picked = await svgOf(ROWS, { style: 'grid', columns: ['length', 'part'] })
        expect(texts(picked, 'head')).toEqual(['length', 'part'])
        const styled = await svgOf(ROWS, { style: 'grid', columns: { qty: { label: 'Pieces', width: '30mm' } } })
        expect(texts(styled, 'head')).toEqual(['part', 'Pieces', 'length'])
        const xs = vertical(styled).map(l => l.x1).sort((a, b) => a - b)
        expect(xs[2]! - xs[1]!).toBeCloseTo(30, 1)
    })

    it('takes the lines it is given: which, and in what colour', async () =>
    {
        const svg = await svgOf(ROWS, { borders: { vertical: true, verticalColor: '#ff0000', horizontal: false } })
        expect(vertical(svg).map(l => l.stroke)).toEqual(['#ff0000', '#ff0000', '#1d1d1f', '#1d1d1f'])
        expect(horizontal(svg)).toHaveLength(3) // the outside and under the header, none between the rows
        expect(lines(await svgOf(ROWS, { borders: false }))).toEqual([])
    })

    it('colours every other row, and leaves out the header or the totals when asked', async () =>
    {
        expect(await svgOf(ROWS, { zebra: '#f5f5f7' })).toContain('fill="#f5f5f7"')
        expect(texts(await svgOf(ROWS, { header: false }), 'head')).toEqual([])
        const footer = [{ values: { part: 'Total', qty: 7 }, bold: true }]
        expect(texts(await svgOf(ROWS, { footer }), 'cell footer')).toContain('Total')
        expect(texts(await svgOf(ROWS, { footer: false }), 'cell footer')).toEqual([])
    })

    it('draws what a Calc table says of itself: badges, a second line, its caption', async () =>
    {
        const list = new CalcTable([
            { label: 'A', part: 'Stud', product: 'SLS stud, C24', qty: 6 },
            { label: 'B', part: 'Plate', product: 'SLS stud, C24', qty: 2 },
        ] as any)
        list.style({ columns: { label: { badge: true, label: '' }, part: { under: 'product', bold: true } }, caption: '2 parts, 8 pieces' })
        const svg = await svgOf('list', {}, { list })
        expect(texts(svg, 'head')).toEqual(['', 'PART', 'QTY'])
        expect(svg.match(/<circle/g)).toHaveLength(2)
        expect(texts(svg, 'cell badge')).toEqual(['A', 'B'])
        expect(texts(svg, 'cell under')).toEqual(['SLS stud, C24', 'SLS stud, C24'])
        expect(texts(svg, 'table-caption')).toEqual(['2 parts, 8 pieces'])
        // the page's options go over it
        const own = await svgOf('list', { caption: 'mine', columns: { part: { under: undefined } } }, { list })
        expect(texts(own, 'table-caption')).toEqual(['mine'])
    })
})
