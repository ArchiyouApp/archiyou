import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { snapshotFromTables, toEnglishSnapshot, type MakeDbSnapshot } from '../../../src/make/db'
import { cutPlan } from '../../../src/make/products/ProductManager'
import { Estimate } from '../../../src/make/estimate/Estimate'
import { MakeDb } from '../../../src/make/db'
import { Script } from '../../../src/Script'
import { Runner } from '../../../src/runner/Runner'

/**
 *  A sheet with one component, worked out by hand: a timber frame wall, 1000 x 2000 x 100 mm
 *  (0.2 m3, 2 m2), three studs (30 euro), cut to length (6 x crosscut: 90 s, 1.5 euro), installed as
 *  a whole (install_wall: 9000 s, 150 euro). Labour factor 1.5: an hour of time is 1.5 paid hours,
 *  as the sheet's labor time. Margins: material 10 %, labour 20 %.
 *
 *  As the sheet was until 2026-12, in Dutch (the component is 'hsbwand', the phases voorbewerking
 *  and montage, ...), and as it is since, in English: the same numbers, and they reckon the same.
 */
function snapshot(): MakeDbSnapshot
{
    const C = ['component', 'gebouwdeel', 'componentgroep', 'naam (in de offerte)', 'representatieve breedte (mm)', 'representatieve hoogte (mm)', 'representatieve diepte (mm)',
        'representatieve maat', 'eenheid maat', 'bouwdeel', 'fase', 'product', 'bewerking', 'vorm / werkeenheid', 'stuks (totaal)', 'lengte (totaal m1)', 'oppervlak (totaal m2)',
        'volume (totaal m3)', 'zaaglengte (totaal m1)', 'hoeveelheid in prijseenheid', 'materiaalkosten', 'onsitekosten', 'voorbewerkingskosten', 'assemblagekosten',
        'montagekosten', 'afbouwkosten', 'arbeidstijd (uur)', 'per', 'factor']
    const row = (values: Record<string, unknown>) => C.map(c => values[c] ?? '')
    return snapshotFromTables({
        version: '2026-11-24.1',
        date: new Date('2026-11-24T14:00:00Z'),
        source: { sheet: 'test', title: 'TEST' },
        tables: {
            materialen: [
                ['materiaal_id', 'naam', 'toepassing', 'dichtheid (kg/m3)', 'warmtegeleidingscoëfficiënt λ (W/(m·K))'],
                ['naaldhout_constructief', 'Naaldhout C24', 'constructiehout', 450, 0.13],
            ],
            producten: [
                ['productgroep', 'product_id', 'term', 'aliassen', 'vorm', 'materiaal', 'breedte', 'hoogte', 'lengte', 'prijs', 'prijseenheid', 'prijs per basiseenheid'],
                ['SLS', 'sls-38x140', 'Structural stud C24 38x140', 'stud, regel', 'balk', 'naaldhout_constructief', 38, 140, 5400, 2, 'm1', 10.8],
                ['SLS-GEVINGERLAST', 'sls-gevingerlast-38x140', 'Finger-jointed stud C24 38x140', '', 'balk', 'naaldhout_constructief', 38, 140, 12000, 3, 'm1', 36],
                ['TAPE', 'tape-60', 'Tape 60 mm', 'tape', 'rol', '', '', 60, 25000, 0.5, 'm1', 12.5],
            ],
            bewerkingen: [
                ['naam', 'fase', 'werkeenheid', 'tijd (seconden)', 'kosten (EUR per werkeenheid)'],
                ['afkorten', 'voorbewerking', 'st', 90, 1.5],
                ['montagewand', 'montage', 'st', 9000, 150],
            ],
            componenten: [
                C,
                row({ component: 'hsbwand', gebouwdeel: 'casco', componentgroep: 'wanden', 'naam (in de offerte)': 'Wand', 'representatieve breedte (mm)': 1000,
                    'representatieve hoogte (mm)': 2000, 'representatieve diepte (mm)': 100, 'representatieve maat': 2, 'eenheid maat': 'm2' }),
                row({ component: 'hsbwand', bouwdeel: 'constructiehout', fase: 'materiaal', product: 'sls-38x140', 'vorm / werkeenheid': 'balk', 'stuks (totaal)': 3,
                    'lengte (totaal m1)': 6, 'volume (totaal m3)': 0.0319, materiaalkosten: 30 }),
                row({ component: 'hsbwand', fase: 'voorbewerking', product: 'sls-38x140', bewerking: 'afkorten', 'vorm / werkeenheid': 'st', 'hoeveelheid in prijseenheid': 6,
                    voorbewerkingskosten: 9, 'arbeidstijd (uur)': 0.225, per: 'st', factor: 2 }),
                row({ component: 'hsbwand', fase: 'montage', bewerking: 'montagewand', 'vorm / werkeenheid': 'st', 'hoeveelheid in prijseenheid': 1,
                    montagekosten: 150, 'arbeidstijd (uur)': 3.75, per: 'element', factor: 1 }),
            ],
        },
        settings: { 'settings.rate_labor': 40, 'settings.labor_factor': 1.5, 'outputs.marges.materiaal': 10, 'outputs.marges.arbeid': 20, 'outputs.marges.algemeen': 0,
            'outputs.verlies': [['balk', 0.1]] },
    })
}

