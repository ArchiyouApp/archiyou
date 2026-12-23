import { describe, it, expect, vi, afterEach } from 'vitest'
import { snapshotFromTables, type MakeDbSnapshot } from '../../../../src/make/db'
import { Script } from '../../../../src/Script'
import { Runner } from '../../../../src/runner/Runner'
import { componentDataCode, readComponentData, COMPONENT_DATA_OUTPUT } from '../../../../src/make/parts'
import { makeManifest } from '../../../../src/execution/manifest'
import { presetSnapshotCode, readPresetSnapshot, SNAPSHOT_OUTPUTS } from '../../../../src/make/parts/component'

/**
 *  make.parts(): the parts of a model as a table, and its views. A small make database: studs,
 *  a sheathing board, tape; a recipe for studs (crosscut twice, position once) and for boards
 *  (fasten 10 per m2); a labour factor of 1.5.
 */
function snapshot(): MakeDbSnapshot
{
    return snapshotFromTables({
        version: '2026-12-03.1',
        date: new Date('2026-12-03T10:00:00Z'),
        source: { sheet: 'test', title: 'TEST' },
        tables: {
            materials: [
                ['material_id', 'name', 'application', 'density (kg/m3)', 'thermal conductivity λ (W/(m·K))'],
                ['softwood_structural', 'Spruce C24', 'structural_timber', 450, 0.13],
                ['woodfiber', 'Wood fibre', 'insulation', 250, 0.048],
            ],
            products: [
                ['product_group', 'product_id', 'term', 'type', 'short', 'form', 'material', 'thickness', 'width', 'height', 'length', 'price', 'price unit', 'price per base unit', 'price per m2'],
                ['SLS', 'sls-38x140', 'Structural stud C24 38x140', 'Structural stud', 'SLS', 'beam', 'softwood_structural', '', 38, 140, 5400, 2, 'm', 10.8, ''],
                ['SHEATHING', 'woodfiber-16', 'Wood fibre board 16', 'Wood fibre board', 'Wood fibre', 'board', 'woodfiber', 16, 600, '', 2500, '', '', 12, 8],
                ['TAPE', 'tape-60', 'Tape 60 mm', 'Tape', 'Tape', 'roll', '', '', 60, '', 25000, 0.5, 'm', 12.5, ''],
            ],
            operations: [
                ['name', 'phase', 'work unit', 'time (seconds)', 'cost (EUR per work unit)'],
                ['crosscut', 'preparation', 'pcs', 90, 1.5],
                ['position', 'assembly', 'pcs', 60, 1],
                ['fasten', 'assembly', 'm2', 120, 2],
                ['tape', 'finishing', 'm', 30, 0.5],
                ['install_wall', 'installation', 'pcs', 9000, 150],
            ],
            recipes: [
                ['form', 'product_group', 'operation', 'phase', 'per', 'factor'],
                ['', 'SLS', 'crosscut', '', 'pcs', 2],
                ['', 'SLS', 'position', '', 'pcs', 1],
                ['', 'SHEATHING', 'fasten', '', 'area', 1],
                ['roll', '', 'tape', '', 'length', 1],
            ],
        },
        settings: { 'settings.rate_labor': 40, 'settings.labor_factor': 1.5, 'outputs.margins.material': 10, 'outputs.margins.labor': 10, 'outputs.margins.general': 0,
            'outputs.waste': [['beam', 0.1], ['board', 0.05]] },
    })
}

const item = (s: MakeDbSnapshot) => ({ kind: 'make-db', id: 'latest', bytes: new TextEncoder().encode(JSON.stringify(s)).buffer, version: s.version, via: 'public' })
async function run(code: string, components: Record<string, string> = {})
{
    const r = await new Runner().load()
    r.linkComponentScripts(Object.entries(components).map(([name, code]) => Script.fromData({ name, code }) as Script))
    const result: any = await r.execute({ script: { code }, content: { 'make-db:latest': item(snapshot()) }, outputs: [] } as any)
    return { result, scope: r.getScope('default') as any, runner: r }
}
const close = (v: number, d = 4) => Math.round(v * 10 ** d) / 10 ** d
const rowsOf = (table: any) => table.toData()

/** A wall of 2 studs and a board, and the work on it as a whole */
const WALL = `
    layer('frame');
    studs = collection(box(38, 140, 2400), box(38, 140, 2400).move(600)).product('stud');
    layer('sheathing');
    board = box(16, 600, 2400).move(300, 100).product('woodfiber-16');
    make.add('tape-60', { length: 4.8 });
    make.add('install_wall', { pcs: 1 }, { per: 'element' });
`

