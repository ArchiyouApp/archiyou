/**
 * The texts of a script's documents in the user's language. On publish the editor reads them from
 * the documents' own data (a run without a locale: the source) and sends them as published.texts;
 * the server translates them with the rest. A run with a locale shows each container's text by its
 * key, while it is still the published text (apart from its numbers), and a table's text cells by
 * what they say.
 */
import { describe, expect, it } from 'vitest'

import { Runner } from '../../../src/runner/Runner'
import { documentTexts } from '../../../src/i18n/docTexts'
import { extractTranslatableStrings } from '../../../src/i18n/extract'

const script = (width = 5000) => `
    box(100);
    calc.table('groups', [['Foundation', 7177], ['Walls', 12039]], ['group', 'price']);
    doc.create('offer')
        .page('costs')
        .text('Cost overview')
        .text('URHOUSE ${width}x6050 - costs per group')
        .table('groups')
        .title('Costs per group')
        .caption('Prices excl. VAT');
`

async function docsOf(code: string, request: Record<string, unknown> = {})
{
    const runner = await new Runner().load()
    const result: any = await runner.execute({ script: { name: 'house', code }, outputs: ['default/docs/*/json'], ...request } as any)
    expect(result.errors ?? []).toEqual([])
    const out = result.outputs.find((o: any) => o.path?.category === 'docs')
    return out.output as Record<string, any>
}

/** The texts drawn in a document's SVG */
async function drawn(code: string, request: Record<string, unknown> = {}): Promise<string>
{
    const runner = await new Runner().load()
    const result: any = await runner.execute({ script: { name: 'house', code }, outputs: ['default/docs/offer/svg'], ...request } as any)
    expect(result.errors ?? []).toEqual([])
    return String(result.outputs.find((o: any) => o.path?.category === 'docs')?.output ?? '')
}

const NL = {
    'doc.offer.costs.text.text': 'Kostenoverzicht',
    'doc.offer.costs.text1.text': 'URHOUSE {0}x{1} - kosten per groep',
    'doc.offer.costs.table.title': 'Kosten per groep',
    'doc.offer.costs.table.caption': 'Prijzen excl. btw',
    'text.Foundation': 'Fundering',
    'text.group': 'groep',
}

describe('the texts of documents, translated on publish', () =>
{
    it('reads every container\'s text, title and caption, and the text cells of tables, with numbers as placeholders', async () =>
    {
        const texts = documentTexts(await docsOf(script()))
        expect(texts).toMatchObject({
            'doc.offer.costs.text.text': 'Cost overview',
            'doc.offer.costs.text1.text': 'URHOUSE {0}x{1} - costs per group',
            'doc.offer.costs.table.title': 'Costs per group',
            'doc.offer.costs.table.caption': 'Prices excl. VAT',
            'text.Foundation': 'Foundation',
            'text.Walls': 'Walls',
            'text.group': 'group',
        })
        // numbers alone have nothing to translate
        expect(Object.values(texts).some(t => /^\{\d+\}$/.test(t))).toBe(false)
        // and they go with the rest of the published copy
        const { strings } = extractTranslatableStrings({ name: 'house', code: '', published: { texts } } as any)
        expect(strings['doc.offer.costs.text1.text']).toBe('URHOUSE {0}x{1} - costs per group')
    })

    it('shows them in the user\'s language, also for other numbers, and a text changed since as written', async () =>
    {
        const texts = documentTexts(await docsOf(script()))
        const published = { texts, translations: { sourceLocale: 'en', sourceHash: 'x', generated: '2026-12-07', locales: { nl: NL } } }
        const svg = await drawn(script(4000), { locale: 'nl', script: { name: 'house', code: script(4000), published } })
        expect(svg).toContain('Kostenoverzicht')
        expect(svg).toContain('URHOUSE 4000x6050 - kosten per groep')
        expect(svg).toContain('Kosten per groep')
        expect(svg).toContain('Prijzen excl. btw')
        expect(svg).toContain('Fundering')
        expect(svg).toContain('Walls') // no translation for it: as written

        const changed = script().replace('Cost overview', 'Price overview')
        const svgChanged = await drawn(changed, { locale: 'nl', script: { name: 'house', code: changed, published } })
        expect(svgChanged).toContain('Price overview')
        expect(svgChanged).not.toContain('Kostenoverzicht')
    })

    it('leaves the title block\'s values out (parameters, version, designer, licences) and its labels (make\'s words)', async () =>
    {
        const code = `box(100); doc.create('sheet').page('p').titleblock({ title: 'Spec sheet', designer: 'URBUILD' }).text('Delivered 7-12-2026');`
        const texts = documentTexts(await docsOf(code))
        const values = Object.values(texts)
        expect(values).toContain('Spec sheet')
        expect(values).not.toContain('designer') // a label: translated by the make database's tab, not per script
        expect(values).not.toContain('URBUILD') // the value
        expect(values.some(v => v.startsWith('v{0} at'))).toBe(false) // the version line
        expect(values).toContain('Delivered {0}-{1}-{2}') // a date keeps its dashes
    })

    it('shows them as written without a locale, also with translations', async () =>
    {
        const texts = documentTexts(await docsOf(script()))
        const published = { texts, translations: { sourceLocale: 'en', sourceHash: 'x', generated: '2026-12-07', locales: { nl: NL } } }
        const svg = await drawn(script(), { script: { name: 'house', code: script(), published } })
        expect(svg).toContain('Cost overview')
        expect(svg).not.toContain('Kostenoverzicht')
    })
})

