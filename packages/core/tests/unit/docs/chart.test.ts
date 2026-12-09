/** Charts on a page: line, bar (side by side, stacked, horizontal), scatter and pie, from a spec,
 *  from rows, or from a Calc table; their legend, numbers in the user's language, and a PDF. */
import { describe, expect, it } from 'vitest'

import { Docs } from '../../../src/docs/Docs'
import { Table as CalcTable } from '../../../src/calc/Table'
import { niceTicks, formatChartNumber, pieSlices, chartHeight, textWidth } from '../../../src/docs/chart/draw'
import { chartFromRows } from '../../../src/docs/chart/spec'

function makeDocs(tables:Record<string, CalcTable> = {})
{
    return new Docs(null, {
        runner: { getActiveScope: () => ({}) },
        calc: { metrics: () => ({}), tables: () => Object.keys(tables), db: { table: (name:string) => tables[name] } },
    } as any)
}

async function svgOf(input:any, options?:any, tables:Record<string, CalcTable> = {}):Promise<string>
{
    const doc = makeDocs(tables).create('d')
    doc.page('p').chart(input, options)
    return (await doc.toSVGPages())[0].svg
}

const count = (svg:string, cls:string) => (svg.match(new RegExp(`class="${cls}"`, 'g')) ?? []).length
const texts = (svg:string) => [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(m => m[1])
const legend = (svg:string) => [...svg.matchAll(/<g class="chart-legend">.*?<text [^>]*>([^<]*)<\/text>/g)].map(m => m[1])
const titles = (svg:string, cls:string) => [...svg.matchAll(new RegExp(`class="${cls}"[^>]*><title>([^<]*)</title>`, 'g'))].map(m => m[1])

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr']

describe('ticks and numbers', () =>
{
    it('takes round steps that cover the values', () =>
    {
        expect(niceTicks(0, 604)).toEqual([0, 200, 400, 600, 800])
        expect(niceTicks(-12.3, 31)).toEqual([-20, -10, 0, 10, 20, 30, 40])
        expect(niceTicks(18.2, 19.1)).toEqual([18.2, 18.4, 18.6, 18.8, 19, 19.2])
        expect(niceTicks(0, 0)).toHaveLength(2) // all zero: still an axis
    })

    it('measures text by the widths of the documents\' font', () =>
    {
        expect(textWidth('WWW', 10)).toBeCloseTo(29.46, 2)
        expect(textWidth('iii', 10)).toBeLessThan(textWidth('mmm', 10) / 3)
        expect(textWidth('°C', 10)).toBeGreaterThan(textWidth('C', 10))
    })

    it('writes numbers in the locale, without a sign on what rounds to zero', () =>
    {
        expect(formatChartNumber(1234.5, 1)).toBe('1,234.5')
        expect(formatChartNumber(1234.5, 1, 'nl-NL')).toBe('1.234,5')
        expect(formatChartNumber(-0.04, 1)).toBe('0.0')
    })
})

describe('a line chart', () =>
{
    const spec = { type: 'line', x: [0, 1, 2, 3], unit: '°C', series: [
        { name: 'indoor', values: [20, 21, null, 22] },
        { name: 'outdoor', values: [12, 15, 19, 16], dashed: true },
    ] }

    it('draws a line per series, broken where a value is missing, dashed where asked', async () =>
    {
        const svg = await svgOf(spec)
        expect(count(svg, 'chart-line')).toBe(2)
        const [indoor, outdoor] = [...svg.matchAll(/class="chart-line" d="([^"]*)"([^>]*)>/g)]
        expect(indoor[1].match(/M/g)).toHaveLength(2) // a gap at the missing value
        expect(outdoor[2]).toContain('stroke-dasharray')
        expect(svg).toContain('#257de0') // the palette, in order
        expect(svg).toContain('#f47230')
    })

    it('has a legend from two series on, and the unit above the axis', async () =>
    {
        expect(legend(await svgOf(spec))).toEqual(['indoor', 'outdoor'])
        const one = await svgOf({ ...spec, series: [spec.series[0]] })
        expect(legend(one)).toEqual([])
        expect(texts(one)).toContain('°C')
    })

    it('puts names on the x axis when x has names', async () =>
    {
        const svg = await svgOf({ type: 'line', x: MONTHS, series: [{ name: 'heating', values: [120, 90, 60, 20] }] })
        expect(texts(svg)).toEqual(expect.arrayContaining(MONTHS))
    })
})

describe('a bar chart', () =>
{
    const spec = { type: 'bar', categories: ['as drawn', 'insulated', 'shaded'], unit: 'kWh', series: [
        { name: 'heating', values: [604, 130, 140] },
        { name: 'cooling', values: [20, 45, 0] },
    ] }

    it('draws a bar per category per series, side by side, none for a zero', async () =>
    {
        const svg = await svgOf(spec)
        expect(count(svg, 'chart-bar')).toBe(5)
        expect(titles(svg, 'chart-bar')).toContain('heating, as drawn: 604 kWh')
        expect(texts(svg)).toEqual(expect.arrayContaining(['as drawn', 'insulated', 'shaded']))
    })

    it('stacks with a seam, positive up and negative down, rounding only the outer end', async () =>
    {
        const svg = await svgOf({ type: 'bar', stacked: true, categories: ['Jan'], series: [
            { name: 'sun', values: [30] }, { name: 'gains', values: [20] }, { name: 'walls', values: [-60] } ] })
        const bars = [...svg.matchAll(/class="chart-bar" d="([^"]*)"[^>]*stroke="#ffffff"/g)].map(m => m[1])
        expect(bars).toHaveLength(3)
        expect(bars[0]).not.toContain('Q') // sun: under gains, square
        expect(bars[1]).toContain('Q') // gains: the top
        expect(bars[2]).toContain('Q') // walls: the bottom
    })

    it('lies down with horizontal, its height from its rows', async () =>
    {
        const rows = (n:number) => ({ type: 'bar', horizontal: true, unit: 'kWh', categories: Array.from({ length: n }, (_, i) => `flow ${i}`),
                                       series: [{ name: 'a', values: Array.from({ length: n }, (_, i) => i - 3) }, { name: 'b', values: Array.from({ length: n }, () => 1) }] }) as any
        expect(chartHeight(rows(10), 170)).toBeGreaterThan(chartHeight(rows(4), 170))
        const svg = await svgOf(rows(4))
        expect(count(svg, 'chart-bar')).toBe(7) // one value is 0
        expect(texts(svg)).toEqual(expect.arrayContaining(['flow 0', 'flow 3', 'kWh']))
    })
})

describe('a scatter chart', () =>
{
    it('draws its points with labels, and the threshold dashed', async () =>
    {
        const svg = await svgOf({ type: 'scatter', xUnit: 'kWh', yUnit: 'h', threshold: { y: 50, name: 'limit' }, points: [
            { x: 604, y: 80, label: 'as drawn' }, { x: 130, y: 20, label: 'insulated' }, { x: 140, y: 0 } ] })
        expect(count(svg, 'chart-point')).toBe(3)
        expect(texts(svg)).toEqual(expect.arrayContaining(['as drawn', 'insulated', 'limit', 'kWh', 'h']))
        expect(svg).toMatch(/stroke="#ec4647" stroke-width="0.3" stroke-dasharray/)
        expect(titles(svg, 'chart-point')[0]).toBe('as drawn, 604 kWh, 80 h')
    })

    it('keeps a label off the threshold line', async () =>
    {
        const svg = await svgOf({ type: 'scatter', threshold: { y: 50 }, points: [{ x: 0, y: 0 }, { x: 10, y: 100 }, { x: 5, y: 50.5, label: 'near' }] })
        const lineY = +svg.match(/<line x1="[\d.]+" y1="([\d.]+)"[^>]*stroke="#ec4647"/)![1]
        const labelY = +svg.match(/<text x="[\d.]+" y="([\d.]+)"[^>]*>near</)![1]
        expect(labelY).toBeLessThan(lineY) // the point is above the line: so is its label, whole
    })
})

describe('a pie chart', () =>
{
    it('draws a slice per part, with its share in the legend', async () =>
    {
        const svg = await svgOf({ type: 'pie', unit: 'W/K', slices: [{ name: 'walls', value: 75 }, { name: 'roof', value: 25 }] })
        expect(count(svg, 'chart-slice')).toBe(2)
        expect(texts(svg)).toEqual(expect.arrayContaining(['walls', '75 W/K', '75%', 'roof', '25%']))
    })

    it('joins the smallest parts as other, and keeps each part its colour', () =>
    {
        const slices = pieSlices({ type: 'pie', slices: ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name, i) => ({ name, value: [5, 50, 1, 40, 30, 2, 20][i], color: `#${i}` })) })
        expect(slices.map(s => s.name)).toEqual(['b', 'd', 'e', 'g', 'other'])
        expect(slices.map(s => s.color).slice(0, 4)).toEqual(['#1', '#3', '#4', '#6'])
        expect(slices[4].value).toBe(8)
    })

    it('is a whole circle with one part', async () =>
    {
        const svg = await svgOf({ type: 'pie', slices: [{ name: 'all', value: 3 }] })
        expect(svg).toMatch(/<circle class="chart-slice"/)
    })
})