describe('make.parts()', () =>
{
    it('has a row per part and per addition, with the product, material and quantities', async () =>
    {
        const { result, scope } = await run(WALL + `
            house = make.parts(); ROWS = house.rows(); CHECK = house.check();
        `)
        expect(result.errors ?? []).toEqual([])
        const rows = scope.ROWS.map((r: any) => [r.kind, r.product || r.operation, r.material, r.group.join('/'), r.per])
        expect(rows).toEqual([
            ['part', 'sls-38x140', 'softwood_structural', 'frame', 'unit'],
            ['part', 'sls-38x140', 'softwood_structural', 'frame', 'unit'],
            ['part', 'woodfiber-16', 'woodfiber', 'sheathing', 'unit'],
            ['added', 'tape-60', '', '', 'unit'],
            ['added', 'install_wall', '', '', 'element'],
        ])
        expect(scope.ROWS[0].quantities).toEqual({ pcs: 1, length: 2.4, area: 0, volume: close(0.038 * 0.14 * 2.4, 9), cut_length: 0 })
        expect(scope.ROWS[0].shape).toBeTruthy()
        // the tape has no density
        expect(scope.CHECK.map((i: any) => i.message)).toEqual(['no density or mass in the make database, so no weight: tape-60'])
    })

    it('weighs the parts and adds up the work their recipes give, at the labour factor', async () =>
    {
        const { scope } = await run(WALL + `
            house = make.parts(); W = house.weight(); V = house.volume(); H = house.hours();
            OPS = house.operations().toData(); PRODUCTS = house.products().toData(); MATERIALS = house.materials().toData();
        `)
        const studs = 2 * 0.038 * 0.14 * 2.4
        const board = 0.016 * 0.6 * 2.4
        expect(close(scope.W)).toBe(close(studs * 450 + board * 250))
        expect(close(scope.V)).toBe(close(studs + board))
        // crosscut 2 x 2 studs x 90 s, position 2 x 60 s, fasten 1.44 m2 x 120 s, tape 4.8 m x 30 s (its form's recipe), install_wall 9000 s; x 1.5
        const hours = (4 * 90 + 2 * 60 + 1.44 * 120 + 4.8 * 30 + 9000) / 3600 * 1.5
        expect(close(scope.H)).toBe(close(hours))
        expect(scope.OPS.map((o: any) => [o.operation, o.phase, o.amount, o.from])).toEqual([
            ['crosscut', 'preparation', 4, 'recipes/SLS'],
            ['position', 'assembly', 2, 'recipes/SLS'],
            ['fasten', 'assembly', 1.44, 'recipes/SHEATHING'],
            ['install_wall', 'installation', 1, 'added'],
            ['tape', 'finishing', 4.8, 'recipes/roll'],
        ])
        expect(scope.PRODUCTS.map((p: any) => [p.product, p.pcs, p.m, p.m2, p.waste])).toEqual([
            ['sls-38x140', 2, 4.8, 0, 0.1],
            ['woodfiber-16', 1, 0, 1.44, 0.05],
            ['tape-60', 0, 4.8, 0, 0],
        ])
        expect(scope.MATERIALS.map((m: any) => [m.material, m.parts])).toEqual([['softwood_structural', 2], ['woodfiber', 1]])
    })

    it('lays the rows of a product\'s groups and its own over those of its form; a factor of 0 takes one out', async () =>
    {
        const s = snapshot()
        s.tables.recipes = [
            { form: 'beam', product_group: '', operation: 'crosscut', phase: '', per: 'pcs', factor: 2 },
            { form: 'beam', product_group: '', operation: 'position', phase: '', per: 'pcs', factor: 1 },
            { form: '', product_group: 'SLS', operation: 'crosscut', phase: '', per: 'pcs', factor: 3 },
            { form: '', product_group: 'SLS', operation: 'fasten', phase: '', per: 'area', factor: 1 },
            { form: '', product_group: 'sls-38x140', operation: 'position', phase: '', per: 'pcs', factor: 0 },
        ]
        const r = await new Runner().load()
        await r.execute({ script: { code: `stud = box(38, 140, 2400).product('stud'); OPS = make.parts().operations().toData().map(o => [o.operation, o.amount, o.from]);` },
            content: { 'make-db:latest': item(s) }, outputs: [] } as any)
        // the beam's crosscut at the group's factor, the group's own operation added, the product's position taken out
        expect((r.getScope('default') as any).OPS).toEqual([['crosscut', 3, 'recipes/beam+SLS+sls-38x140']])
    })

    it('takes the recipe of a product\'s form when neither it nor its groups have one', async () =>
    {
        const { scope } = await run(`
            post = box(38, 140, 2400).product('stud', { recipe: 'tape-60' });
            OPS = make.parts().operations().toData().map(o => [o.operation, o.from]);
        `)
        // the tape has no recipe of its own, nor its group: its form's ('roll')
        expect(scope.OPS).toEqual([['tape', 'recipes/roll']])
    })

    it('names part managers after their variables, and groups combined parts by those names', async () =>
    {
        const { scope } = await run(`
            layer('south');
            s = box(38, 140, 2400).product('stud');
            layer('north');
            n = collection(box(38, 140, 2400), box(38, 140, 2400).move(600)).product('stud');
            southWall = make.parts(s);
            northWall = make.parts(n);
            walls = make.parts(southWall, northWall);
            house = make.parts(walls);
            NAMES = [southWall.name(), walls.name(), walls.label(), southWall.label()];
            GROUPS = house.rows().map(r => r.group.join('/'));
            BY = house.by('group').products().toData();
            BY2 = house.by('group', { depth: 2 }).products().toData();
            TABLES = calc.tables();
            NAMED = make.parts(s).name('Front').name();
        `)
        expect(scope.NAMES).toEqual(['southWall', 'walls', 'Walls', 'South wall'])
        expect(scope.GROUPS).toEqual(['walls/southWall/south', 'walls/northWall/north', 'walls/northWall/north'])
        expect(scope.BY.map((p: any) => [p.group, p.product, p.pcs])).toEqual([['walls', 'sls-38x140', 3]])
        expect(scope.BY2.map((p: any) => [p.group, p.pcs])).toEqual([['walls/southWall', 1], ['walls/northWall', 2]])
        expect(scope.TABLES).toEqual(expect.arrayContaining(['house products by group']))
        expect(scope.NAMED).toBe('Front')
    })

    it('filters by a column, a group and a tag; a view asked again replaces its table', async () =>
    {
        const { result, scope } = await run(WALL + `
            house = make.parts();
            timber = house.where({ material: 'softwood_structural' });
            T = timber.rows().length;
            F = house.layer('sheathing').rows().map(r => r.product);
            FORMS = house.where({ form: ['board', 'roll'] }).rows().map(r => r.product);
            house.tag('stage', '1');
            TAGGED = house.by('stage').products().toData().map(p => p.stage);
            house.products(); house.products();
            JSON1 = house.toJSON();
        `)
        expect(result.errors ?? []).toEqual([])
        expect(scope.T).toBe(2)
        expect(scope.F).toEqual(['woodfiber-16'])
        expect(scope.FORMS).toEqual(['woodfiber-16', 'tape-60'])
        expect(new Set(scope.TAGGED)).toEqual(new Set(['1']))
        expect(scope.JSON1.format).toBe(1)
        expect(scope.JSON1.makeDb).toBe('2026-12-03.1')
        expect(scope.JSON1.rows[0].shape).toBeUndefined()
        expect(JSON.parse(JSON.stringify(scope.JSON1)).rows).toHaveLength(5)
    })

    it('takes what a component script added with its shapes: a component used twice brings it twice', async () =>
    {
        const WALLSCRIPT = `
            make.component('timber_frame_wall', { scripted: true });
            studs = collection(box(38, 140, 2400), box(38, 140, 2400).move(600)).product('stud');
            make.add('install_wall', { pcs: 1 }, { per: 'element' });
        `
        const { result, scope } = await run(`
            a = $component('wallscript').model();
            b = $component('wallscript').model().moveX(3000);
            house = make.parts();
            OPS = house.operations().toData();
            COMPONENTS = [...new Set(house.rows().map(r => r.component))];
        `, { wallscript: WALLSCRIPT })
        expect(result.errors ?? []).toEqual([])
        expect(scope.OPS.find((o: any) => o.operation === 'install_wall').amount).toBe(2)
        expect(scope.COMPONENTS).toEqual(['timber_frame_wall'])
    })

    it('keeps the shapes of a collection that are in none of its groups', async () =>
    {
        const { scope } = await run(`
            all = collection(box(38, 140, 2400).product('stud'), box(38, 140, 2400).move(600).product('stud'));
            all.addGroup('left', all.first());
            N = make.parts(all).rows().map(r => r.group.join('/'));
        `)
        expect(scope.N).toEqual(['left', ''])
    })

    it('says what to saw and to buy', async () =>
    {
        const { scope } = await run(WALL + `
            house = make.parts(); CUTS = house.cuts().toData(); ORDER = house.orderLines();
        `)
        expect(scope.CUTS).toEqual([{ product: 'sls-38x140', description: 'Structural stud 38x140', 'stock (mm)': 5400, 'parts (mm)': '2400 + 2400', 'rest (mm)': 596 }])
        // 1.44 m2 of board + 5 % waste is more than one board of 1.5 m2. A roll added by length is
        // not in the order list (as before: orderOf() counts a roll by its area)
        expect(scope.ORDER.map((l: any) => [l.product, l.quantity, l.unit])).toEqual([['sls-38x140', 1, 'pcs'], ['woodfiber-16', 2, 'pcs']])
    })
})

