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

    it('goes to one line a row when it would not fit, or when asked', async () =>
    {
        const list = () =>
        {
            const t = new CalcTable(Array.from({ length: 30 }, (_, i) => ({ label: String.fromCharCode(65 + (i % 26)), part: `Part ${i}`, product: 'SLS stud, C24', qty: 1 })) as any)
            return t.style({ columns: { label: { badge: true, label: '' }, part: { under: 'product', bold: true } } })
        }
        const rowsY = (svg:string) => [...svg.matchAll(/<text class="cell under"[^>]* y="([\d.]+)"/g)].map(m => +m[1])
        const partsY = (svg:string) => [...svg.matchAll(/<text class="cell"[^>]* y="([\d.]+)"[^>]*font-weight="bold"/g)].map(m => +m[1])
        // 30 rows of two lines do not fit an A4 page: one line each, the product in a column of its own after the name
        const auto = await svgOf('list', {}, { list: list() })
        rowsY(auto).slice(0, 3).forEach((y, i) => expect(Math.abs(y - partsY(auto)[i]!)).toBeLessThan(0.5))
        const x = (svg:string, cls:string) => +svg.match(new RegExp(`<text class="${cls}" x="([\\d.]+)"[^>]*font-weight="bold"|<text class="${cls}" x="([\\d.]+)"`))!.slice(1).find(Boolean)!
        expect(x(auto, 'cell under')).toBeGreaterThan(x(auto, 'cell'))
        const radius = (svg:string) => +svg.match(/<circle[^>]* r="([\d.]+)"/)![1]
        // few rows fit: as they were, unless asked
        const few = new CalcTable([{ label: 'A', part: 'Stud', product: 'SLS', qty: 2 }] as any)
        few.style({ columns: { label: { badge: true, label: '' }, part: { under: 'product', bold: true } } })
        const fit = await svgOf('few', {}, { few })
        expect(rowsY(fit)[0]).toBeGreaterThan(partsY(fit)[0]!)
        // asked not to: two lines, and too high for the page that way, smaller (a smaller badge too)
        const two = await svgOf('list', { compact: false }, { list: list() })
        expect(rowsY(two)[0]).toBeGreaterThan(partsY(two)[0]!)
        expect(radius(two)).toBeLessThan(radius(fit))
        const asked = await svgOf('few', { compact: true }, { few })
        expect(Math.abs(rowsY(asked)[0]! - partsY(asked)[0]!)).toBeLessThan(0.5)
    })

    it('gets smaller text when it is still too high for its room, down to a smallest that reads', async () =>
    {
        const sizeOf = (svg:string) => Math.min(...[...svg.matchAll(/<text class="cell"[^>]*font-size="([\d.]+)"/g)].map(m => +m[1]))
        const rows = (n:number) => Array.from({ length: n }, (_, i) => ({ part: `Part ${i}`, qty: i }))
        const normal = sizeOf(await svgOf(rows(5)))
        const many = sizeOf(await svgOf(rows(60)))
        expect(many).toBeLessThan(normal)
        // far too many rows to fit even at the smallest text: it stays as it was, and says so
        const warned:Array<string> = []
        const warn = console.warn
        console.warn = (m:any) => { warned.push(String(m)) }
        const tooMany = sizeOf(await svgOf(rows(400))).valueOf()
        console.warn = warn
        expect(tooMany).toBeGreaterThanOrEqual(1.6 - 1e-6)
        expect(tooMany).toBe(normal)
        expect(warned.some(m => /at its smallest text/.test(m))).toBe(true)
    })

    it('makes the page warn when containers overlap, unless one allows it', async () =>
    {
        const warned:Array<string> = []
        const warn = console.warn
        console.warn = (m:any) => { warned.push(String(m)) }
        const doc = makeDocs().create('d')
        const page = doc.page('p')
        page.table(ROWS).position(0, 1).width(0.6)
        page.table(ROWS).position(0, 1).width(0.6)
        await doc.toSVGPages()
        const overlap = warned.filter(m => /overlap/.test(m))
        warned.length = 0
        const allowed = makeDocs().create('d')
        const p2 = allowed.page('p')
        p2.table(ROWS).position(0, 1).width(0.6)
        p2.table(ROWS).position(0, 1).width(0.6).allowOverlap()
        await allowed.toSVGPages()
        console.warn = warn
        expect(overlap).toHaveLength(1)
        expect(warned.filter(m => /overlap/.test(m))).toHaveLength(0)
    })

    it('writes a column on more lines when told to wrap it, and makes its row higher', async () =>
    {
        const sizes = Array.from({ length: 12 }, (_, i) => `38×235×${2000 + i * 111}`).join(', ')
        const t = new CalcTable([{ part: 'Stud', size: sizes, qty: 12 }, { part: 'Plate', size: '38×235×3000', qty: 2 }] as any)
        t.style({ columns: { size: { wrap: true, small: true } } })
        const svg = await svgOf('t', { width: 0.3 }, { t })
        const cells = [...svg.matchAll(/<text class="cell"[^>]* y="([\d.]+)"[^>]*>([^<]*)<\/text>/g)].map(m => ({ y: +m[1], text: m[2] }))
        const plateY = cells.find(c => c.text === 'Plate')!.y
        const sizeLines = cells.filter(c => c.text.includes('38×235×') && c.y < plateY - 1)
        expect(sizeLines.length).toBeGreaterThan(1)
        // every size is there, none cut off
        expect(sizeLines.map(c => c.text).join(' ').split(/,\s*/).map(t => t.trim())).toEqual(sizes.split(', '))
        // the next row starts under the last of its lines
        const plate = cells.find(c => c.text === 'Plate')!
        expect(plate.y).toBeGreaterThan(Math.max(...sizeLines.map(c => c.y)))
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