describe('a chart from a table', () =>
{
    const ROWS = [
        { month: 'Jan', heating: 120, cooling: 0 },
        { month: 'Feb', heating: 90, cooling: 0 },
        { month: 'Jul', heating: 0, cooling: 45 },
    ]

    it('shows every column with numbers against the first with text, by default as bars', () =>
    {
        expect(chartFromRows(ROWS)).toEqual({ type: 'bar', categories: ['Jan', 'Feb', 'Jul'], unit: undefined, stacked: undefined, horizontal: undefined,
            series: [{ name: 'heating', values: [120, 90, 0] }, { name: 'cooling', values: [0, 0, 45] }] })
        expect(chartFromRows(ROWS, { type: 'pie', y: 'heating' })).toMatchObject({ slices: [{ name: 'Jan', value: 120 }, { name: 'Feb', value: 90 }, { name: 'Jul', value: 0 }] })
        expect(chartFromRows([{ name: 'a', kwh: 1, h: 2 }], { type: 'scatter' })).toMatchObject({ xUnit: 'kwh', yUnit: 'h', points: [{ x: 1, y: 2, label: 'a' }] })
    })

    it('reads a Calc table by name, with the columns asked for', async () =>
    {
        const svg = await svgOf('energy', { type: 'line', x: 'month', y: ['heating'], unit: 'kWh', title: 'Heating' }, { energy: new CalcTable(ROWS as any) })
        expect(count(svg, 'chart-line')).toBe(1)
        expect(texts(svg)).toEqual(expect.arrayContaining(['Heating', 'kWh', 'Jan', 'Jul']))
    })

    it('says what is wrong', async () =>
    {
        await expect(svgOf(ROWS, { y: 'gas' })).rejects.toThrow(/no column 'gas'.*month, heating, cooling/)
        expect(() => makeDocs().create('d').page('p').chart({ type: 'area' } as any)).toThrow(/unknown type 'area'/)
        expect(() => makeDocs().create('d').page('p').chart({ type: 'bar', categories: ['a'], series: [{ name: 's', values: [1, 2] }] })).toThrow(/as many values/)
        expect(() => makeDocs().create('d').page('p').chart('nope')).toThrow(/No such table: 'nope'/)
    })
})