describe('prices of parts', () =>
{
    // the wall: 4.8 m of stud at 2 / m, 1.44 m2 of board at 8 / m2, 4.8 m of tape at 0.5 / m;
    // waste: beam 10 %, board 5 %, roll none
    const MATERIAL = 4.8 * 2 * 1.1 + 1.44 * 8 * 1.05 + 4.8 * 0.5
    const HOURS = (4 * 90 + 2 * 60 + 1.44 * 120 + 4.8 * 30 + 9000) / 3600 * 1.5

    it('prices material with its waste and labour at the rate, with margins, surcharges added up and VAT on the whole', async () =>
    {
        const { result, scope } = await run(WALL + `
            house = make.parts(); C = house.cost(); S = make.settings();
            P = house.prices().toData();
        `)
        expect(result.errors ?? []).toEqual([])
        expect(scope.S.rate).toBe(40)
        expect(scope.S.surcharges).toEqual({ overhead: 5, profit: 8, project: 2, risk: 3, site: 2 })
        expect(close(scope.C.material)).toBe(close(MATERIAL))
        expect(close(scope.C.hours)).toBe(close(HOURS))
        expect(close(scope.C.labor)).toBe(close(HOURS * 40))
        const subtotal = MATERIAL * 1.1 + HOURS * 40 * 1.1
        expect(close(scope.C.subtotal)).toBe(close(subtotal))
        expect(close(scope.C.surcharges.profit)).toBe(close(subtotal * 0.08))
        expect(close(scope.C.excl_vat)).toBe(close(subtotal * 1.2))
        expect(close(scope.C.total)).toBe(close(subtotal * 1.2 * 1.21))
        const stud = scope.P.find((l: any) => l.id === 'sls-38x140')
        expect([stud.kind, stud.quantity, stud.unit, stud['cost (EUR)'], stud.source]).toEqual(['product', 4.8, 'm', 10.56, 'catalog'])
        const install = scope.P.find((l: any) => l.id === 'install_wall')
        expect([install.hours, install['cost (EUR)'], install['price (EUR)'], install.source]).toEqual([3.75, 150, 165, 'time: catalog, rate: make db 2026-12-03.1'])
    })

    it('the cost per unit of work in the make database is its time x the labour factor x the rate', () =>
    {
        const s = snapshot()
        const rate = Number(s.settings['settings.rate_labor']), factor = Number(s.settings['settings.labor_factor'])
        s.tables.operations.forEach(op => expect(close(Number(op['cost (EUR per work unit)']))).toBe(close(Number(op['time (seconds)']) / 3600 * factor * rate)))
    })

    it('takes the run\'s own settings, and says what is no setting', async () =>
    {
        const own = await run(WALL + `
            make.settings({ rate: 50, margins: { labor: 0, material: 0 }, surcharges: { profit: 0 } });
            house = make.parts(); C = house.cost(); SOURCE = make.pricing().sourceOf('rate');
        `)
        expect(close(own.scope.C.labor)).toBe(close(HOURS * 50))
        expect(close(own.scope.C.subtotal)).toBe(close(MATERIAL + HOURS * 50))
        expect(close(own.scope.C.excl_vat)).toBe(close((MATERIAL + HOURS * 50) * 1.12))
        expect(own.scope.SOURCE).toBe('settings')
        const wrong = await run(`make.settings({ hourly: 50 })`)
        expect(wrong.result.errors[0].message).toContain("'hourly' is no setting. There are: currency, locality, rate, labor_factor, margins, surcharges, vat, waste")
        const group = await run(`make.settings({ margins: { labour: 5 } })`)
        expect(group.result.errors[0].message).toContain("'margins.labour' is no setting. margins has: material, labor, general")
    })

    it('lays a builder\'s own over the defaults, and says which numbers are theirs', async () =>
    {
        const { result, scope } = await run(WALL + `
            vera = make.pricing({ label: 'vera', settings: { rate: 52 }, operations: { install_wall: { time: 1800 } }, products: [{ product: 'sls-38x140', price: 3 }] });
            house = make.parts();
            P = house.prices(vera).toData(); C = house.cost(vera); D = house.cost();
        `)
        expect(result.errors ?? []).toEqual([])
        const stud = P(scope, 'sls-38x140'), install = P(scope, 'install_wall'), crosscut = P(scope, 'crosscut')
        expect([stud['cost (EUR)'], stud.source]).toEqual([close(4.8 * 3 * 1.1, 2), 'vera'])
        expect([install.hours, install['cost (EUR)'], install.source]).toEqual([0.75, 39, 'time: vera, rate: vera'])
        expect(crosscut.source).toBe('time: catalog, rate: vera')
        // what vera did not say stays the make database's
        expect(close(scope.D.material - scope.C.material)).toBe(close(4.8 * 2 * 1.1 - 4.8 * 3 * 1.1))
    })

    it('says which options offer() has', async () =>
    {
        const { result } = await run(WALL + `make.parts().offer({ phase: true })`)
        expect(result.errors[0].message).toContain("offer(): 'phase' is no option. There are: phases, pricing, area")
    })

    it('shows the price per m2 of an area under the total, and follows the total', async () =>
    {
        const { result, scope } = await run(WALL + `
            O = make.parts().offer({ area: 12.5 }); FOOT = O.computeFooterRows().map(f => f.values);
            C = make.parts().cost();
            try { make.parts().offer({ area: 0 }) } catch(e) { ZERO = e.message }
        `)
        expect(result.errors ?? []).toEqual([])
        const last = scope.FOOT[scope.FOOT.length - 1]
        // the area in the row's quantity, a field where the offer ends up
        expect([last.description, last.quantity, last.unit]).toEqual(['Price per m2', 12.5, 'm2'])
        expect(close(last['price (EUR)'])).toBe(close(scope.C.total / 12.5))
        expect(scope.O.vars().area).toBe(12.5)
        scope.O.vars({ vat: 0 })
        const foot = scope.O.computeFooterRows().map((f: any) => f.values)
        expect(close(foot[foot.length - 1]['price (EUR)'])).toBe(close((scope.C.total - scope.C.vat) / 12.5))
        expect(scope.ZERO).toContain('the area is a number of m2 above 0')
    })

    it('makes an offer per group, whose groups add up to the total', async () =>
    {
        const { scope } = await run(WALL + `
            layer('roof');
            rafters = collection(box(38, 140, 3000), box(38, 140, 3000).move(600)).product('stud');
            house = make.parts();
            O = house.by('group').offer(); ROWS = O.toData(); FOOT = O.computeFooterRows().map(f => f.values);
            OP = house.by('group').offer({ phases: true }); PROWS = OP.toData();
            OV = house.by('group').offer(make.pricing({ label: 'vera', settings: { rate: 52 } }), { phases: true });
            C = house.cost();
            GROUPS = ['frame', 'sheathing', 'roof', '(none)'].map(g => house.where(r => (r.group[0] ?? '(none)') === g).cost().subtotal);
        `)
        // a line per group by its name; what it is made of by short name and size, without the tape
        expect(scope.ROWS.map((r: any) => [r.group, r.description])).toEqual([['Frame', 'SLS 38x140'], ['Sheathing', 'Wood fibre 16'], ['Roof', 'SLS 38x140'], ['House', '']])
        expect(close(scope.GROUPS.reduce((a: number, b: number) => a + b, 0))).toBe(close(scope.C.subtotal))
        const foot = Object.fromEntries(scope.FOOT.map((v: any) => [v.description, v['price (EUR)']]))
        expect(close(foot['Subtotal'])).toBe(close(scope.C.subtotal))
        expect(close(foot['Overhead'])).toBe(close(scope.C.surcharges.overhead))
        expect(close(foot['VAT'])).toBe(close(scope.C.vat))
        // the percentages in the rows: quantity and unit
        expect(scope.FOOT.filter((v: any) => v.unit === '%').map((v: any) => [v.description, v.quantity])).toContainEqual(['VAT', 21])
        expect(close(foot['Total incl. VAT'])).toBe(close(scope.C.total))
        // for the client: what, how much and the prices; no hours, no price per unit
        const shown = scope.O.columns().filter((c: string) => !scope.O.style().columns[c]?.hidden)
        expect(shown.slice(-6)).toEqual(['description', 'quantity', 'unit', 'material', 'labor', 'price (EUR)'])
        // per unit of the quantity, hidden: the amounts are the quantity times these
        expect(scope.O.columns().filter((c: string) => !shown.includes(c))).toEqual(['material per unit', 'labor per unit'])
        expect(close(scope.ROWS.reduce((t: number, r: any) => t + r.labor, 0))).toBe(close(scope.C.labor))
        expect(scope.O.vars().rate).toBeUndefined() // the labour is the hours at the rate: no column a formula could reach

        // phases: the labour per phase of the work, in building order, together the labour of the
        // parts, and the same prices
        const PHASES = ['onsite', 'preparation', 'assembly', 'installation', 'finishing']
        expect(scope.OP.columns().filter((c: string) => !scope.OP.style().columns[c]?.hidden).slice(-7)).toEqual(['material', ...PHASES, 'price (EUR)'])
        const labor = (rows: Array<any>) => rows.reduce((t: number, r: any) => t + PHASES.reduce((u, ph) => u + r[ph], 0), 0)
        expect(close(labor(scope.PROWS))).toBe(close(scope.C.labor))
        expect(close(scope.PROWS.reduce((t: number, r: any) => t + r.installation, 0))).toBe(close(scope.C.phases.installation ?? 0))
        const priceOf = (rows: Array<any>) => rows.reduce((t: number, r: any) => t + r['price (EUR)'], 0)
        expect(close(priceOf(scope.PROWS))).toBe(close(scope.C.subtotal))
        // a margin still follows
        const m = scope.OP.vars().margins
        scope.OP.vars({ margins: { ...m, labor: m.labor + 100 } })
        expect(close(priceOf(scope.OP.toData()) - scope.C.subtotal)).toBe(close(scope.C.labor * (1 + m.general / 100)))
        // a pricing and the options together: the builder's rate
        expect(close(labor(scope.OV.toData()))).toBe(close(scope.C.labor * 52 / 40))
    })
})

const P = (scope: any, id: string) => scope.P.find((l: any) => l.id === id)