/** The same sheet, written as it is in English since 2026-12 */
function englishSnapshot(): MakeDbSnapshot
{
    const C = ['component', 'building part', 'component group', 'name (in the offer)', 'representative width (mm)', 'representative height (mm)', 'representative depth (mm)',
        'representative size', 'size unit', 'category', 'phase', 'product', 'operation', 'form / work unit', 'pieces (total)', 'length (total m)', 'area (total m2)',
        'volume (total m3)', 'cut length (total m)', 'quantity in price unit', 'material cost', 'onsite cost', 'preparation cost', 'assembly cost',
        'installation cost', 'finishing cost', 'labor time (hours)', 'per', 'factor']
    const row = (values: Record<string, unknown>) => C.map(c => values[c] ?? '')
    return snapshotFromTables({
        version: '2026-11-24.1',
        date: new Date('2026-11-24T14:00:00Z'),
        source: { sheet: 'test', title: 'TEST' },
        tables: {
            materials: [
                ['material_id', 'name', 'application', 'density (kg/m3)', 'thermal conductivity λ (W/(m·K))'],
                ['softwood_structural', 'Naaldhout C24', 'structural_timber', 450, 0.13],
            ],
            products: [
                ['product_group', 'product_id', 'term', 'aliases', 'form', 'material', 'width', 'height', 'length', 'price', 'price unit', 'price per base unit'],
                ['SLS', 'sls-38x140', 'Structural stud C24 38x140', 'stud, regel', 'beam', 'softwood_structural', 38, 140, 5400, 2, 'm', 10.8],
                ['SLS-FINGERJOINTED', 'sls-fingerjointed-38x140', 'Finger-jointed stud C24 38x140', '', 'beam', 'softwood_structural', 38, 140, 12000, 3, 'm', 36],
                ['TAPE', 'tape-60', 'Tape 60 mm', 'tape', 'roll', '', '', 60, 25000, 0.5, 'm', 12.5],
            ],
            operations: [
                ['name', 'phase', 'work unit', 'time (seconds)', 'cost (EUR per work unit)'],
                ['crosscut', 'preparation', 'pcs', 90, 1.5],
                ['install_wall', 'installation', 'pcs', 9000, 150],
            ],
            components: [
                C,
                row({ component: 'timber_frame_wall', 'building part': 'shell', 'component group': 'walls', 'name (in the offer)': 'Wand', 'representative width (mm)': 1000,
                    'representative height (mm)': 2000, 'representative depth (mm)': 100, 'representative size': 2, 'size unit': 'm2' }),
                row({ component: 'timber_frame_wall', category: 'structural_timber', phase: 'material', product: 'sls-38x140', 'form / work unit': 'beam', 'pieces (total)': 3,
                    'length (total m)': 6, 'volume (total m3)': 0.0319, 'material cost': 30 }),
                row({ component: 'timber_frame_wall', phase: 'preparation', product: 'sls-38x140', operation: 'crosscut', 'form / work unit': 'pcs', 'quantity in price unit': 6,
                    'preparation cost': 9, 'labor time (hours)': 0.225, per: 'pcs', factor: 2 }),
                row({ component: 'timber_frame_wall', phase: 'installation', operation: 'install_wall', 'form / work unit': 'pcs', 'quantity in price unit': 1,
                    'installation cost': 150, 'labor time (hours)': 3.75, per: 'element', factor: 1 }),
            ],
        },
        settings: { 'settings.rate_labor': 40, 'settings.labor_factor': 1.5, 'outputs.margins.material': 10, 'outputs.margins.labor': 20, 'outputs.margins.general': 0,
            'outputs.waste': [['beam', 0.1]] },
    })
}

const item = (s: MakeDbSnapshot) => ({ kind: 'make-db', id: 'latest', bytes: new TextEncoder().encode(JSON.stringify(s)).buffer, version: s.version, via: 'public' })
async function run(code: string, options: { components?: Record<string, string>, content?: boolean, snapshot?: MakeDbSnapshot } = {})
{
    const r = await new Runner().load()
    r.linkComponentScripts(Object.entries(options.components ?? {}).map(([name, code]) => Script.fromData({ name, code }) as Script))
    const content = options.content === false ? {} : { 'make-db:latest': item(options.snapshot ?? snapshot()) }
    const result: any = await r.execute({ script: { code }, content, outputs: [] } as any)
    return { result, scope: r.getScope('default') as any }
}
const close = (v: number) => Math.round(v * 1e4) / 1e4

const MODEL = `
    studs = collection(box(38, 140, 2400), box(38, 140, 2400).move(600)).product('stud', { component: 'timber_frame_wall' });
    est = make.estimate();
`