describe('a chart in a document', () =>
{
    it('gives its spec as data, with a title and caption, the size asked for', async () =>
    {
        const doc = makeDocs().create('d')
        doc.page('p').chart({ type: 'bar', categories: ['A'], series: [{ name: 's', values: [1] }] },
            { title: 'Heating', caption: 'Per year, with the reference heat pump', height: '60mm' })
        const svg = (await doc.toSVGPages())[0].svg
        expect(texts(svg)).toEqual(expect.arrayContaining(['Heating', 'Per year, with the reference heat pump']))
        const data = await doc.toData(undefined)
        const chart = data.pages[0].containers[0]
        expect(chart.type).toBe('chart')
        expect(chart.content.data).toMatchObject({ type: 'bar', categories: ['A'] })
        expect(chart.content.settings).toMatchObject({ title: 'Heating' })
    })

    it('exports to PDF', async () =>
    {
        const docs = makeDocs()
        docs.create('report').page('p')
            .chart({ type: 'line', x: [0, 1, 2], series: [{ name: 'a', values: [1, 3, 2] }, { name: 'b', values: [2, 1, 0] }] }, { title: 'Lines' })
            .chart({ type: 'pie', slices: [{ name: 'walls', value: 3 }, { name: 'roof', value: 1 }] }).position(0, 0.4)
        const pdf = await docs.toPDF('report') as ArrayBuffer
        expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe('%PDF-')
    }, 60000)
})
