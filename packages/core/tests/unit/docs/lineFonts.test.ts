/** Lines in a script Outfit has not got (Arabic, Chinese): set as a whole in a font added for it. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import '../../../src/docs/utils' // before TextArea, as the docs module loads them
import { TextArea } from '../../../src/docs/TextArea'
import { addLineFont, lineFontOf, removeLineFont, setLineFontLoader, useLineFontsFor } from '../../../src/docs/lineFonts'
import { Modeler } from '../../../src/modeler/Modeler'
import { Annotator } from '../../../src/annotator/Annotator'
import { Docs } from '../../../src/docs/Docs'
import type { ArchiyouModules } from '../../../src/types'

const FONTS = fileURLToPath(new URL('../../../assets/line-fonts/', import.meta.url))
const fromDisk = (file:string) => readFile(FONTS + file)
import { routeSymbolGlyphs } from '../../../src/docs/symbolFont'

const svg = (body:string) => new (new JSDOM('').window.DOMParser)()
    .parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`, 'image/svg+xml').documentElement

const ARABIC = { family: 'TestArabic', test: /[؀-ۿ]/u, normal: '', widthEm: 0.4 }

describe('fonts for the lines of other scripts', () =>
{
    afterEach(() => removeLineFont('TestArabic'))

    it('knows a line by a character of its script', () =>
    {
        expect(lineFontOf('سترى بالداخل')).toBeUndefined()
        addLineFont(ARABIC)
        expect(lineFontOf('مقياس 1:50 مع URBUILD')?.family).toBe('TestArabic')
        expect(lineFontOf('Scale 1:50')).toBeUndefined()
    })

    it('sets a line with one in that font as a whole, its digits and Latin too', () =>
    {
        addLineFont(ARABIC)
        const root = svg('<text><tspan x="0" dy="0">مقياس 1:50 مع URBUILD</tspan><tspan x="0" dy="2">Scale φ</tspan></text>')
        routeSymbolGlyphs(root)
        const [line, latin] = Array.from(root.querySelectorAll('text > tspan')) as Element[]
        expect(line.getAttribute('font-family')).toBe('TestArabic')
        expect(line.childNodes).toHaveLength(1)
        expect(latin.getAttribute('font-family')).toBeNull() // Outfit, its φ in the symbol font
    })

    it('wraps a line of it by the font, and starts it at the right', async () =>
    {
        const text = 'ستجد في الداخل الأبعاد الرئيسية لمنزلك'
        const outfit = new TextArea(text, {})._fitText(text, 10, 100, 100).lines
        addLineFont({ ...ARABIC, measureEm: (t) => [...t].length * 0.2 })
        expect(new TextArea(text, {})._fitText(text, 10, 100, 100).lines.length).toBeLessThan(outfit.length)
        const area:any = new TextArea(text, {})
        expect(await area._toSVGContent({}, 100, 100)).toMatch(/text-anchor="end"/)
        expect(await new TextArea(text, { align: 'left' })._toSVGContent({} as any, 100, 100)).toMatch(/text-anchor="start"/)
    })
})

describe('the fonts a document gets for the scripts in its text', () =>
{
    afterEach(async () => { setLineFontLoader(null); await useLineFontsFor('') })

    it('loads only those its text needs: Japanese by its kana, Chinese without', async () =>
    {
        const loader = vi.fn(fromDisk)
        setLineFontLoader(loader)
        expect(await useLineFontsFor('Your eco home')).toEqual([])
        expect(loader).not.toHaveBeenCalled()
        expect((await useLineFontsFor('あなたのエコホーム')).map(f => f.family)).toEqual(['NotoSansJP'])
        expect(lineFontOf('施主施工')?.family).toBe('NotoSansJP') // its Han characters too
        expect((await useLineFontsFor('您的生态住宅')).map(f => f.family)).toEqual(['NotoSansSC'])
        expect(lineFontOf('施主施工')?.family).toBe('NotoSansSC')
        expect((await useLineFontsFor('منزلك البيئي')).map(f => f.family)).toEqual(['Amiri'])
        await useLineFontsFor('あなた')
        expect(loader.mock.calls.map(c => c[0]).filter(f => f.startsWith('NotoSansJP'))).toHaveLength(2) // once
    }, 60000)

    it('draws the diameter sign in each, as its ø', async () =>
    {
        setLineFontLoader(fromDisk)
        for (const text of ['あなた', '您的', 'منزلك'])
        {
            const [font] = await useLineFontsFor(text)
            for (const bold of [false, true])
            {
                expect(font.measureEm!('⌀', bold), font.family).toBeGreaterThan(0.3)
                expect(font.measureEm!('⌀', bold), font.family).toBe(font.measureEm!('ø', bold))
            }
        }
    }, 60000)

    it('goes without a font it cannot load', async () =>
    {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        setLineFontLoader(() => Promise.reject(new Error('offline')))
        expect(await useLineFontsFor('منزلك البيئي')).toEqual([])
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Amiri.*offline/))
        warn.mockRestore()
    })

    it('writes a PDF with Japanese and Arabic in their fonts', async () =>
    {
        setLineFontLoader(fromDisk)
        const modeler = new Modeler()
        await modeler.load()
        const annotator = new Annotator()
        const modules = { modeler, annotator } as unknown as ArchiyouModules
        modeler.setArchiyou(modules)
        annotator.setArchiyou(modules)
        const doc = new Docs(null, { runner: { getActiveScope: () => ({}) }, calc: { metrics: () => ({}) }, annotator, modeler } as any)
        doc.create('sheet').page('main')
            .textarea('業者に依頼しますか、それともDIYにしますか？', { size: 12, bold: true }).width(0.6).height(0.1).position(0.1, 0.9)
            .textarea('منزلك البيئي، التصميم المبدئي', { size: 12 }).width(0.6).height(0.1).position(0.1, 0.7)
        const pdf = Buffer.from(await doc.toPDF('sheet') as ArrayBuffer).toString('latin1')
        const fonts = [...pdf.matchAll(/\/BaseFont \/([^\s/]+)/g)].map(m => m[1])
        expect(fonts.some(f => /NotoSansJP/.test(f))).toBe(true)
        expect(fonts.some(f => /Amiri/.test(f))).toBe(true)
        expect(pdf.length).toBeLessThan(400000) // only the characters used
    }, 60000)
})
