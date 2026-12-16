/**
 * Texts in the author's own words per language ({ en, nl }), bold text areas, and movePage():
 * what the static pages of a manual need (the URTINY working drawings).
 */
import { describe, expect, it } from 'vitest'

import { Runner } from '../../../src/runner/Runner'
import { documentTexts } from '../../../src/i18n/docTexts'

const script = `
    box(100);
    doc.create('manual')
        .page('cover')
        .text('Working drawings')
        .page('closing')
        .textarea({ en: 'Before you build', nl: 'Voordat je gaat bouwen' }, { size: '5mm', bold: true })
        .width(0.5).height('20mm')
        .textarea('What to check before you start.', { size: '3mm' })
        .width(0.5).height('20mm')
        .page('parts')
        .text('Parts')
        .movePage('closing');
`

async function run(outputs: string[], request: Record<string, unknown> = {})
{
    const runner = await new Runner().load()
    const result: any = await runner.execute({ script: { name: 'manual', code: script }, outputs, ...request } as any)
    expect(result.errors ?? []).toEqual([])
    return result.outputs.find((o: any) => o.path?.category === 'docs')?.output
}

describe('texts per language, bold text areas and movePage()', () =>
{
    it('publishes the first language as the source, and moves the page to the end', async () =>
    {
        const docs = await run(['default/docs/*/json'])
        const doc = docs.manual ?? docs
        expect(doc.pages.map((p: any) => p.name)).toEqual(['cover', 'parts', 'closing'])
        expect(documentTexts(docs)).toMatchObject({ 'doc.manual.closing.textarea.text': 'Before you build' })
    })

    it('shows the author\'s own words for the reader\'s language, before any translation', async () =>
    {
        const translations = {
            'doc.manual.closing.textarea.text': 'Voor de bouw (machine)',
            'doc.manual.closing.textarea1.text': 'Wat je controleert voordat je begint.',
        }
        const svg = String(await run(['default/docs/manual/svg'], { locale: 'nl', translations }))
        expect(svg).toContain('Voordat je gaat bouwen')
        expect(svg).not.toContain('Voor de bouw (machine)')
        // a text without the reader's language still gets its translation
        expect(svg).toContain('Wat je controleert voordat je begint.')
        expect(svg).toMatch(/font-weight="bold"[^>]*>(<tspan[^>]*>)?Voordat/)
    })

    it('falls back to the translation, then the source, for a language the author did not write', async () =>
    {
        const svg = String(await run(['default/docs/manual/svg'], { locale: 'de' }))
        expect(svg).toContain('Before you build')
    })

    it('moves a closing page after the pages a pipeline merges in', async () =>
    {
        const code = `
            box(100);
            parts = doc.create('parts').page('beams').text('Beams').page('boards').text('Boards');
            manual = doc.create('manual')
                .pipeline(function(scope)
                {
                    scope.manual.merge(scope.parts, 'part');
                    scope.manual.movePage('closing');
                    return {};
                })
                .page('cover').text('Cover')
                .page('closing').text('Closing');
        `
        const runner = await new Runner().load()
        const result: any = await runner.execute({ script: { name: 'm', code }, outputs: ['default/docs/manual/json'] } as any)
        expect(result.errors ?? []).toEqual([])
        const out = result.outputs.find((o: any) => o.path?.category === 'docs').output
        const doc = out.manual ?? out
        expect(doc.pages.map((p: any) => p.name)).toEqual(['cover', 'part-beams', 'part-boards', 'closing'])
    })

    it('refuses a text per language that is not one', async () =>
    {
        const runner = await new Runner().load()
        const result: any = await runner.execute({ script: { name: 'manual', code: `doc.create('m').page('p').text({ en: 1 })` }, outputs: ['default/docs/m/svg'] } as any)
        expect(JSON.stringify(result.errors ?? [])).toMatch(/text per language/)
    })
})