describe('the titles and captions a table and a view draw themselves', () =>
{
    // what a component's part list and its drawing say: { title: 'Parts' }, caption('Top view')
    const code = `
        b = rect(1000, 600);
        calc.table('parts', [['Beam', 4]], ['part', 'qty']);
        doc.create('offer')
            .page('plan')
            .view('topview').autoScale().shapes(b).width(0.5).height(0.5).caption('Top view')
            .view('side').autoScale().shapes(b).width(0.3).height(0.3).position(1, 1).pivot(1, 1).caption()
            .table('parts', { title: 'Parts', caption: 'Count per part' }).width(0.4).position(0, 0).pivot(0, 0);
    `
    const NL_SAID = {
        'text.Parts': 'Onderdelen', 'text.Count per part': 'Aantal per onderdeel',
        'text.Top view': 'Bovenaanzicht', 'text.side': 'zijaanzicht', 'text.Beam': 'Balk',
    }

    it('reads them by what they say, a view\'s caption without its scale', async () =>
    {
        const texts = documentTexts(await docsOf(code))
        expect(texts).toMatchObject({
            'text.Parts': 'Parts', 'text.Count per part': 'Count per part',
            'text.Top view': 'Top view', 'text.side': 'side',
        })
        expect(Object.values(texts).some(v => v.includes('1:'))).toBe(false)
    })

    it('draws them in the user\'s language, the scale still added after it', async () =>
    {
        const texts = documentTexts(await docsOf(code))
        const published = { texts, translations: { sourceLocale: 'en', sourceHash: 'x', generated: '2026-12-16', locales: { nl: NL_SAID } } }
        const svg = await drawn(code, { locale: 'nl', script: { name: 'house', code, published } })
        expect(svg).toMatch(/class="table-title"[^>]*>Onderdelen</)
        expect(svg).toContain('Aantal per onderdeel')
        expect(svg).toMatch(/>Bovenaanzicht — 1:\d+</)
        expect(svg).toMatch(/>zijaanzicht — 1:\d+</)
        expect(svg).toContain('Balk')

        const written = await drawn(code, { script: { name: 'house', code, published } })
        expect(written).toMatch(/>Top view — 1:\d+</)
        expect(written).toMatch(/class="table-title"[^>]*>Parts</)
    })
})