/** A component script: a wall of 2400 x 2000 with two plates and studs every 600, its work per element */
const COMPONENT = `
    $PARAMS.define('WIDTH', 'number', { default: 2400, min: 600, max: 6000 });
    $PARAMS.preset('short', { WIDTH: 1200 }, { label: 'Short wall', component: 'short_wall' });
    make.component('test_wall', { unit: 'm2' });
    layer('frame');
    plates = collection(box($WIDTH, 140, 38).move($WIDTH / 2, 0, 19), box($WIDTH, 140, 38).move($WIDTH / 2, 0, 2000 - 19));
    studs = collection(...Array.from({ length: Math.floor($WIDTH / 600) + 1 }, (_, i) => box(38, 140, 2000 - 76).move(19 + i * ($WIDTH - 38) / Math.floor($WIDTH / 600), 0, 1000)));
    plates.product('stud', { per: 'element' });
    studs.product('stud', { per: 'length' });
    make.add('install_wall', { pcs: 1 }, { per: 'element' });
`

describe('what a component publishes', () =>
{
    it('its parts, the measures of the element and what it is, per preset, handed over as a table of one cell', async () =>
    {
        const r = await new Runner().load()
        const result: any = await r.execute({ script: { code: componentDataCode(COMPONENT) }, content: { 'make-db:latest': item(snapshot()) }, outputs: [COMPONENT_DATA_OUTPUT] } as any)
        expect(result.errors ?? []).toEqual([])
        const data = readComponentData(result.outputs)!
        expect(data).not.toBeNull()
        expect([data.component, data.preset, data.unit, data.makeDb]).toEqual(['test_wall', null, 'm2', '2026-12-03.1'])
        expect([data.measures.length, data.measures.height, data.measures.thickness].map(v => close(v, 3))).toEqual([2.4, 2, 0.14])
        expect(close(data.measures.area)).toBe(4.8)
        const rows = data.parts.rows
        expect(rows.filter(r => r.per === 'element' && r.kind === 'part').map(r => r.along)).toEqual(['length', 'length'])
        expect(new Set(rows.filter(r => r.per === 'length').map(r => r.along))).toEqual(new Set(['height']))
        expect(rows.find(r => r.operation === 'install_wall')!.per).toBe('element')
        expect(data.presets).toEqual({ short: { values: { WIDTH: 1200 }, options: { label: 'Short wall', component: 'short_wall' } } })
        expect(data.summary.weight).toBeGreaterThan(0)
        // and as its preset: by name, with the preset's values
        const short: any = await (await new Runner().load()).execute({ script: { code: componentDataCode(COMPONENT) }, content: { 'make-db:latest': item(snapshot()) },
            params: { WIDTH: 1200 }, preset: 'short', outputs: [COMPONENT_DATA_OUTPUT] } as any)
        const own = readComponentData(short.outputs)!
        expect([own.component, own.preset, own.label, close(own.measures.area)]).toEqual(['short_wall', 'short', 'Short wall', 2.4])
    })
})

