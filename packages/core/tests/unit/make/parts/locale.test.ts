import { describe, it, expect } from 'vitest'
import { snapshotFromTables, type MakeDbSnapshot } from '../../../../src/make/db'
import { Runner } from '../../../../src/runner/Runner'
import { OutputTranslator, textKey } from '../../../../src/i18n/output'

/**
 *  make's tables in the user's language: the locale is the run's (the user's), the words come
 *  from the make database's tab `translation` and the script's own translations. Names, ids and
 *  formulas stay as they are; headers show a label; numbers follow the user's format.
 */

function snapshot(): MakeDbSnapshot
{
    return snapshotFromTables({
        version: '2026-12-07.1',
        date: new Date('2026-12-07T10:00:00Z'),
        source: { sheet: 'test', title: 'TEST' },
        tables: {
            materials: [
                ['material_id', 'name', 'application', 'density (kg/m3)', 'thermal conductivity λ (W/(m·K))'],
                ['softwood_structural', 'Spruce C24', 'structural_timber', 450, 0.13],
            ],
            products: [
                ['product_group', 'product_id', 'type', 'short', 'form', 'material', 'thickness', 'width', 'height', 'length', 'price', 'price unit', 'price per base unit'],
                ['SLS', 'sls-38x140', 'Structural stud, C24', 'Stud', 'beam', 'softwood_structural', '', 38, 140, 5400, 2, 'm', 10.8],
                ['PLASTERBOARD', 'plasterboard-12.5', 'Plasterboard', 'Plasterboard', 'board', '', 12.5, 1200, '', 2600, 4, 'm2', 4],
            ],
            operations: [
                ['name', 'phase', 'work unit', 'time (seconds)', 'cost (EUR per work unit)'],
                ['crosscut', 'preparation', 'pcs', 90, 1.5],
                ['install_wall', 'installation', 'pcs', 9000, 150],
            ],
            recipes: [
                ['form', 'product_group', 'operation', 'phase', 'per', 'factor'],
                ['', 'SLS', 'crosscut', '', 'pcs', 2],
            ],
            translation: [
                ['kind', 'dutch', 'english'],
                ['phase', 'montage', 'installation'], // a Dutch id of before 2026-12: not shown
                ['word', 'omschrijving', 'description'],
                ['product_short', 'stijl', 'Stud'],
                ['product_short', 'gipsplaat', 'Plasterboard'],
                ['word', 'uren', 'hours'],
                ['word', 'materiaal', 'material'],
                ['word', 'prijs', 'price'],
                ['word', 'voorbewerking', 'preparation'],
                ['word', 'montage', 'installation'],
                ['word', 'subtotaal', 'subtotal'],
                ['word', 'totaal excl. btw', 'total excl. VAT'],
                ['word', 'btw', 'VAT'],
                ['word', 'onderdeel', 'part'],
                ['word', 'onderdelen', 'parts'],
                ['word', 'stuks', 'pieces'],
                ['word', 'maat', 'size'],
                ['product_type', 'Constructieve stijl', 'Structural stud'],
            ],
        },
        settings: { 'settings.rate_labor': 40, 'settings.labor_factor': 1.5, 'outputs.margins.material': 10, 'outputs.margins.labor': 10, 'outputs.margins.general': 0 },
    })
}

const item = (s: MakeDbSnapshot) => ({ kind: 'make-db', id: 'latest', bytes: new TextEncoder().encode(JSON.stringify(s)).buffer, version: s.version, via: 'public' })
async function run(code: string, request: Record<string, unknown> = {})
{
    const r = await new Runner().load()
    const result: any = await r.execute({ script: { code }, content: { 'make-db:latest': item(snapshot()) }, outputs: [], ...request } as any)
    return { result, scope: r.getScope('default') as any }
}

const HOUSE = `
    layer('frame');
    studs = collection(box(38, 140, 2400), box(38, 140, 2400).move(600)).product('sls-38x140');
    make.add('install_wall', { pcs: 1 }, { per: 'element' });
    wetRooms = make.parts();
    O = wetRooms.by('group').offer({ phases: true });
    L = make.parts().list();
`