describe('make.estimate()', () =>
{
    it('weighs, prices and times the parts by the sheet: material with its waste, labour by its recipe and time', async () =>
    {
        const { result, scope } = await run(MODEL + `
            W = est.weight(); COST = est.cost(); TIME = est.time(); LINES = est.lines(); CHECK = est.check();
        `)
        expect(result.errors ?? []).toEqual([])
        // 2 x 2.4 m x 38 x 140 mm x 450 kg/m3
        expect(close(scope.W)).toBe(close(2 * 2.4 * 0.038 * 0.14 * 450))
        // material: 4.8 m x 2 euro, +10 % waste, +10 % margin; crosscut 2 x per stud: 4 x 1.5 euro, +20 %
        expect(close(scope.COST.material)).toBe(close(4.8 * 2 * 1.1 * 1.1))
        expect(close(scope.COST.preparation)).toBe(close(4 * 1.5 * 1.2))
        expect(close(scope.COST.total)).toBe(close(4.8 * 2 * 1.1 * 1.1 + 4 * 1.5 * 1.2))
        // 4 x 90 s x 1.5
        expect(close(scope.TIME.preparation)).toBe(close(4 * 90 / 3600 * 1.5))
        expect(close(scope.TIME.total)).toBe(close(scope.TIME.preparation))
        expect(scope.LINES.map((l: any) => [l.id, l.pcs, l.form, l.labour])).toEqual([['sls-38x140', 2, 'beam', 'timber_frame_wall/sls-38x140']])
        expect(scope.CHECK).toEqual([])
    })

    it('takes what is always done to a product from the recipes table, and what depends on its use from its component', async () =>
    {
        // the recipes table: an SLS is crosscut once and positioned, wherever it is (the component says twice)
        const s = englishSnapshot()
        s.tables.recipes = [
            { product_group: 'SLS', operation: 'crosscut', phase: 'preparation', per: 'pcs', factor: 1 },
            { product_group: 'SLS', operation: 'install_wall', phase: '', per: 'pcs', factor: 0.5 },   // phase from the operations table
        ]
        const OWN = `
            studs = collection(box(38, 140, 2400), box(38, 140, 2400).move(600)).product('stud');
            est = make.estimate(); LINES = est.lines(); TIME = est.time();
        `
        // in its component: the component's own crosscut (2 per stud) laid over the recipe, which adds install_wall
        const inWall = await run(MODEL + `LINES = est.lines(); TIME = est.time();`, { snapshot: s })
        expect(close(inWall.scope.TIME.preparation)).toBe(close(4 * 90 / 3600 * 1.5))
        expect(close(inWall.scope.TIME.installation)).toBe(close(2 * 0.5 * 9000 / 3600 * 1.5))
        expect(inWall.scope.LINES[0].labour).toBe('timber_frame_wall/sls-38x140')
        // in no component: the recipe alone
        const alone = await run(OWN, { snapshot: s })
        expect(close(alone.scope.TIME.preparation)).toBe(close(2 * 90 / 3600 * 1.5))
        expect(alone.scope.LINES[0].labour).toBe('recipes/SLS')
        // a sheet without the recipes table (before 2026-12): as before, one like it anywhere
        const before = await run(OWN, { snapshot: englishSnapshot() })
        expect(close(before.scope.TIME.preparation)).toBe(close(4 * 90 / 3600 * 1.5))
        expect(before.scope.LINES[0].labour).toBe('sls-38x140')
    })

    it('reckons a mass as its component, groups by component, product or phase', async () =>
    {
        const { scope } = await run(MODEL.replace('est =', `mass = box(1000, 100, 2000).move(5000).component('timber_frame_wall'); est =`) + `
            LINES = est.lines(); BY = est.by('product'); PHASE = est.by('phase'); COMPONENT = est.by('component'); FORM = est.by('form');
        `)
        const mass = scope.LINES.find((l: any) => l.id === 'timber_frame_wall')
        // the representative wall itself: 0.2 m3, so its own rows
        expect(close(mass.costs.total)).toBe(30 + 9 + 150)
        expect(close(mass.hours.total)).toBe(close(0.225 + 3.75))
        expect(close(mass.weight)).toBe(close(0.0319 * 450))
        expect(scope.BY.map((g: any) => g.key)).toEqual(['sls-38x140', 'timber_frame_wall'])
        expect(close(scope.BY[1].cost.total)).toBe(close(30 * 1.1 + (9 + 150) * 1.2))
        expect(scope.PHASE.map((g: any) => g.key)).toEqual(['material', 'preparation', 'installation'])
        expect(scope.COMPONENT.map((g: any) => g.key)).toEqual(['timber_frame_wall'])
        expect(scope.FORM.map((g: any) => g.key)).toEqual(['beam', 'component'])
    })

    it('orders in stock lengths and lists the cuts', async () =>
    {
        const { scope } = await run(MODEL + `ORDER = est.order(); CUTS = est.cuts(); T = est.cutTable().name(); COLUMNS = est.table().columns();`)
        // two parts of 2400 from one length of 5400, a saw cut of 4 mm between
        expect(scope.CUTS.map((c: any) => [c.product, c.stock, c.parts.map((p: any) => p.length), c.rest])).toEqual([['sls-38x140', 5400, [2400, 2400], 596]])
        expect(scope.ORDER.map((o: any) => [o.product, o.quantity, o.unit, o.netUnit, close(o.total)])).toEqual([['sls-38x140', 1, 'pcs', 'm', 10.8]])
        expect(scope.COLUMNS.slice(0, 7)).toEqual(['product', 'description', 'form', 'pcs', 'm', 'm2', 'm3'])
        expect(cutPlan([{ length: 3000 }, { length: 3000 }, { length: 2000 }], 5400, 4).map(b => b.parts.length)).toEqual([2, 1])
    })

    it('says what it could not reckon with, in check() and make.check(); strict stops the run', async () =>
    {
        const { scope } = await run(`box(10, 10, 10).name('loose'); ${MODEL} CHECK = est.check(); MAKE = make.check();`)
        expect(scope.CHECK.map((i: any) => i.message)).toEqual(['1 shape(s) have no product and are not reckoned with: loose'])
        expect(scope.MAKE.map((i: any) => i.where)).toEqual(['make.estimate()'])

        const strict = await run(`make.strict(); box(10, 10, 10).name('loose'); ${MODEL}`)
        expect(strict.result.status).toBe('error')
        expect(JSON.stringify(strict.result.errors)).toMatch(/have no product/)
    })

    it('reckons a snapshot of the sheet when it was Dutch as its English translation: the same to the cent', async () =>
    {
        // the translation of the Dutch snapshot is the English one written by hand
        expect(toEnglishSnapshot(snapshot()).tables).toEqual(englishSnapshot().tables)
        expect(toEnglishSnapshot(snapshot()).settings).toEqual(englishSnapshot().settings)

        const code = MODEL.replace('est =', `mass = box(1000, 100, 2000).move(5000).component('timber_frame_wall');
            make.add('tape-60', { length: 2 }, { component: 'timber_frame_wall' }); est =`) + `
            W = est.weight(); COST = est.cost(); TIME = est.time(); LINES = est.lines(); ORDER = est.order(); PHASE = est.by('phase'); CHECK = make.check();`
        const dutch = (await run(code)).scope
        const english = (await run(code, { snapshot: englishSnapshot() })).scope
        expect(dutch.CHECK).toEqual([])
        expect(english.CHECK).toEqual([])
        expect(dutch.W).toBe(english.W)
        expect(dutch.COST).toEqual(english.COST)
        expect(dutch.TIME).toEqual(english.TIME)
        expect(dutch.LINES).toEqual(english.LINES)
        expect(dutch.ORDER).toEqual(english.ORDER)
        expect(dutch.PHASE.map((g: any) => [g.key, g.cost.total])).toEqual(english.PHASE.map((g: any) => [g.key, g.cost.total]))
        expect(dutch.LINES.map((l: any) => l.id)).toEqual(['sls-38x140', 'tape-60', 'timber_frame_wall'])
        expect(close(dutch.COST.total)).toBeGreaterThan(0)
    })

    it('still takes the Dutch ids and quantity keys a script writes, and says once each that they were renamed', async () =>
    {
        const { result, scope } = await run(`
            studs = collection(box(38, 140, 2400), box(38, 140, 2400).move(600)).product('stud', { component: 'hsbwand' });
            long = box(38, 140, 6000).move(2000).product('SLS-GEVINGERLAST');
            make.add('tape-60', { lengte: 2 }, { component: 'hsbwand' });
            make.add('montagewand', { st: 1 });
            est = make.estimate();
            LINES = est.lines().map(l => [l.id, l.pcs, Math.round(l.length * 1000) / 1000, l.labour]);
            FORMS = est.by('vorm').map(g => g.key);
            CHECK = make.check().map(i => i.level + ': ' + i.message);
        `, { snapshot: englishSnapshot() })
        expect(result.errors ?? []).toEqual([])
        expect(scope.LINES).toEqual([
            ['sls-38x140', 2, 4.8, 'timber_frame_wall/sls-38x140'],
            ['sls-fingerjointed-38x140', 1, 6, 'beam'],
            ['tape-60', 0, 2, null],
            ['install_wall', 1, 0, null],
        ])
        expect(scope.FORMS).toEqual(['beam', 'roll', ''])
        const since = '(MAKE_DATABASE is English since 2026-12)'
        expect(scope.CHECK).toEqual(expect.arrayContaining([
            `warning: 'SLS-GEVINGERLAST' is now 'SLS-FINGERJOINTED' ${since}`,
            `warning: the quantity 'lengte' is now 'length' ${since}`,
            `warning: the quantity 'st' is now 'pcs' ${since}`,
            `warning: 'hsbwand' is now 'timber_frame_wall' ${since}`,
            `warning: 'montagewand' is now 'install_wall' ${since}`,
            `warning: 'vorm' is now 'form' ${since}`,
        ]))
        expect(scope.CHECK).toHaveLength(6)
    })
})