describe('a component\'s parts, scaled', () =>
{
    const qOf = (rows: any[], id: string) => rows.filter(r => (r.product || r.operation) === id && (id !== 'sls-38x140' || true))
    const sum = (rows: any[], key: string) => Math.round(rows.reduce((t, r) => t + r.quantities[key], 0) * 1000) / 1000
    const studs = (rows: any[]) => rows.filter(r => r.per === 'length')
    const plates = (rows: any[]) => rows.filter(r => r.per === 'element' && r.kind === 'part')

    it('runs a component that published none, and says so only for an authored one', async () =>
    {
        const { result, scope } = await run(`
            wall = $component('wallscript').parts();
            INFO = wall.info(); ROWS = wall.rows(); CHECK = make.check();
        `, { wallscript: COMPONENT })
        expect(result.errors ?? []).toEqual([])
        expect([scope.INFO.component, scope.INFO.unit, scope.INFO.source, close(scope.INFO.measures.area)]).toEqual(['test_wall', 'm2', 'run', 4.8])
        expect(studs(scope.ROWS)).toHaveLength(5)
        expect(scope.CHECK).toEqual([])
    })

    it('scales it to a shape that stands for it as to the numbers of its size: the same parts', async () =>
    {
        const { result, scope } = await run(`
            wall = $component('wallscript').parts();
            box(4800, 140, 3000).component($component('wallscript'));
            q = (pm) => pm.rows().map(r => [r.product || r.operation, r.per, ...['pcs', 'length', 'area'].map(k => Math.round(r.quantities[k] * 1e6) / 1e6)]);
            SHAPE = q(make.parts());
            AREA = q(wall.scaleToArea(14.4, { length: 4.8, height: 3, thickness: 0.14 }));
            VOLUME = q(wall.scaleToVolume(2.016, { length: 4.8, height: 3 }));
            try { box(1000, 140, 2000).component(wall.scaleToArea(2)) } catch(e) { PARTS = e.message }
            try { box(1000, 140, 2000).component('wallscript') } catch(e) { NAME = e.message }
        `, { wallscript: COMPONENT })
        expect(result.errors ?? []).toEqual([])
        expect(scope.AREA).toEqual(scope.SHAPE)
        expect(scope.VOLUME).toEqual(scope.SHAPE)
        // 4.8 m of a wall made 2.4 m long: two elements, each with its two plates, studs twice as long
        const of = (per: string, k: number) => scope.SHAPE.filter((r: any) => r[1] === per).reduce((t: number, r: any) => t + r[k], 0)
        expect(close(of('element', 2))).toBe(4 + 2)
        expect(close(of('length', 2))).toBe(10)
        expect(scope.PARTS).toContain("give the component itself, $component('...'), not its parts")
        expect(scope.NAME).toContain(".component($component('wallscript'))")
    })

    it('scales to an area in proportion: elements of its own size side by side, or the sides given', async () =>
    {
        const { result, scope } = await run(`
            wall = $component('wallscript').parts();
            TWO = wall.scaleToArea(9.6).rows();
            SIDES = wall.scaleToArea(9.6, { length: 4.8, height: 2 }).rows();
            HIGH = wall.scaleToArea(9.6, { height: 4 }).rows();
            ONE = wall.rows();
            TIMES = wall.times(3).rows();
            try { wall.scaleToArea(9.6, { elements: 2 }) } catch(e) { SIDE = e.message }
            try { wall.scaleToArea(9.6).cuts() } catch(e) { CUTS = e.message }
        `, { wallscript: COMPONENT })
        expect(result.errors ?? []).toEqual([])
        // twice the wall: two elements, so their work, plates and studs twice
        expect(sum(qOf(scope.TWO, 'install_wall'), 'pcs')).toBe(2)
        expect(sum(plates(scope.TWO), 'pcs')).toBe(4)
        expect(sum(plates(scope.TWO), 'length')).toBe(9.6)
        expect(sum(studs(scope.TWO), 'pcs')).toBe(10)
        expect(scope.SIDES.map((r: any) => r.quantities)).toEqual(scope.TWO.map((r: any) => r.quantities))
        // as high instead: one element as long, its studs twice as long
        expect(sum(qOf(scope.HIGH, 'install_wall'), 'pcs')).toBe(1)
        expect(sum(studs(scope.HIGH), 'pcs')).toBe(5)
        expect(sum(studs(scope.HIGH), 'length')).toBe(close(sum(studs(scope.ONE), 'length') * 2, 3))
        expect(sum(plates(scope.HIGH), 'length')).toBe(4.8)
        expect(sum(studs(scope.TIMES), 'pcs')).toBe(15)
        expect(scope.SIDE).toContain("'elements' is no side")
        expect(scope.CUTS).toContain('scaled from a component')
    })

    it('knows how much of the component its parts make, and an offer line shows it', async () =>
    {
        const { result, scope } = await run(`
            wall = $component('wallscript').parts();
            Q = [wall.quantity(), wall.scaleToArea(9.6).quantity(), wall.times(3).quantity()];
            walls = wall.scaleToArea(9.6);
            more = wall.scaleToArea(4.8);
            boards = make.parts([{ product: 'woodfiber-16', area: 2 }, { product: 'woodfiber-16', area: 1 }, { product: 'tape-60', length: 4 }]);
            mixed = make.parts([{ product: 'woodfiber-16', area: 2 }, { product: 'sls-38x140', length: 3 }]);
            BOTH = make.parts(walls, more).quantity();
            house = make.parts(walls, boards, mixed);
            HOUSE = house.quantity();
            O = house.by('group').offer(); ROWS = O.toData();
        `, { wallscript: COMPONENT })
        expect(result.errors ?? []).toEqual([])
        // one element as it was made (2.4 x 2 m), what it was scaled to, three elements
        expect(scope.Q.map((q: any) => [close(q.value), q.unit])).toEqual([[4.8, 'm2'], [9.6, 'm2'], [14.4, 'm2']])
        expect([close(scope.BOTH.value), scope.BOTH.unit]).toEqual([14.4, 'm2'])
        expect(scope.HOUSE).toBeNull() // parts given as rows are of no component
        // a component's line by what it was scaled to; products of one unit added up (the tape left
        // out, as in the description); products of different units none
        const line = (group: string) => scope.ROWS.find((r: any) => r.group === group)
        expect([line('Walls').quantity, line('Walls').unit]).toEqual([9.6, 'm2'])
        expect([line('Boards').quantity, line('Boards').unit]).toEqual([3, 'm2'])
        expect([line('Mixed').quantity, line('Mixed').unit]).toEqual(['', ''])
    })

    it('a shape that stands for a component brings its parts, fitted to it, in its own group', async () =>
    {
        const { result, scope } = await run(`
            layer('walls');
            south = box(4800, 140, 2000).name('south').component($component('wallscript'));
            house = make.parts();
            GROUPS = [...new Set(house.rows().map(r => r.group.join('/')))];
            STUDS = house.rows().filter(r => r.per === 'length').reduce((t, r) => t + r.quantities.pcs, 0);
        `, { wallscript: COMPONENT })
        expect(result.errors ?? []).toEqual([])
        expect(scope.GROUPS).toEqual(['walls/frame', 'walls'])
        expect(scope.STUDS).toBe(10)
    })

    it('are made by the run for its documents, when the script asks both: the component runs once', async () =>
    {
        const withDoc = `${COMPONENT}\n docs.create('spec').page('p').text('wall');`
        const runs = vi.spyOn(Runner.prototype, '_executeComponentScript')
        try
        {
            const { result, scope } = await run(`
                a = $component('wallscript').get('default/model', 'default/docs');
                KEYS = Object.keys(a).sort();
                AREA = $component('wallscript').parts().info().measures.area;
                // another preset is another run, for its documents and for its parts
                $component('wallscript').preset('short').get('default/model', 'default/docs');
                SHORT = $component('wallscript').preset('short').parts().info();
            `, { wallscript: withDoc })
            expect(result.errors ?? []).toEqual([])
            // its documents with the parts, and those of the preset; and once at its defaults, to
            // learn the preset's values (it declares them in its code)
            expect(runs.mock.calls.map(([q]: any) => [q.preset ?? '', q.outputs.some((o: string) => o.includes('/docs/'))]))
                .toEqual([['', true], ['', false], ['short', true]])
            expect(scope.KEYS).toEqual(['docs', 'model']) // not the tables it was not asked for
            expect(close(scope.AREA)).toBe(4.8)
            expect([scope.SHORT.component, close(scope.SHORT.measures.area)]).toEqual(['short_wall', 2.4])
        }
        finally { runs.mockRestore() }
    })

    it('are named by presets(): the stored ones without a run, else those its code declares', async () =>
    {
        // stored as the editor saves them: the param, with its value
        const width = (v: number) => ({ WIDTH: { name: 'WIDTH', type: 'number', default: 2400, _value: v, schema: { type: 'number', default: 2400 } } })
        const runs = vi.spyOn(Runner.prototype, '_executeComponentScript')
        try
        {
            const r = await new Runner().load()
            r.linkComponentScripts([
                Script.fromData({ name: 'declared', code: COMPONENT }) as Script,
                Script.fromData({ name: 'stored', code: COMPONENT, presets: { tall: width(3000), wide: width(5000) } } as any) as Script,
            ])
            const result: any = await r.execute({ script: { code: `
                STORED = $component('stored').presets();
                DECLARED = $component('declared').presets();
                AGAIN = $component('declared').params({ WIDTH: 900 }).preset('short').presets();
            ` }, content: { 'make-db:latest': item(snapshot()) }, outputs: [] } as any)
            const scope = r.getScope('default') as any
            expect(result.errors ?? []).toEqual([])
            expect(scope.STORED).toEqual(['tall', 'wide'])
            expect(scope.DECLARED).toEqual(['short'])
            expect(scope.AGAIN).toEqual(['short'])
            // one run, at the defaults of 'declared', the second one cached
            expect(runs.mock.calls.map(([q]: any) => [q.script.name, q.preset ?? '', JSON.stringify(q.params ?? {})])).toEqual([['declared', '', '{}']])
        }
        finally { runs.mockRestore() }
    })

    it('are not made by a run for documents when the script asks no parts', async () =>
    {
        const runs = vi.spyOn(Runner.prototype, '_executeComponentScript')
        try
        {
            const { result } = await run(`a = $component('wallscript').get('default/model', 'default/docs');`,
                { wallscript: `${COMPONENT}\n docs.create('spec').page('p').text('wall');` })
            expect(result.errors ?? []).toEqual([])
            expect(runs.mock.calls.map(([request]: any) => request.script.code.includes('make.componentData()'))).toEqual([false])
        }
        finally { runs.mockRestore() }
    })
})