describe('make in the user\'s language', () =>
{
    it('shows the offer in Dutch for a Dutch user: headers, footers, phases and number format', async () =>
    {
        const { result, scope } = await run(HOUSE, { locale: 'nl' })
        expect(result.errors ?? []).toEqual([])
        const O = scope.O
        // the names stay: formulas, scripts and data read them
        expect(O.columns()).toContain('installation')
        expect(O.formula('price (EUR)')).toContain('col("installation")')
        // what the user reads
        expect(O.headerOf('installation')).toBe('montage')
        expect(O.headerOf('description')).toBe('omschrijving')
        expect(O.headerOf('price (EUR)')).toBe('prijs (EUR)')
        expect(O.headerOf('onsite')).toBe('onsite') // no Dutch for it: as written
        expect(O.style().locale).toBe('nl-NL')
        const foot = O.computeFooterRows().map((f: any) => f.values.description)
        expect(foot).toContain('Subtotaal')
        expect(foot).toContain('Totaal excl. btw')
        expect(foot).toContain('Btw')
        expect(O.computeFooterRows().find((f: any) => f.values.description === 'Btw').values.unit).toBe('%')
        // the Excel and HTML outputs show the labels too
        expect(O.toHtml()).toMatch(/<th[^>]*>montage<\/th>/)
    })

    it('shows product types and make\'s words in the part list in Dutch', async () =>
    {
        const { scope } = await run(HOUSE, { locale: 'nl-BE' })
        const L = scope.L
        expect(L.toData().map((r: any) => r.product)).toContain('Constructieve stijl 38x140')
        expect(L.headerOf('size')).toBe('Maat')
        expect(L.style().caption).toBe('1 onderdeel, 2 stuks')
        expect(L.style().locale).toBe('nl-BE')
    })

    it('shows the script\'s own texts by its translations, with other numbers too', async () =>
    {
        const { scope } = await run(HOUSE, { locale: 'nl', translations: { 'text.Wet rooms': 'Natte cellen' } })
        expect(scope.O.toData().map((r: any) => r.group)).toEqual(['Frame', 'Natte cellen'])
    })

    it('lists what an offer line is made of by short names in the user\'s language, with their numbers', async () =>
    {
        const code = HOUSE + `board = box(2600, 1200, 12.5).product('plasterboard-12.5'); P = make.parts().by('group').offer();`
        const nl = await run(code, { locale: 'nl' })
        expect(nl.result.errors ?? []).toEqual([])
        // the board is in the frame's layer too; the parts in no group (the work on the wall) have no products
        expect(nl.scope.P.toData().map((r: any) => r.description)).toEqual(['Stijl 38x140, Gipsplaat 12,5', ''])
        const en = await run(code)
        expect(en.scope.P.toData().map((r: any) => r.description)).toEqual(['Stud 38x140, Plasterboard 12.5', ''])
    })

    it('shows everything as written without a locale', async () =>
    {
        const { scope, result } = await run(HOUSE)
        expect(result.errors ?? []).toEqual([])
        expect(scope.O.headerOf('installation')).toBe('installation')
        expect(scope.O.style().locale).toBeUndefined()
        expect(scope.L.toData().map((r: any) => r.product)).toContain('Structural stud 38x140')
    })

    it('says the locale is the user\'s when a script tries to set it', async () =>
    {
        const { result } = await run(`make.settings({ locale: 'nl' })`, { locale: 'de' })
        expect(result.errors[0].message).toContain("the locale is not the script's but the user's")
        expect(result.errors[0].message).toContain("(this run: 'de')")
    })
})

describe('OutputTranslator', () =>
{
    it('keys a text with its numbers as placeholders and puts them back', () =>
    {
        expect(textKey('URHOUSE 5000x6050 - costs per group')).toEqual({ key: 'text.URHOUSE {0}x{1} - costs per group', numbers: ['5000', '6050'] })
        const t = new OutputTranslator('nl', { 'text.URHOUSE {0}x{1} - costs per group': 'URHOUSE {0}x{1} - kosten per groep' })
        expect(t.text('URHOUSE 4000x5000 - costs per group')).toBe('URHOUSE 4000x5000 - kosten per groep')
    })

    it('takes only the shown kinds of the translation tab, in the language\'s column, keeping a capital', () =>
    {
        const t = new OutputTranslator('nl').useMakeDb([
            { kind: 'phase', dutch: 'montage', english: 'installation' },
            { kind: 'word', dutch: 'subtotaal', english: 'subtotal' },
        ])
        expect(t.word('installation')).toBe('installation')
        expect(t.word('Subtotal')).toBe('Subtotaal')
        expect(new OutputTranslator('de').useMakeDb([{ kind: 'word', dutch: 'subtotaal', english: 'subtotal' }]).word('subtotal')).toBe('subtotal')
        expect(OutputTranslator.none().word('subtotal')).toBe('subtotal')
    })
})