/** A component: two studs of a wall part, its tape, and the work on it as a whole */
const PART = `
    $PARAMS.define('WIDTH', 'number', { default: 1000 });
    studs = collection(box(38, 140, 2400), box(38, 140, 2400).move($WIDTH)).product('stud', { component: 'timber_frame_wall' });
    make.add('tape-60', { length: 2 }, { component: 'timber_frame_wall', label: 'joints' });
    make.complete('timber_frame_wall', { area: 2 }, { except: ['sls-38x140'] });
`

describe('make.estimate() of components', () =>
{
    it('knows which preset runs: the one whose values the params have, the most specific; none on a tie', async () =>
    {
        const { scope } = await run(`
            $PARAMS.define('DEPTH', 'number', { default: 235 }); $PARAMS.define('SHEATHING', 'options', { options: ['wood', 'esb'], default: 'esb' });
            $PARAMS.preset('standard', { DEPTH: 235 });
            $PARAMS.preset('esb', { DEPTH: 235, SHEATHING: 'esb' });
            $PARAMS.preset('a', { SHEATHING: 'wood' }); $PARAMS.preset('b', { DEPTH: 140 });
            ACTIVE = $PARAMS.activePreset();
        `, { content: false })
        expect(scope.ACTIVE).toBe('esb')
        const tie = await run(`
            $PARAMS.define('DEPTH', 'number', { default: 140 }); $PARAMS.define('SHEATHING', 'options', { options: ['wood', 'esb'], default: 'wood' });
            $PARAMS.preset('a', { SHEATHING: 'wood' }); $PARAMS.preset('b', { DEPTH: 140 });
            ACTIVE = $PARAMS.activePreset();
        `, { content: false })
        expect(tie.scope.ACTIVE).toBeNull()
    })

    it('reckons the parts of a component script as parts of the component its preset is, at any size', async () =>
    {
        // no { component } on any call: the preset says it, and the script falls back to make.component()
        const WALL = `
            $PARAMS.define('WIDTH', 'number', { default: 1000 });
            $PARAMS.define('KIND', 'options', { options: ['wall', 'other'], default: 'wall' });
            $PARAMS.preset('standard', { KIND: 'wall' }, { component: 'timber_frame_wall' });
            studs = collection(box(38, 140, 2400), box(38, 140, 2400).move($WIDTH)).product('stud');
            make.add('tape-60', { length: 2 }, { label: 'joints' });
            WHO = make.component();
        `
        const wide = await run(`w = $component('./wall', { WIDTH: 1500 }).model(); est = make.estimate(); L = est.lines();`, { components: { wall: WALL } })
        expect(wide.result.errors ?? []).toEqual([])
        const of = (lines: any[], id: string) => lines.find(l => l.id === id)
        expect(of(wide.scope.L, 'sls-38x140').labour).toBe('timber_frame_wall/sls-38x140')
        expect(wide.scope.L.map((l: any) => l.id)).toContain('tape-60')
        // no preset, and the script says none: its parts are in no component (the recipe of one like it)
        const other = await run(`w = $component('./wall', { KIND: 'other' }).model(); est = make.estimate(); L = est.lines();`, { components: { wall: WALL } })
        expect(of(other.scope.L, 'sls-38x140').labour).toBe('sls-38x140')
        // the script's own fallback
        const own = await run(`w = $component('./wall', { KIND: 'other' }).model(); est = make.estimate(); L = est.lines();`,
            { components: { wall: WALL.replace(`$PARAMS.preset(`, `make.component('timber_frame_wall'); $PARAMS.preset(`) } })
        expect(of(own.scope.L, 'sls-38x140').labour).toBe('timber_frame_wall/sls-38x140')
    })

    it('runs a component as one of the presets its code declares, with params over the preset', async () =>
    {
        // the default is no preset; .preset('wall') gives KIND 'wall' and so the component
        const WALL = `
            $PARAMS.define('WIDTH', 'number', { min: 100, max: 5000, default: 1000 });
            $PARAMS.define('KIND', 'options', { options: ['wall', 'other'], default: 'other' });
            $PARAMS.preset('wall', { KIND: 'wall', WIDTH: 600 }, { component: 'timber_frame_wall' });
            studs = collection(box(38, 140, 2400), box(38, 140, 2400).move($WIDTH)).product('stud');
        `
        const of = (lines: any[], id: string) => lines.find(l => l.id === id)
        const plain = await run(`w = $component('./wall').model(); est = make.estimate(); L = est.lines();`, { components: { wall: WALL } })
        expect(of(plain.scope.L, 'sls-38x140').labour).toBe('sls-38x140')
        const preset = await run(`w = $component('./wall').preset('wall').params({ WIDTH: 2000 }).model(); B = w.bbox().width(); est = make.estimate(); L = est.lines();`,
            { components: { wall: WALL } })
        expect(preset.result.errors ?? []).toEqual([])
        expect(of(preset.scope.L, 'sls-38x140').labour).toBe('timber_frame_wall/sls-38x140')
        expect(preset.scope.B).toBeCloseTo(2038)    // WIDTH from params, over the preset's 600
        const unknown = await run(`w = $component('./wall').preset('nope').model();`, { components: { wall: WALL } })
        expect(String(unknown.result.errors?.[0]?.message)).toMatch(/no preset "nope"; it has: wall/)
    })

    it('brings what a component adds with its shapes: used twice, twice', async () =>
    {
        const once = await run(`p = $component('./part').model(); est = make.estimate(); L = est.lines();`, { components: { part: PART } })
        const twice = await run(`a = $component('./part').model(); b = $component('./part', { WIDTH: 1200 }).model().moveY(2000); est = make.estimate(); L = est.lines();`, { components: { part: PART } })
        expect(once.result.errors ?? []).toEqual([])
        const of = (lines: any[], id: string) => lines.find(l => l.id === id)
        expect(of(once.scope.L, 'tape-60').length).toBeCloseTo(2)
        expect(of(twice.scope.L, 'tape-60').length).toBeCloseTo(4)
        expect(of(twice.scope.L, 'sls-38x140').pcs).toBe(4)
        // complete(): the component's element work (install_wall), not its studs again
        expect(of(once.scope.L, 'install_wall').pcs).toBeCloseTo(1)
        expect(of(twice.scope.L, 'install_wall').pcs).toBeCloseTo(2)
    })

    it('takes the first name that fits, turns short pieces, and lets a part be part of another', async () =>
    {
        const { scope } = await run(`
            long = box(38, 140, 6000).product(['SLS', 'SLS-FINGERJOINTED']);
            block = box(38, 140, 38).move(500).product('SLS');
            rafter = box(38, 180, 3000).move(1000).product('sls-38x140', { fit: false });
            head = box(200, 200, 10).move(2000).partOf(long);
            est = make.estimate();
            IDS = est.lines().map(l => [l.id, l.pcs, Math.round(l.length * 1000)]);
            HEAD = head.product(); CHECK = make.check();
        `)
        expect(scope.IDS).toEqual([['sls-fingerjointed-38x140', 1, 6000], ['sls-38x140', 2, 3038]])
        expect(scope.HEAD).toEqual({ kind: 'part of', id: 'sls-fingerjointed-38x140', db: null })
        expect(scope.CHECK).toEqual([])
    })

    it('without the make database a shape keeps its name, and the estimate finds the product', async () =>
    {
        const { result, scope } = await run(`stud = box(38, 140, 2400).product('stud', { component: 'timber_frame_wall' }); P = stud.product(); make.add('tape-60', { length: 3 });`, { content: false })
        expect(result.status).toBe('success')
        expect(scope.P).toMatchObject({ kind: 'product', pending: true, name: "'stud'" })
        const est = new Estimate(new MakeDb(snapshot()), scope.stud, {}, null, () => {}, scope.make.extras())
        expect(est.lines().map(l => [l.id, l.pcs, l.labour])).toEqual([['sls-38x140', 1, 'timber_frame_wall/sls-38x140'], ['tape-60', 0, null]])
    })

    it('passes the content on to components, and their problems on to the model', async () =>
    {
        const { result, scope } = await run(`p = $component('./bad').model(); est = make.estimate(); C = make.check().map(i => i.where + ': ' + i.message);`,
            { components: { bad: `box(10, 10, 10).product('banana'); box(38, 140, 2400).product('stud');` } })
        expect(result.errors ?? []).toEqual([])
        expect(scope.C).toEqual([expect.stringMatching(/^in a component: shape\.product\('banana'\): 'banana' is no product of the sheet/),
            'make.estimate(): 1 shape(s) have no product and are not reckoned with: shape'])
    })
})