describe('published parts', () =>
{
    afterEach(() => { vi.unstubAllGlobals() })

    /** Run `code` against a library that has the component wallscript, shared at 1.0.0, with these
     *  snapshots; its own code throws unless `runs` */
    const withLibrary = async (code: string, snapshots: (data: any) => Array<any>, { runs = false, request = {}, meta }: { runs?: boolean, request?: any, meta?: (code: string) => any } = {}) =>
    {
        const r0 = await new Runner().load()
        const made: any = await r0.execute({ script: { code: componentDataCode(COMPONENT) }, content: { 'make-db:latest': item(snapshot()) }, outputs: [COMPONENT_DATA_OUTPUT] } as any)
        const data = readComponentData(made.outputs)!
        const own = runs ? COMPONENT : 'throw new Error("ran")'
        const calls: Array<string> = []
        vi.stubGlobal('fetch', async (url: string) =>
        {
            calls.push(url)
            const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
            if (url.includes('/scripts/shared/maker/wallscript')) { return json({ success: true, data: { name: 'wallscript', author: 'maker', version: '1.0.0', code: own, ...(meta ? { meta: meta(own) } : {}) } }) }
            if (url.includes('/snapshots/maker/wallscript:1.0.0')) { return json({ success: true, data: snapshots(data) }) }
            return { ok: false, status: 404, json: async () => ({}) }
        })
        const r = await new Runner().load()
        const whole = { script: { code, author: 'maker' }, componentLibraryUrl: 'http://lib', content: { 'make-db:latest': item(snapshot()) }, outputs: [], ...request } as any
        const result: any = await r.execute(whole)
        return { result, scope: r.getScope('default') as any, data, calls, runner: r, request: whole }
    }
    const made = (data: any) => ({ preset: '', status: 'made', error: null, component: 'test_wall', label: 'Test wall', variantOf: '', unit: 'm2', measures: data.measures, makeDb: data.makeDb, parts: data.parts, summary: data.summary })
    const snapshotCalls = (calls: Array<string>) => calls.filter(c => c.includes('/snapshots/'))
    const none = { component: null, label: '', variantOf: '', unit: null, measures: null, makeDb: null, parts: null, summary: null }

    it('are read for the version of an authored component the run has: nothing runs', async () =>
    {
        const { result, scope, data, calls } = await withLibrary(`wall = $component('@maker/wallscript').parts(); INFO = wall.info(); N = wall.rows().length;`, d => [made(d)])
        expect(result.errors ?? []).toEqual([])
        expect([scope.INFO.source, scope.INFO.label, scope.N]).toEqual(['published', 'Test wall', data.parts.rows.length])
        expect(calls.some(c => c.includes('/snapshots/maker/wallscript:1.0.0'))).toBe(true)
    })

    it('summary() gives the numbers without the parts, also when only that is asked', async () =>
    {
        const { result, scope, data } = await withLibrary(`S = $component('@maker/wallscript').summary();`, d => [made(d)])
        expect(result.errors ?? []).toEqual([])
        expect(scope.S).toEqual({ component: 'test_wall', preset: null, label: 'Test wall', unit: 'm2', measures: data.measures, makeDb: data.makeDb, ...data.summary, source: 'published' })
    })

    it('summary() of a script of yours runs it, and says so', async () =>
    {
        const { result, scope } = await run(`S = $component('wallscript').summary();`, { wallscript: COMPONENT })
        expect(result.errors ?? []).toEqual([])
        expect([scope.S.component, scope.S.unit, scope.S.source, scope.S.why]).toEqual(['test_wall', 'm2', 'run', 'has no published parts'])
        expect(scope.S.weight).toBeGreaterThan(0)
    })

    it('are fetched when the run asks for them, wherever it does: a helper, a shape, a pipeline, a statement', async () =>
    {
        const asks = {
            helper: `read = (c, how) => c[how](); R = read($component('@maker/wallscript'), 'parts').info().source;`,
            shape: `box(4800, 140, 2000).component($component('@maker/wallscript')); R = make.parts().rows().length > 0 ? 'published' : 'none';`,
            caught: `try { R = $component('@maker/wallscript').parts().info().source } catch(e) { R = 'caught' }`,
            component: `R = $component("box(10); try { S = $component('@maker/wallscript').summary().source } catch(e) { S = 'caught' }; calc.table('t', [{ s: S }])").get('default/tables').table('t').toData()[0].s;`,
        }
        const atOutput = `$pipeline('offer', () => { calc.table('t', [{ s: $component('@maker/wallscript').parts().info().source }]) });`
        const offer = await withLibrary(atOutput, d => [made(d)], { request: { outputs: ['offer/tables/t/json'] } })
        expect([offer.result.errors ?? [], offer.result.outputs[0].output, snapshotCalls(offer.calls).length]).toEqual([[], [{ s: 'published' }], 1])
        const got = await Object.entries(asks).reduce(async (done, [name, code]) =>
        {
            const all = await done
            const each = await [false, true].reduce(async (before, perStatement) =>
            {
                const runs = await before
                const { result, scope, calls } = await withLibrary(code, d => [made(d)], { request: { perStatement } })
                return [...runs, [result.errors ?? [], scope.R, snapshotCalls(calls).length]]
            }, Promise.resolve([] as Array<any>))
            return { ...all, [name]: each }
        }, Promise.resolve({} as Record<string, any>))
        const right = [[[], 'published', 1], [[], 'published', 1]]
        expect(got).toEqual({ helper: right, shape: right, caught: right, component: right })
    })

    it('are asked for once: the run starts again without an error said, a next run has them', async () =>
    {
        const errors = vi.spyOn(console, 'error')
        const { result, runner, request, calls } = await withLibrary(`print('once'); R = $component('@maker/wallscript').summary().source;`, d => [made(d)], { request: { messages: ['user', 'error'] } })
        expect(result.status).toBe('success')
        expect(errors.mock.calls.flat().join()).not.toContain('starts again')
        errors.mockRestore()
        expect(result.messages.filter((m: any) => JSON.stringify(m).includes('once'))).toHaveLength(1)
        await runner.execute(request)
        expect((runner.getScope('default') as any).R).toBe('published')
        expect(snapshotCalls(calls)).toHaveLength(1)
    })

    it('are not fetched when nothing asks: no parts read, other params, or a script that is no component', async () =>
    {
        const { calls } = await withLibrary(`// $component('@maker/wallscript').parts()\nR = $component('@maker/wallscript').info(); make.component();`, d => [made(d)])
        expect(snapshotCalls(calls)).toEqual([])
        const other = await withLibrary(`R = $component('@maker/wallscript', { WIDTH: 3000 }).summary().source;`, d => [made(d)], { runs: true })
        expect([other.scope.R, snapshotCalls(other.calls)]).toEqual(['run', []])
        const no = await withLibrary(`R = $component('@maker/wallscript').summary({ run: false });`, d => [made(d)],
            { meta: code => makeManifest({ units: 'mm', pipelines: [], metrics: [], tables: [], docs: [], params: [], presets: {}, component: null } as any, code, 'server') })
        expect([no.result.errors ?? [], no.scope.R, snapshotCalls(no.calls)]).toEqual([[], null, []])
    })

    it('that failed at the publish are made by running it, with why', async () =>
    {
        const { result, scope } = await withLibrary(`w = $component('@maker/wallscript'); INFO = w.parts().info(); WHY = w.summary().why; CHECK = make.check().map(i => i.message);`,
            () => [{ ...none, preset: '', status: 'failed', error: 'no product found' }], { runs: true })
        expect(result.errors ?? []).toEqual([])
        expect(scope.INFO.source).toBe('run')
        expect(scope.WHY).toContain('failed at preset \'(none)\' when it was published (no product found)')
        expect(scope.CHECK.join()).toContain('no product found')
    })

    it('with { run: false } nothing runs: null when they are not known', async () =>
    {
        const { result, scope } = await withLibrary(`
            w = $component('@maker/wallscript');
            KNOWN = w.summary({ run: false }).source;
            OTHER = [$component('@maker/wallscript', { WIDTH: 3000 }).parts({ run: false }), $component('@maker/wallscript').preset('none').summary({ run: false })];
        `, d => [made(d)])
        expect(result.errors ?? []).toEqual([])
        expect(scope.KNOWN).toBe('published')
        expect(scope.OTHER).toEqual([null, null])
    })

    it('a run that may not run components reads what is known, and is told when a call needs more', async () =>
    {
        const { result, scope } = await withLibrary(`
            w = $component('@maker/wallscript');
            KNOWN = w.parts().info().source;
            OTHER = $component('@maker/wallscript', { WIDTH: 3000 }).summary();
            try { w.model() } catch(e) { MODEL = e.message }
        `, d => [made(d)], { runs: true, request: { componentRuns: false } })
        expect(result.errors ?? []).toEqual([])
        expect([scope.KNOWN, scope.OTHER]).toEqual(['published', null])
        expect(scope.MODEL).toContain('componentRuns: false')
    })
})

describe('the snapshot of a preset', () =>
{
    const snap = async (code: string, content: any) =>
    {
        const r = await new Runner().load()
        const result: any = await r.execute({ script: { code: presetSnapshotCode(code) }, content, outputs: SNAPSHOT_OUTPUTS } as any)
        return { result, given: readPresetSnapshot(result.outputs) }
    }

    it('of a component has its data and the values of its metrics', async () =>
    {
        const { result, given } = await snap(`${COMPONENT}\ncalc.metric('Weight', 42, { unit: 'kg' }); calc.metric('Name', 'wall');`, { 'make-db:latest': item(snapshot()) })
        expect(result.errors ?? []).toEqual([])
        expect(given!.component).toMatchObject({ component: 'test_wall', unit: 'm2' })
        expect(given!.metrics).toEqual({ Weight: 42, Name: 'wall' })
    })

    it('of a script that is none needs no make database', async () =>
    {
        const { result, given } = await snap(`box(400, 500, 450);`, {})
        expect(result.errors ?? []).toEqual([])
        expect(given).toEqual({ component: null, metrics: {} })
        expect(result.meta.bbox).toHaveLength(6)
    })
})

