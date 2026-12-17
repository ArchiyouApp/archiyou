/** Greek and symbols in a PDF: Outfit has none, so runs of them go to InterSymbols. */
import { describe, expect, it } from 'vitest'
import { JSDOM } from 'jsdom'

import { Modeler } from '../../../src/modeler/Modeler'
import { Annotator } from '../../../src/annotator/Annotator'
import { Docs } from '../../../src/docs/Docs'
import { routeSymbolGlyphs, symbolRuns, isSymbolChar, SYMBOL_FONT_FAMILY } from '../../../src/docs/symbolFont'
import type { ArchiyouModules } from '../../../src/types'
import { InterSymbolsByteString } from '../../../assets/fonts/InterSymbols'

const svg = (body:string) => new (new JSDOM('').window.DOMParser)()
    .parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`, 'image/svg+xml').documentElement

describe('which characters go to the symbol font', () =>
{
    it('Greek, ≤ √ and the like, not Latin, digits or what Outfit has', () =>
    {
        for(const ch of 'φγψμΔσλ≤≥√∞₀₁⌀') expect(isSymbolChar(ch), ch).toBe(true)
        for(const ch of 'AzM019 .,/·×±²³°') expect(isSymbolChar(ch), ch).toBe(false)
        expect(symbolRuns('φ = 1/200, γM ψ₀')).toEqual([['φ', true], [' = 1/200, ', false], ['γ', true], ['M ', false], ['ψ₀', true]])
    })
})

describe('the SVG before it goes to svg2pdf', () =>
{
    it('puts each run of symbols in a tspan of its own, the rest where it was', () =>
    {
        const root = svg('<text x="1" y="2" font-family="Outfit" text-anchor="middle">γM 1.3, φ = 1/200</text><text>plain</text>')
        expect(routeSymbolGlyphs(root)).toBe(2)
        const [t, plain] = Array.from(root.querySelectorAll('text')) as Element[]
        expect(t.textContent).toBe('γM 1.3, φ = 1/200')
        expect(Array.from(t.childNodes).map(n => (n.nodeType === 1 ? `<${(n as Element).getAttribute('font-family')}>${n.textContent}` : n.textContent)))
            .toEqual([`<${SYMBOL_FONT_FAMILY}>γ`, 'M 1.3, ', `<${SYMBOL_FONT_FAMILY}>φ`, ' = 1/200'])
        expect(t.getAttribute('text-anchor')).toBe('middle')
        expect(plain.childNodes).toHaveLength(1)
    })

    it('reaches into tspans, and leaves text outside text elements alone', () =>
    {
        const root = svg('<text><tspan x="0" dy="1em">μ1 0.8</tspan><tspan x="0" dy="1em">ok</tspan></text><title>φ</title>')
        expect(routeSymbolGlyphs(root)).toBe(1)
        // a line's runs beside each other, the first with the line's position
        const spans = Array.from(root.querySelectorAll('tspan')) as Element[]
        expect(spans.map(s => [s.textContent, s.getAttribute('font-family'), s.getAttribute('dy')]))
            .toEqual([['μ', SYMBOL_FONT_FAMILY, '1em'], ['1 0.8', null, null], ['ok', null, '1em']])
        expect(spans[0].getAttribute('x')).toBe('0')
        expect(root.querySelector('title')!.textContent).toBe('φ')
    })

    it('keeps the style of a line on each of its runs', () =>
    {
        const root = svg('<text><tspan x="0" dy="2" style="fill:red">Дом 1 этаж</tspan></text>')
        expect(routeSymbolGlyphs(root)).toBe(2)
        const spans = Array.from(root.querySelectorAll('tspan')) as Element[]
        expect(spans.map(s => s.textContent)).toEqual(['Дом', ' 1 ', 'этаж'])
        expect(spans[0].getAttribute('style')).toBe(`fill:red;font-family:${SYMBOL_FONT_FAMILY}`)
        expect(spans[1].getAttribute('style')).toBe('fill:red')
        expect(spans.slice(1).every(s => !s.hasAttribute('dy') && !s.hasAttribute('x'))).toBe(true)
    })
})

describe('a PDF with Greek in it', () =>
{
    it('embeds the symbol font and writes the symbols with it', async () =>
    {
        const modeler = new Modeler()
        await modeler.load()
        const annotator = new Annotator()
        const modules = { modeler, annotator } as unknown as ArchiyouModules
        modeler.setArchiyou(modules)
        annotator.setArchiyou(modules)
        const doc = new Docs(null, { runner: { getActiveScope: () => ({}) }, calc: { metrics: () => ({}) }, annotator, modeler } as any)
        doc.create('sheet').page('main').text('φ = 1/200, γM 1.3, ψ₀ ≤ 0.7').top(0)

        const pdf = Buffer.from(await doc.toPDF('sheet') as ArrayBuffer).toString('latin1')
        const fonts = [...pdf.matchAll(/\/BaseFont \/([^\s/]+)/g)].map(m => m[1])
        expect(fonts.some(f => /Outfit/.test(f))).toBe(true)
        expect(fonts.some(f => /Inter/.test(f))).toBe(true)
    }, 60000)

    it('draws the diameter sign, which Inter has not got, as its ø', async () =>
    {
        const { jsPDF } = await import('jspdf')
        const pdf:any = new jsPDF({ unit: 'pt' })
        pdf.addFileToVFS('s.ttf', InterSymbolsByteString)
        pdf.addFont('s.ttf', 'S', 'normal')
        pdf.setFont('S', 'normal')
        expect(pdf.getStringUnitWidth('⌀')).toBeCloseTo(1228 / 2048, 3) // Inter's ø
        // one it has not got takes the width of its empty box instead
        expect(pdf.getStringUnitWidth('≡')).not.toBeCloseTo(1228 / 2048, 3)
    })

    it('leaves the symbol font out of a PDF that does not need it', async () =>
    {
        const modeler = new Modeler()
        await modeler.load()
        const annotator = new Annotator()
        const modules = { modeler, annotator } as unknown as ArchiyouModules
        modeler.setArchiyou(modules)
        annotator.setArchiyou(modules)
        const doc = new Docs(null, { runner: { getActiveScope: () => ({}) }, calc: { metrics: () => ({}) }, annotator, modeler } as any)
        doc.create('sheet').page('main').text('plain text').top(0)
        const pdf = Buffer.from(await doc.toPDF('sheet') as ArrayBuffer).toString('latin1')
        expect(pdf).not.toMatch(/\/BaseFont \/[^\s/]*Inter/)
    }, 60000)
})