describe('make.estimate() with a builder\'s own hours', () =>
{
    /** What builders published for the reference wall (calc.records(..., { table: 'times' })):
     *  Vera prepares twice as slowly, installs faster and assembles (the sheet has no assembly). */
    const TIMES = `[
        { owner: 'vera', key: 'timber_frame_wall', phase: 'preparation', hours: 0.45 },
        { owner: 'vera', key: 'timber_frame_wall', phase: 'installation', hours: 3 },
        { owner: 'vera', key: 'timber_frame_wall', phase: 'assembly', hours: 2 },
        { owner: 'vera', key: 'timber_frame_wall', phase: 'material', hours: 99 },
        { owner: 'otto', key: 'timber_frame_wall', phase: 'installation', hours: 5 },
    ]`
    const MASS = `mass = box(1000, 100, 2000).component('timber_frame_wall');`
    const english = { snapshot: englishSnapshot() }

    it('reckons a component as a mass with the builder\'s hours, at the sheet\'s cost per hour', async () =>
    {
        const { result, scope } = await run(`${MASS}
            est = make.estimate(null, { times: ${TIMES}, builder: 'Vera' });
            LINE = est.lines()[0]; TIME = est.time(); COST = est.cost(); CHECK = est.check();`, english)
        expect(result.errors ?? []).toEqual([])
        expect(scope.CHECK).toEqual([])
        // the representative wall itself (0.2 m3): her hours as she gave them
        expect([scope.TIME.preparation, scope.TIME.installation, scope.TIME.assembly].map(close)).toEqual([0.45, 3, 2])
        // preparation: 9 euro for 0.225 h in the sheet, so 18 for 0.45; installation 150 x 3 / 3.75;
        // assembly: the sheet has none, so her 2 hours at the labour rate of 40
        expect([scope.LINE.costs.preparation, scope.LINE.costs.installation, scope.LINE.costs.assembly].map(close)).toEqual([18, 120, 80])
        // material is the sheet's, whatever a row says
        expect(close(scope.LINE.costs.material)).toBe(30)
        expect(close(scope.COST.total)).toBe(close(30 * 1.1 + (18 + 120 + 80) * 1.2))
    })

    it('scales with the size of the mass, and leaves a phase the builder did not say', async () =>
    {
        const { scope } = await run(`mass = box(2000, 100, 2000).component('timber_frame_wall');
            est = make.estimate(null, { times: ${TIMES}, builder: 'otto' }); TIME = est.time();`, english)
        // twice the representative wall: Otto's 5 hours of installation twice, the sheet's preparation twice
        expect([scope.TIME.installation, scope.TIME.preparation, scope.TIME.assembly].map(close)).toEqual([10, 0.45, 0])
    })

    it('scales the work on a component\'s products by the builder\'s hours over the sheet\'s', async () =>
    {
        const { scope } = await run(`studs = collection(box(38, 140, 2400), box(38, 140, 2400).move(600)).product('stud', { component: 'timber_frame_wall' });
            NORM = make.estimate().time(); est = make.estimate(null, { times: ${TIMES}, builder: 'vera' }); TIME = est.time(); COST = est.cost();`, english)
        // 4 crosscuts: 0.15 h in the sheet; Vera takes twice the sheet's preparation
        expect(close(scope.NORM.preparation)).toBe(0.15)
        expect(close(scope.TIME.preparation)).toBe(0.3)
        expect(close(scope.COST.preparation)).toBe(close(4 * 1.5 * 2 * 1.2))
        expect(close(scope.COST.material)).toBe(close(4.8 * 2 * 1.1 * 1.1))
    })

    it('takes the one builder there is, asks which of several, and says when a builder published nothing', async () =>
    {
        const one = await run(`${MASS} est = make.estimate(null, { times: ${TIMES}.filter(r => r.owner === 'otto') }); TIME = est.time(); CHECK = est.check();`, english)
        expect(close(one.scope.TIME.installation)).toBe(5)
        expect(one.scope.CHECK).toEqual([])

        const several = await run(`${MASS} est = make.estimate(null, { times: ${TIMES} }); TIME = est.time(); CHECK = est.check();`, english)
        expect(close(several.scope.TIME.installation)).toBe(3.75)
        expect(several.scope.CHECK.map((i: any) => [i.level, i.message])).toEqual([['error', expect.stringMatching(/the times are of 2 builders \(vera, otto\): say which/)]])

        const nobody = await run(`${MASS} est = make.estimate(null, { times: ${TIMES}, builder: 'nina' }); TIME = est.time(); CHECK = est.check();`, english)
        expect(close(nobody.scope.TIME.installation)).toBe(3.75)
        expect(nobody.scope.CHECK.map((i: any) => i.level)).toEqual(['warning'])

        const without = await run(`${MASS} est = make.estimate(null, { builder: 'vera' }); TIME = est.time(); CHECK = est.check();`, english)
        expect(without.scope.CHECK.map((i: any) => i.message)).toEqual([expect.stringMatching(/give the builders' hours too/)])
    })

    it('reads the times from records: calc.records() with the table of every record', async () =>
    {
        const dataset = { revision: 1, records: [{ owner: 'vera', key: 'timber_frame_wall', rev: 1, version: '1.0.0', visibility: 'public', created: '2026-12-01T10:00:00Z',
            values: {}, data: { times: [{ phase: 'installation', hours: 3 }] } }] }
        const r = await new Runner().load()
        const result: any = await r.execute({
            script: { code: `${MASS} est = make.estimate(null, { times: calc.records('urbuild/builder_times', { table: 'times' }), builder: 'vera' }); TIME = est.time();` },
            content: {
                'make-db:latest': item(englishSnapshot()),
                'records:urbuild/builder_times': { kind: 'records', id: 'urbuild/builder_times', bytes: new TextEncoder().encode(JSON.stringify(dataset)).buffer, version: '1', via: 'public' },
            }, outputs: [] } as any)
        expect(result.errors ?? []).toEqual([])
        expect(close((r.getScope('default') as any).TIME.installation)).toBe(3)
    })
})

describe('make.components(records): component prices published by their scripts', () =>
{
    /** What the components pipeline publishes: per unit (m2), excluding margins. The wall is the
     *  make database's (its tab: 2 m2, 0.2 m3); the roof only the records have. */
    const RECORDS = `[
        { component: 'timber_frame_wall', name: 'Timber frame wall', group: 'walls', unit: 'm2', size: 8.1, volume: 0.1,
          material: 20, onsite: 0, preparation: 3, assembly: 0, installation: 60, finishing: 0,
          'hours preparation': 0.1, 'hours installation': 1.5, 'gwp a1-a3': -30, products: 'sls-38x140', source: 'timberwall standard', 'make db': '2026-11-24.1' },
        { component: 'roof', name: 'Roof', group: 'roofs', unit: 'm2', size: 10, volume: 0.3,
          material: 50, onsite: 0, preparation: 0, assembly: 10, installation: 20, finishing: 0, 'hours assembly': 0.5, 'hours installation': 1, 'make db': '2026-11-24.1' },
    ]`
    const english = { snapshot: englishSnapshot() }

    it('prices a component as a mass by its record, at the size of the make database\'s', async () =>
    {
        const { result, scope } = await run(`make.components(${RECORDS});
            mass = box(1000, 100, 2000).component('timber_frame_wall');
            est = make.estimate(); LINE = est.lines()[0]; TIME = est.time(); CHECK = est.check();
            WALL = make.components().find(c => c.id === 'timber_frame_wall');`, english)
        expect(result.errors ?? []).toEqual([])
        expect(scope.CHECK).toEqual([])
        // the tab's wall: 2 m2 in 0.2 m3, so this mass is 2 m2 of the record
        expect([scope.LINE.costs.material, scope.LINE.costs.preparation, scope.LINE.costs.installation].map(close)).toEqual([40, 6, 120])
        expect([scope.TIME.preparation, scope.TIME.installation].map(close)).toEqual([0.2, 3])
        // the spec: the record's prices, the tab's products and element work
        expect(scope.WALL.record).toEqual({ products: 'sls-38x140', makeDb: '2026-11-24.1' })
        expect(scope.WALL.info.source).toBe('timberwall standard')
        expect(scope.WALL.products.map((p: any) => p.id)).toEqual(['sls-38x140'])
        expect(scope.WALL.element.map((w: any) => w.operation)).toEqual(['install_wall'])
        expect(close(scope.WALL.gwp[0])).toBe(-60)
    })

    it('knows a component only the records have, sized by its record', async () =>
    {
        const { result, scope } = await run(`make.components(${RECORDS});
            mass = box(1000, 300, 2000).component('roof');
            est = make.estimate(); LINE = est.lines()[0]; TIME = est.time(); CHECK = [...est.check(), ...make.check()];`, english)
        expect(result.errors ?? []).toEqual([])
        // its weight comes from products, which a record does not have (yet)
        expect(scope.CHECK.map((i: any) => i.message)).toEqual(['no density or mass in the sheet, so no weight, for: roof'])
        // 0.6 m3 of a roof of 0.3 m3 per m2: 2 m2
        expect([scope.LINE.costs.material, scope.LINE.costs.assembly, scope.LINE.costs.installation].map(close)).toEqual([100, 20, 40])
        expect([scope.TIME.assembly, scope.TIME.installation].map(close)).toEqual([1, 2])
    })

    it('without records the make database prices it, and a record of an older make database is said', async () =>
    {
        const none = await run(`mass = box(1000, 100, 2000).component('timber_frame_wall'); LINE = make.estimate().lines()[0];`, english)
        expect([none.scope.LINE.costs.material, none.scope.LINE.costs.installation].map(close)).toEqual([30, 150])

        const old = await run(`make.components(${RECORDS}.map(r => ({ ...r, 'make db': '2026-11-01.3' }))); CHECK = make.check();`, english)
        expect(old.scope.CHECK.map((i: any) => [i.level, i.message])).toEqual([['warning', expect.stringMatching(/2 component record\(s\) were made with an older make database than 2026-11-24.1: timber_frame_wall \(2026-11-01.3\), roof/)]])
    })

    it('reads them from the record dataset the components pipeline publishes', async () =>
    {
        const rows = [{ component: 'timber_frame_wall', unit: 'm2', size: 8.1, material: 20, installation: 60, 'hours installation': 1.5 }]
        const dataset = { revision: 1, records: [{ owner: 'archiyou', key: 'components', rev: 1, version: '1.0.0', visibility: 'public', created: '2026-12-02T10:00:00Z',
            values: {}, data: { components: rows } }] }
        const r = await new Runner().load()
        const result: any = await r.execute({
            script: { code: `make.components(calc.records('archiyou/components', { table: 'components' }));
                mass = box(1000, 100, 2000).component('timber_frame_wall'); LINE = make.estimate().lines()[0];` },
            content: {
                'make-db:latest': item(englishSnapshot()),
                'records:archiyou/components': { kind: 'records', id: 'archiyou/components', bytes: new TextEncoder().encode(JSON.stringify(dataset)).buffer, version: '1', via: 'public' },
            }, outputs: [] } as any)
        expect(result.errors ?? []).toEqual([])
        expect([(r.getScope('default') as any).LINE.costs.material, (r.getScope('default') as any).LINE.costs.installation].map(close)).toEqual([40, 120])
    })
})

describe('make.component(id, { scripted: true }): the script says all of its work', () =>
{
    const english = { snapshot: englishSnapshot() }
    const STUDS = `studs = collection(box(38, 140, 2400), box(38, 140, 2400).move(600)).product('stud');`

    it('reads no rows of the components tab for it: only what the script adds', async () =>
    {
        // the tab's own row: 2 crosscuts per stud. Scripted, the studs have no work of their own
        // (this sheet has no recipes table), and the script says its crosscuts and the mounting
        const tab = await run(`make.component('timber_frame_wall'); ${STUDS} TIME = make.estimate().time();`, english)
        const bare = await run(`make.component('timber_frame_wall', { scripted: true }); ${STUDS} est = make.estimate(); TIME = est.time(); CHECK = est.check();`, english)
        const said = await run(`make.component('timber_frame_wall', { scripted: true }); ${STUDS}
            make.add('crosscut', { pcs: 4 }); make.add('install_wall', { pcs: 1 }); TIME = make.estimate().time();`, english)
        expect(close(tab.scope.TIME.preparation)).toBe(0.15)
        expect([bare.scope.TIME.preparation, bare.scope.TIME.installation].map(close)).toEqual([0, 0])
        expect(bare.scope.CHECK).toEqual([])
        expect([said.scope.TIME.preparation, said.scope.TIME.installation].map(close)).toEqual([0.15, 3.75])
    })

    it('goes with the shapes into a model that uses the component', async () =>
    {
        const WALL = `make.component('timber_frame_wall', { scripted: true }); ${STUDS} make.add('crosscut', { pcs: 4 });`
        const { result, scope } = await run(`wall = $component('wall').model(); TIME = make.estimate().time();`, { ...english, components: { wall: WALL } })
        expect(result.errors ?? []).toEqual([])
        expect(close(scope.TIME.preparation)).toBe(0.15)
    })
})

describe('builder_times: the script a builder publishes hours with', () =>
{
    const SCRIPT = readFileSync(new URL('../../../src/make/products/scripts/builder_times.js', import.meta.url), 'utf8')

    async function form(params: Record<string, unknown>)
    {
        const r = await new Runner().load()
        const result: any = await r.execute({ script: { code: SCRIPT }, params, content: { 'make-db:latest': item(englishSnapshot()) }, outputs: [] } as any)
        return { result, scope: r.getScope('default') as any }
    }

    it('shows the norm of the make database when the builder sets nothing', async () =>
    {
        const { result, scope } = await form({ COMPONENT: 'timber_frame_wall' })
        expect(result.errors ?? []).toEqual([])
        const row = (phase: string) => scope.times.find((r: any) => r.phase === phase)
        expect(row('preparation')).toMatchObject({ hours: 0.225, 'norm hours': 0.225, cost: 9, own: false })
        expect(row('installation')).toMatchObject({ hours: 3.75, cost: 150, own: false })
        expect(row('assembly')).toMatchObject({ hours: 0, cost: 0 })
        // per m2 of its 2 m2: material 30 +10 %, labour 159 +20 %
        expect(close(scope.normPrice)).toBe(close((30 * 1.1 + 159 * 1.2) / 2))
        expect(close(scope.price)).toBe(close(scope.normPrice))
    })

    it('takes the builder\'s hours, and an estimate with them comes to the same hours and price', async () =>
    {
        const { scope } = await form({ COMPONENT: 'timber_frame_wall', ASSEMBLY: 2, INSTALLATION: 3 })
        const hours = Object.fromEntries(scope.times.map((r: any) => [r.phase, r.hours]))
        expect(hours).toMatchObject({ preparation: 0.225, assembly: 2, installation: 3 })
        // assembly at the labour rate (the sheet has none), installation at the sheet's cost per hour
        expect(close(scope.price)).toBe(close((30 * 1.1 + (9 + 2 * 40 + 150 * 3 / 3.75) * 1.2) / 2))

        // as a record: the rows of her table, with whose and which component in front
        const times = JSON.stringify(scope.times.map((r: any) => ({ owner: 'vera', key: 'timber_frame_wall', ...r })))
        const estimate = await run(`mass = box(1000, 100, 2000).component('timber_frame_wall');
            est = make.estimate(null, { times: ${times}, builder: 'vera' }); TIME = est.time(); COST = est.cost();`, { snapshot: englishSnapshot() })
        expect([estimate.scope.TIME.preparation, estimate.scope.TIME.assembly, estimate.scope.TIME.installation].map(close)).toEqual([0.225, 2, 3])
        expect(close(estimate.scope.COST.total / 2)).toBe(close(scope.price))
    })

    it('says so when the make database has no such component', async () =>
    {
        const { result } = await form({ COMPONENT: 'kitchen' })
        expect(JSON.stringify(result.errors)).toMatch(/has no component 'kitchen'/)
    })
})