describe('a builder\'s record', () =>
{
    const dataset = { revision: 1, records: [
        { owner: 'vera', key: '', rev: 1, version: '1.0.0', visibility: 'public', created: '2026-12-03T10:00:00Z', values: {},
            data: {
                // a blank row (the configurator's placeholder), and a setting the make database no longer has
                settings: [{ setting: 'rate', value: 52 }, { setting: 'margins.labor', value: 15 }, { setting: '', value: '' }, { setting: 'margins.old', value: 3 }],
                phases: [{ phase: 'assembly', factor: 1.5 }, { phase: 'installation', factor: 1 }, { phase: 'demolition', factor: 2 }],
                operations: [{ operation: 'install_wall', time: 1800 }, { operation: 'gone_op', time: 5 }, { operation: '', time: '' }],
            } },
        { owner: 'otto', key: '', rev: 1, version: '1.0.0', visibility: 'public', created: '2026-12-03T11:00:00Z', values: {},
            data: { settings: [{ setting: 'rate', value: 45 }] } },
    ] }
    const records = { 'records:maker/builders': { kind: 'records', id: 'maker/builders', bytes: new TextEncoder().encode(JSON.stringify(dataset)).buffer, version: '1', via: 'public' } }

    it('is a layer of the pricing, by its path or as a row, and its numbers say whose they are', async () =>
    {
        const r = await new Runner().load()
        const result: any = await r.execute({ script: { code: WALL + `
            house = make.parts();
            VERA = $records('maker/builders/vera');
            vera = make.pricing(VERA);
            S = vera.settings(); SOURCE = vera.sourceOf('margins.labor'); C = house.cost(vera);
            OTTO = make.pricing($records('maker/builders').toData()[1]).settings().rate;
            OVER = make.pricing(VERA, { settings: { rate: 60 } }).settings().rate;
            WARN = make.check().map(i => i.message);
            try { make.pricing($records('maker/builders')) } catch(e) { MANY = e.message }
            try { make.pricing({ operations: { gone_op: { time: 5 } } }) } catch(e) { STRICT = e.message }
        ` }, content: { 'make-db:latest': item(snapshot()), ...records }, outputs: [] } as any)
        const scope: any = r.getScope('default')
        expect(result.errors ?? []).toEqual([])
        expect([scope.S.rate, scope.S.margins.labor, scope.S.margins.material, scope.SOURCE]).toEqual([52, 15, 10, 'vera'])
        // install_wall 1800 s instead of 9000; position and fasten (assembly) half as long again
        const HOURS_VERA = (4 * 90 + (2 * 60 + 1.44 * 120) * 1.5 + 4.8 * 30 + 1800) / 3600 * 1.5
        expect(close(scope.C.hours)).toBe(close(HOURS_VERA))
        expect(close(scope.C.labor)).toBe(close(HOURS_VERA * 52))
        expect([scope.OTTO, scope.OVER]).toEqual([45, 60])
        // what the make database no longer has is left out, once, and said
        const said = scope.WARN.filter((m: string) => m.startsWith("vera's record"))
        expect(said).toHaveLength(3)
        expect(said.join('\n')).toMatch(/margins\.old[\s\S]*'demolition' is no phase[\s\S]*'gone_op' is no operation/)
        expect(scope.MANY).toContain('this one has 2 rows')
        expect(scope.STRICT).toContain("'gone_op' is no operation of make database")
    })
})

describe('a part list', () =>
{
    it('lists each part once, lettered, with what was added as a product after it and no work', async () =>
    {
        const { result, scope } = await run(WALL + `
            stool = box(400, 400, 20).moveZ(500).name('seat');
            house = make.parts();
            T = house.list(); ROWS = T.toData(); STYLE = T.style(); NAME = calc.tables().find(n => n.endsWith(' list'));
        `)
        expect(result.errors ?? []).toEqual([])
        expect(scope.NAME).toBe('house list')
        expect(scope.ROWS.map((r: any) => [r.label, r.part, r.size, r.qty])).toEqual([
            ['A', 'Frame', '38 × 140 × 2400', 2],
            ['B', 'Board', '16 × 600 × 2400', 1],
            ['C', 'Seat', '20 × 400 × 400', 1],
            ['', expect.any(String), '', '4.8 m'],
        ])
        // the product says what a part is; a shape without one is listed without
        expect(scope.ROWS[0].product).not.toBe('')
        expect(scope.ROWS[2].product).toBe('')
        expect(scope.STYLE.columns.label.badge).toBe(true)
        expect(scope.STYLE.columns.part.under).toBe('product')
        expect(scope.STYLE.caption).toBe('3 parts, 4 pieces')
    })

    it('puts the letters on the parts, once per part or on every piece, and replaces them when asked again', async () =>
    {
        const { scope } = await run(WALL + `
            house = make.parts();
            letters = () => [...studs.toArray(), board].flatMap(s => s._annotations ?? []).filter(a => a._type === 'label').map(a => a.value).sort();
            house.list(); ONCE = letters();
            house.list(); AGAIN = letters();
            house.list({ each: true }); EACH = letters();
            house.list({ labels: false, numbers: true }); NONE = letters(); NUMBERED = make.parts().list({ labels: false, numbers: true }).toData().map(r => r.label);
        `)
        expect(scope.ONCE).toEqual(['A', 'B'])
        expect(scope.AGAIN).toEqual(['A', 'B'])
        expect(scope.EACH).toEqual(['A', 'A', 'B'])
        expect(scope.NUMBERED).toEqual(['1', '2', ''])
    })

    it('shows its letters on a drawing of the parts, where the parts are drawn', async () =>
    {
        const { result, scope } = await run(WALL + `
            make.parts().list();
            front = collection(studs, board).elevation('front');
            bare = collection(studs, board).elevation('front', { labels: false });
            labels = (d) => d.annotations.filter(a => a._type === 'label');
            DRAWN = labels(front).map(a => [a.value, Math.round(a.position.x), Math.round(a.position.y)]);
            BARE = labels(bare).length;
            ANCHOR = front.toScreen(board.bbox().center());
        `)
        expect(result.errors ?? []).toEqual([])
        expect(scope.DRAWN.map((d: any) => d[0]).sort()).toEqual(['A', 'B'])
        const b = scope.DRAWN.find((d: any) => d[0] === 'B')
        expect([b[1], b[2]]).toEqual([Math.round(scope.ANCHOR.x), Math.round(scope.ANCHOR.y)])
        expect(scope.BARE).toBe(0)
    })
})

describe('parts given as rows', () =>
{
    it('are products and work with their quantities, named and grouped like any parts', async () =>
    {
        const { result, scope } = await run(WALL + `
            kitchen = make.parts([{ product: 'sls-38x140', length: 6, label: 'cabinet frame' }, { operation: 'install_wall', pcs: 1, per: 'element' }]);
            wall = make.parts();
            house = make.parts(wall, kitchen);
            K = kitchen.rows().map(r => [r.kind, r.product || r.operation, r.quantities.length || r.quantities.pcs, r.per]);
            G = house.by('group').offer().toData().map(r => r.group);
            try { make.parts([{ product: 'nothing-like-it', pcs: 1 }]) } catch(e) { BAD = e.message }
            CHECK = make.check().map(i => i.message);
        `)
        expect(result.errors ?? []).toEqual([])
        expect(scope.K).toEqual([['added', 'sls-38x140', 6, 'unit'], ['added', 'install_wall', 1, 'element']])
        expect(scope.G).toEqual(['Wall', 'Kitchen'])
        expect(scope.CHECK.some((m: string) => m.includes("'nothing-like-it' is no product or operation"))).toBe(true)
    })
})

describe('several solids as one product (product(..., { asOne: true }))', () =>
{
    // the shaft (140 x 38 x 2400) and a head plate on it
    const PILE = `
        head = box(200, 200, 8).move(0, 0, 1204);
        shaft = box(140, 38, 2400);
        collection(head, shaft).product('SLS', { asOne: true, fit: false, label: 'ground screw' });
    `
    const listed = (table: any) => rowsOf(table).map((row: any) => [row.part, row.size, row.qty])

    it('is one part with the size of the whole, called by its label', async () =>
    {
        const { result, scope } = await run(`${PILE} model = make.parts(); list = model.list();`)
        expect(result.status).toBe('success')
        expect(scope.model.rows().length).toBe(1)
        expect(scope.model.rows()[0].quantities.pcs).toBe(1)
        expect(scope.model.loose()).toEqual([])
        expect(listed(scope.list)).toEqual([['Ground screw', '200 × 200 × 2408', 1]])
        // what it is made of, not the box around it
        expect(close(scope.model.volume(), 6)).toBe(close((200 * 200 * 8 + 140 * 38 * 2400) / 1e9, 6))
    })

    it('a copy of the whole is another one, also from a component', async () =>
    {
        const { scope } = await run(`
            a = $component('pile').model();
            b = a.copy().move(1000);
            c = b.copy().rotateZ(30);
            model = make.parts(); list = model.list();`, { pile: PILE })
        expect(scope.model.loose()).toEqual([])
        expect(listed(scope.list)).toEqual([['Ground screw', '200 × 200 × 2408', 3]])
    })

    it('keeps its size when it leans', async () =>
    {
        const { scope } = await run(`
            both = collection(box(200, 200, 8).move(0, 0, 1204), box(140, 38, 2400)).rotateX(30);
            both.product('SLS', { asOne: true, fit: false, label: 'ground screw' });
            list = make.parts().list();`)
        expect(listed(scope.list)).toEqual([['Ground screw', '200 × 200 × 2408', 1]])
    })

    it('without asOne every solid is a product', async () =>
    {
        const { scope } = await run(`
            collection(box(38, 140, 2400), box(38, 140, 2400).move(600)).product('SLS');
            model = make.parts();`)
        expect(scope.model.rows().length).toBe(2)
    })
})

describe('make.alternatives()', () =>
{
    const HOUSE = `
        frame = make.parts([{ product: 'sls-38x140', length: 10 }]);
        foundation = make.alternatives({
            'Ground screws': make.parts([{ product: 'sls-38x140', length: 4 }, { operation: 'install_wall', pcs: 1 }]),
            'Concrete slab': [{ product: 'woodfiber-16', area: 10 }],
        });
        house = make.parts(frame, foundation);
    `

    it('is the chosen alternative: in its rows, cost() and every view', async () =>
    {
        const { scope, result } = await run(HOUSE + `
            A1 = foundation.alternatives(); C1 = house.cost().subtotal; P1 = foundation.products().toData().map(r => r.product);
            foundation.choose('Concrete slab');
            A2 = foundation.alternatives(); C2 = house.cost().subtotal; P2 = foundation.products().toData().map(r => r.product);
            G = [...new Set(house.rows().map(r => r.group.join('/')))];
            try { foundation.choose('Bricks') } catch(e) { BAD = e.message }
            try { frame.choose(0) } catch(e) { NONE = e.message }
            try { make.alternatives({ only: frame }) } catch(e) { ONE = e.message }
        `)
        expect(result.errors ?? []).toEqual([])
        expect(scope.A1).toEqual({ labels: ['Ground screws', 'Concrete slab'], chosen: 'Ground screws' })
        expect(scope.A2.chosen).toBe('Concrete slab')
        expect(scope.P1).toEqual(['sls-38x140'])
        expect(scope.P2).toEqual(['woodfiber-16'])
        expect(scope.C1).not.toBe(scope.C2)
        // its parts are in the group of its own name, not of the alternative's
        expect(scope.G).toEqual(['frame', 'foundation'])
        expect(scope.BAD).toContain('There are: Ground screws, Concrete slab')
        expect(scope.NONE).toContain('no alternatives')
        expect(scope.ONE).toContain('two or more alternatives')
    })

    it('makes its line in an offer by group a choice, each alternative worked out as if chosen', async () =>
    {
        const { scope, result } = await run(HOUSE + `
            O = house.by('group').offer({ phases: true }); ROWS = O.toData(); ALTS = O.alternatives();
            TOTAL = O.computeFooterRows().find(f => f.values.description === 'Total incl. VAT').values['price (EUR)'];
            foundation.choose('Concrete slab');
            O2 = house.by('group').offer({ phases: true }); ROWS2 = O2.toData();
            TOTAL2 = O2.computeFooterRows().find(f => f.values.description === 'Total incl. VAT').values['price (EUR)'];
            C2 = house.cost().total;
            PAGE = O.toHtml('Offer');
        `)
        expect(result.errors ?? []).toEqual([])
        expect(scope.ROWS.map((r: any) => r.group)).toEqual(['Frame', 'Foundation'])
        expect(scope.ALTS).toHaveLength(1)
        expect(scope.ALTS[0]).toMatchObject({ row: 1, labels: ['Ground screws', 'Concrete slab'], chosen: 0, column: 'group', compare: 'price (EUR)' })
        // the other alternative's line is the line the offer has when it is chosen
        const slab = scope.ALTS[0].rows[1]
        const chosen = scope.ROWS2[1]
        expect(slab.description).toBe('Wood fibre 16')
        expect(close(slab['price (EUR)'])).toBe(close(chosen['price (EUR)']))
        expect(close(slab.material)).toBe(close(chosen.material))
        expect(close(scope.TOTAL2)).toBe(close(scope.C2))
        expect(close(scope.TOTAL)).not.toBe(close(scope.TOTAL2))
        // on the page: a choice in the line, the other alternative hidden
        expect(scope.PAGE).toContain('<option value="1">Concrete slab</option>')
        expect(scope.PAGE).toContain(' hidden>')
    })

    it('says when a line holds more than one set of alternatives', async () =>
    {
        const { scope } = await run(`
            a = make.alternatives({ x: [{ product: 'sls-38x140', length: 1 }], y: [{ product: 'sls-38x140', length: 2 }] });
            b = make.alternatives({ p: [{ product: 'woodfiber-16', area: 1 }], q: [{ product: 'woodfiber-16', area: 2 }] });
            base = make.parts(a, b);
            house = make.parts(base);
            O = house.by('group').offer(); ALTS = O.alternatives();
            DEEP = house.by('group', { depth: 2 }).offer().alternatives().length;
            WARN = make.check().map(i => i.message);
        `)
        expect(scope.ALTS).toEqual([])
        expect(scope.WARN.some((m: string) => m.includes('2 sets of alternatives in one line'))).toBe(true)
        expect(scope.DEEP).toBe(2)
    })
})

describe('an offer to play with', () =>
{
    it('works a line out from its quantity, and switches phases off by an option', async () =>
    {
        const { scope, result } = await run(WALL + `
            house = make.parts();
            O = house.by('group').offer({ phases: true });
            ROWS = O.toData().map(r => ({ ...r }));
            O.option('phases', { label: 'Scenario', choices: {
                'Full service': { onsite: 1, preparation: 1, assembly: 1, installation: 1, finishing: 1 },
                'Material only': { onsite: 0, preparation: 0, assembly: 0, installation: 0, finishing: 0 },
            } });
            O.option('phases', 'Material only');
            DIY = O.toData().map(r => ({ ...r }));
            O.option('phases', 'Full service');
            PAGE = O.toHtml('Offer');
        `)
        expect(result.errors ?? []).toEqual([])
        // a line with a quantity: its amounts are the quantity times their amount per unit
        const line = scope.ROWS.find((r: any) => typeof r.quantity === 'number' && r.quantity > 0)
        expect(line).toBeDefined()
        expect(close(line.material)).toBe(close(line.quantity * line['material per unit']))
        // phases off: 'DIY', and the price is the material with its margins
        const diy = scope.DIY.find((r: any) => r.group === line.group)
        expect(diy.assembly).toBe('DIY')
        expect(close(diy['price (EUR)'])).toBe(close(line.material * 1.1))
        // on the page: double the quantity, double the material; the option switches the phases
        const { JSDOM } = await import('jsdom')
        const dom = new JSDOM(scope.PAGE, { runScripts: 'dangerously' })
        const doc = dom.window.document
        const r = scope.ROWS.indexOf(line)
        const field = doc.querySelector(`input[data-r="${r}"][data-c="quantity"]`) as HTMLInputElement
        field.value = String(line.quantity * 2)
        field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
        const cell = (c: string) => doc.querySelector(`td[data-r="${r}"][data-c="${c}"]`)!.textContent
        expect(cell('material')).toBe((line.material * 2).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
        const select = doc.querySelector('select[data-o="0"]') as HTMLSelectElement
        select.value = 'Material only'
        select.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
        expect(cell('assembly')).toBe('DIY')
        // the surcharges and VAT are fields in their rows; the margins are not on the page
        expect(doc.querySelector('tfoot input[data-v="vat"]')).not.toBeNull()
        expect(doc.querySelector('tfoot input[data-v="surcharges.overhead"]')).not.toBeNull()
        expect(scope.PAGE).not.toContain('data-v="margins.')
        expect(doc.querySelector('h2')).toBeNull()
    })
})
