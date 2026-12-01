import { describe, it, expect, beforeAll, vi } from 'vitest'

import { Modeler } from '../../../../src/modeler/Modeler'
import { Calc } from '../../../../src/calc/Calc'
import { ProductManager, cutLengths, type ProductRow, type OperationRow, type ComponentRow } from '../../../../src/make/products/ProductManager'
import { readComponents, combineRows } from '../../../../src/make/products/recipes'
import { Catalog } from '../../../../src/make/catalog'
import { Offer } from '../../../../src/make/offer'
import { collectParts, partSource } from '../../../../src/modeler/parts'

/**
 * ProductManager, the engine of make.estimate() and make.offer(): parts of a model → products of
 * a product sheet → costs.
 *
 * The rows are a few products of the URHOUSE sheet as its products table has them. A product
 * group is one product line in several sizes (SLS), a family can hold several lines (OSB).
 */
const PRODUCTS: Array<ProductRow> = [
    { product_id: 'sls-38x140', product_group: 'SLS', form: 'beam', width: 38, height: 140, length: 5400, 'base unit': 'pcs' },
    { product_id: 'sls-38x235', product_group: 'SLS', form: 'beam', width: 38, height: 235, length: 5400, 'base unit': 'pcs' },
    { product_id: 'sls-t-38x140', product_group: 'SLS-T', form: 'beam', width: 38, height: 140, length: 5400, 'base unit': 'pcs' },
    { product_id: 'sls-fj-38x140', product_group: 'SLS-FJ', form: 'beam', width: 38, height: 140, length: 9000, 'base unit': 'pcs' },
    { product_id: 'osb-9-sqe-1220x2440', product_group: 'OSB-SQE, OSB', form: 'board', thickness: 9, width: 1220, length: 2440, 'base unit': 'pcs' },
    { product_id: 'osb-9-sqe-1197x2697', product_group: 'OSB-SQE, OSB', form: 'board', thickness: 9, width: 1197, length: 2697, 'base unit': 'pcs' },
    { product_id: 'osb-18-sqe-1220x2440', product_group: 'OSB-SQE, OSB', form: 'board', thickness: 18, width: 1220, length: 2440, 'base unit': 'pcs' },
    { product_id: 'osb-18-tg2-1220x2440', product_group: 'OSB-TG2, OSB', form: 'board', thickness: 18, width: 1220, length: 2440, 'base unit': 'pcs' },
    { product_id: 'wff-140', product_group: 'WFF', form: 'batt', thickness: 140, width: 575, length: 1350, 'base unit': 'pcs' },
    { product_id: 'gyp-12.5-600', product_group: 'GYP', form: 'board', thickness: 12.5, width: 600, 'base unit': 'm2' },
    { product_id: 'gyp-12.5-1200', product_group: 'GYP', form: 'board', thickness: 12.5, width: 1200, 'base unit': 'm2' },
    { product_id: 'screw-ss-6x100', product_group: 'SCREW-SS, SCREW', form: 'piece', width: 6, length: 100, 'base unit': 'pcs' },
]
const OPERATIONS: Array<OperationRow> = [
    { name: 'install_wall', phase: 'installation', 'work unit': 'pcs' },
    { name: 'tape', phase: 'assembly', 'work unit': 'm' },
]

const COMPONENTS: Array<ComponentRow> = [
    { component: 'wall', building_part: 'shell', unit: 'm2' },
    { component: 'kitchen', building_part: 'interior', unit: 'pcs' },
]

/**
 * For the tests only: give shapes a product by name as shape.product() does (the Catalog: id,
 * group, alias, words, fuzzy; the part's size chooses), and place() them. A name that is a
 * component makes the shapes a mass of it. Errors throw, warnings go to console.warn.
 */
declare module '../../../../src/make/products/ProductManager'
{
    interface ProductManager { assign(name: string | Array<string>, shapes: any, options?: { component?: string, label?: string, recipe?: string, waste?: number, tolerance?: number }): this }
}
;(ProductManager.prototype as any).assign = function (this: any, name: string | Array<string>, shapes: any, options: any = {})
{
    if (typeof name === 'string' && this._components.some((c: any) => c.id === name))
    {
        const list = Array.isArray(shapes) ? shapes : [shapes]
        list.forEach((shape: any) => this.place(shape, { component: name, volume: Math.abs(shape.volume()), label: options.label }))
        return this
    }
    const rows = this._products.map((p: any) => p.row)
    const catalog = new Catalog({ table: (table: string) => (table === 'products' ? rows : []) } as any)
    const parts = collectParts(partSource(shapes), { labels: false, order: 'scene' })
    if (!parts.length) { throw new Error('no solid shapes') }
    // a part that fits nothing is left (shape.product() says so in make.check()); none at all is an error
    const found = parts.map(part => ({ part, r: catalog.resolveFirst(Array.isArray(name) ? name : [name], part.measure, options.tolerance ?? 1).resolution }))
    if (!found.some(f => f.r.product)) { throw new Error(found[0]!.r.issues.map(i => i.message).join('; ')) }
    found.filter(f => f.r.product).forEach(({ part, r }) =>
    {
        r.issues.forEach(i => console.warn(i.message))
        part.shapes.forEach(shape => this.place(shape, { product: r.product!.id, measure: r.measure!, block: options.component, label: options.label ?? (part.group && part.group !== 'main' ? part.group : undefined), recipe: options.recipe, waste: options.waste }))
    })
    return this
}

let modeler: Modeler
const products = () => new ProductManager().fromRows(PRODUCTS, OPERATIONS)
const box = (x: number, y: number, z: number) => modeler.box(x, y, z)
const line = (pm: ProductManager, id: string) => pm.list().find(l => l.id === id)!

beforeAll(async () =>
{
    modeler = new Modeler()
    await modeler.load()
})

describe('ProductManager: parts by name, as shape.product() gives them', () =>
{
    it('gives a wall\'s studs and plates the SLS of their section, and leaves its insulation', () =>
    {
        const wall: any = modeler.make.wall(3000, 2700, 140)
        const pm = products().assign('SLS', wall)
        const timber = [...wall.studs.toArray(), ...wall.plates.toArray()]
        const lengths = timber.map((s: any) => Math.max(s.obbox().width(), s.obbox().height(), s.obbox().depth()))

        const sls = line(pm, 'sls-38x140')
        expect(pm.list().map(l => l.id)).toEqual(['sls-38x140'])
        expect(sls.shapes).toBe(timber.length)
        expect(sls.pcs).toBe(timber.length)
        expect(sls.length).toBeCloseTo(lengths.reduce((a: number, b: number) => a + b, 0) / 1000, 5)
        expect(sls.area).toBe(0)
        expect(sls.description).toMatch(/studs/)

        // the insulation fits no SLS: given its own product
        pm.assign('WFF', wall.insulation)
        expect(line(pm, 'wff-140')).toMatchObject({ shapes: wall.insulation.length, description: 'insulation' })
    })

    it('takes the shortest stock length that is long enough, and says when none is', () =>
    {
        const pm = products()
        expect(() => pm.assign('SLS', box(38, 140, 6000))).toThrow(/no product of 'SLS' fits the part's size 38 x 140 x 6000/)
        pm.assign('SLS-FJ', box(38, 140, 6000))
        expect(line(pm, 'sls-fj-38x140')).toMatchObject({ pcs: 1, length: 6 })

        // by id, it is assigned anyway, with a warning
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        pm.assign('sls-38x140', box(38, 140, 6000))
        expect(warn.mock.calls[0]?.[0]).toMatch(/sls-38x140 does not fit the part's size 38 x 140 x 6000/)
        warn.mockRestore()
        expect(line(pm, 'sls-38x140').length).toBe(6)
    })

    it('measures a mat in pieces of stock, counting only the cut to length', () =>
    {
        // a bay of a wall: two mats of 575 x 1350, one cut to length; pressed in across its width
        const pm = products().assign('WFF', box(562, 140, 2624))
        expect(line(pm, 'wff-140')).toMatchObject({ pcs: 2, cut_length: 0.562 })
        expect(line(pm, 'wff-140').area).toBeCloseTo(0.562 * 2.624, 6)
        expect(line(pm, 'wff-140').volume).toBeCloseTo(0.562 * 2.624 * 0.14, 6)
    })

    it('measures an offcut thinner than the mat as the mat it is cut from', () =>
    {
        // insulation under a window: 80 high, 562 wide, 140 deep (the wall)
        const offcut = () => box(562, 140, 80)
        const ROWS = [...PRODUCTS, { product_id: 'wff-80', product_group: 'WFF', form: 'batt', thickness: 80, width: 575, length: 1350 }]

        // by id: the size that equals the product's thickness is the thickness
        const byId = new ProductManager().fromRows(ROWS).assign('wff-140', offcut())
        expect(line(byId, 'wff-140')).toMatchObject({ pcs: 1, cut_length: 0.08 })
        expect(line(byId, 'wff-140').area).toBeCloseTo(0.562 * 0.08, 6)

        // by group: as measured when something fits (wff-80), turned only when nothing does
        expect(new ProductManager().fromRows(ROWS).assign('WFF', offcut()).list().map(l => l.id)).toEqual(['wff-80'])
        expect(products().assign('WFF', offcut()).list().map(l => l.id)).toEqual(['wff-140'])

        // a whole wall with a window, by id: every piece is wff-140, none misfits
        const wall: any = modeler.make.wall(3000, 2700, 140, 38, 600, [{ left: 900, sill: 800, width: 1000, height: 1200 }])
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const pm = new ProductManager().fromRows(ROWS).assign('wff-140', wall.insulation)
        expect(warn).not.toHaveBeenCalled()
        warn.mockRestore()
        expect(pm.list().map(l => [l.id, l.shapes])).toEqual([['wff-140', wall.insulation.length]])
    })

    it('takes the smallest sheet that holds a part, else the largest, and counts the cuts', () =>
    {
        const pm = products().assign('OSB', box(600, 9, 2600))
        expect(line(pm, 'osb-9-sqe-1197x2697')).toMatchObject({ pcs: 1, cut_length: 2.6 + 0.6 })   // ripped and cut to length

        // a whole wall side: six of the largest sheets, the last row ripped, the last column cut
        const wall = products().assign('OSB', box(3000, 9, 2700))
        expect(line(wall, 'osb-9-sqe-1197x2697')).toMatchObject({ pcs: 6, cut_length: 3 + 2.7 })

        // gypsum is sold per m2: the narrowest board that is wide enough, never cut to length
        const gyp = products().assign('GYP', [box(600, 12.5, 2700), box(1000, 12.5, 2700)])
        expect(line(gyp, 'gyp-12.5-600')).toMatchObject({ pcs: 1, cut_length: 0 })
        expect(line(gyp, 'gyp-12.5-1200')).toMatchObject({ pcs: 1, cut_length: 2.7 })
    })

    it('takes the first of a tie, and says so: a narrower group chooses', () =>
    {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        expect(products().assign('OSB', box(1200, 18, 2400)).list().map(l => l.id)).toEqual(['osb-18-sqe-1220x2440'])
        expect(warn.mock.calls[0]?.[0]).toMatch(/2 products of 'OSB' fit 18 x 1200 x 2400 equally well \(osb-18-sqe-1220x2440, osb-18-tg2-1220x2440\): took osb-18-sqe-1220x2440/)
        warn.mockClear()
        products().assign('OSB-SQE', box(1200, 18, 2400))
        expect(warn).not.toHaveBeenCalled()
        warn.mockRestore()
    })

    it('gives each part the first of several candidates that fits it', () =>
    {
        // SLS comes in 5.4 m, finger-jointed SLS in 9 m: only the long one is finger-jointed
        const pm = products().assign(['SLS', 'SLS-FJ'], [box(38, 140, 2700), box(38, 140, 8000)])
        expect(pm.list().map(l => [l.id, l.pcs])).toEqual([['sls-38x140', 1], ['sls-fj-38x140', 1]])
        // a group of one product is taken as its id is: a misfit is said, not refused
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        expect(products().assign(['SLS', 'SLS-FJ'], box(38, 999, 2700)).list().map(l => l.id)).toEqual(['sls-fj-38x140'])
        expect(warn.mock.calls[0]?.[0]).toMatch(/sls-fj-38x140 does not fit the part's size 38 x 999 x 2700/)
        warn.mockRestore()
    })

    it('fits a piece by its largest three sizes when its row has four', () =>
    {
        // a window: dikte, breedte, hoogte and a lengte (its sill depth)
        const pm = new ProductManager().fromRows([{ product_id: 'raam-600x1200', product_group: 'RAAM', form: 'window', thickness: 20, width: 600, height: 1200, length: 50, 'base unit': 'pcs' }])
            .assign('RAAM', box(600, 50, 1200))
        expect(line(pm, 'raam-600x1200').pcs).toBe(1)
    })

    it('loads products once: what place() took belongs to them', () =>
    {
        expect(() => products().fromRows(PRODUCTS)).not.toThrow()
        expect(() => products().assign('SLS', box(38, 140, 2600)).fromRows(PRODUCTS)).toThrow(/loaded once/)
        expect(() => products().add('screw-ss-6x100', { pcs: 1 }).fromRows(PRODUCTS)).toThrow(/loaded once/)
    })

    it('says what it has for an unknown id or group', () =>
    {
        expect(() => products().assign('SLX', box(38, 140, 2000))).toThrow(/'SLX' is no product of the sheet; did you mean: sls/)
        expect(() => products().place(box(38, 140, 2000), { product: 'nope', measure: {} as any })).toThrow(/'nope' is no product of the sheet/)
    })
})

describe('ProductManager: components', () =>
{
    const withComponents = () => new ProductManager().fromRows(PRODUCTS, OPERATIONS, COMPONENTS)

    it('prices an abstract mass by its own volume, not the box around it', () =>
    {
        const mass = box(3000, 250, 2500)
        const notched = (box(3000, 250, 2500) as any).subtract(box(1000, 400, 1000).move(1500, 0, 1250))   // a corner off: 500 x 250 x 500
        const pm = withComponents().assign('wall', [mass, notched], { label: 'massing' })
        expect(line(pm, 'wall')).toMatchObject({ kind: 'component', form: 'component', pcs: 2, shapes: 2, description: 'massing' })
        expect(line(pm, 'wall').volume).toBeCloseTo(1.875 + 1.875 - 0.0625, 6)
    })

    it('takes a volume, or the quantity of the component\'s own unit, and lists components after products', () =>
    {
        const pm = withComponents()
            .add('install_wall', { pcs: 1 })
            .add('wall', { area: 7.5 })
            .add('kitchen', { pcs: 1 })
            .add('screw-ss-6x100', { pcs: 32 })
        expect(pm.list().map(l => [l.id, l.kind])).toEqual([
            ['screw-ss-6x100', 'product'], ['wall', 'component'], ['kitchen', 'component'], ['install_wall', 'operation']])
        expect(() => pm.add('kitchen', { area: 3 })).toThrow(/a component is priced per m3 \(volume\) or per piece \(pcs\)/)
        expect(() => pm.add('wall', { pcs: 1 })).toThrow(/per m3 \(volume\) or per m2 \(area\)/)

        // a later assign of the same shape to a product takes it over
        const mass = box(3000, 140, 38)
        pm.assign('kitchen', mass).assign('SLS', mass)
        expect(line(pm, 'kitchen').shapes).toBe(0)
        expect(line(pm, 'sls-38x140').shapes).toBe(1)
    })
})

describe('ProductManager.add()', () =>
{
    it('adds products and operations the model does not show, adding up the same id', () =>
    {
        const pm = products()
            .add('tape', { length: 15 })
            .add('screw-ss-6x100', { pcs: 32 }, { label: 'skeleton' })
            .add('screw-ss-6x100', { pcs: 150 }, { label: 'sheathing', waste: 0.1 })
            .add('install_wall', { pcs: 1 })
        expect(pm.list().map(l => [l.id, l.kind])).toEqual([
            ['screw-ss-6x100', 'product'], ['tape', 'operation'], ['install_wall', 'operation']])
        expect(line(pm, 'screw-ss-6x100')).toMatchObject({ pcs: 182, description: 'skeleton, sheathing', waste: 0.1, form: 'piece' })
        expect(line(pm, 'tape')).toMatchObject({ length: 15, form: 'm' })

        expect(() => pm.add('install', { pcs: 1 })).toThrow(/not a product, an operation or a component of the sheet\. Did you mean: install_wall/)
        expect(() => pm.add('install_wall', { stuks: 1 } as any)).toThrow(/unknown quantities stuks/)
    })
})

describe('ProductManager.compute()', () =>
{
    const priced = (id: string, price: Record<string, number | string>) => ({ ...PRODUCTS.find(p => p.product_id === id)!, ...price })
    /** Priced products: a beam of 5.4 m at 27 is 5 per m1, a mat of 0.776 m2 costs 8 per m2. */
    const ROWS = [
        priced('sls-38x140', { 'price per base unit': 27, 'price unit': 'pcs' }),
        priced('sls-38x235', { 'price per base unit': 54, 'price unit': 'pcs' }),
        priced('sls-t-38x140', { 'price per base unit': 0, 'price unit': 'pcs' }),
        priced('wff-140', { 'price per m2': 8, 'price per base unit': 6.2 }),
        priced('screw-ss-6x100', { 'price per base unit': 0.5 }),
    ]
    const RATES: Array<OperationRow> = [
        { name: 'fetch', phase: 'preparation', 'work unit': 'pcs', 'cost (EUR per work unit)': 1.5 },
        { name: 'crosscut', phase: 'preparation', 'work unit': 'pcs', 'cost (EUR per work unit)': 0.5 },
        { name: 'fit_insulation', phase: 'assembly', 'work unit': 'pcs', 'cost (EUR per work unit)': 2 },
        { name: 'fasten', phase: 'assembly', 'work unit': 'pcs', 'cost (EUR per work unit)': 0.1 },
        { name: 'install_wall', phase: 'installation', 'work unit': 'pcs', 'cost (EUR per work unit)': 30 },
        { name: 'finish_on_site', phase: 'finishing', 'work unit': 'm2', 'cost (EUR per work unit)': 8 },
    ]
    const head = (component: string, unit: string, size: number) => ({
        component, 'size unit': unit, 'representative size': size,
        'representative width (mm)': 3000, 'representative height (mm)': 2700, 'representative depth (mm)': 200,
    })
    const row = (cells: Record<string, unknown>) => ({
        component: '', 'representative size': '', 'size unit': '', category: 'x', phase: '', product: '', operation: '', 'form / work unit': '',
        'quantity in price unit': '', per: '', factor: '',
        'material cost': '', 'onsite cost': '', 'preparation cost': '', 'assembly cost': '', 'installation cost': '', 'finishing cost': '', ...cells,
    })
    const op = (operation: string, phase: string, owner: string, per: string, factor: number, cost: number) => row({
        operation, phase, 'form / work unit': 'pcs', product: owner, per, factor, [`${phase} cost`]: cost,
    })
    /** A wall of 8.1 m2: beams with a recipe, mats, and work on the element; a floor where a beam has another one. */
    const COMPONENTS_TABLE = [
        row({ ...head('wall', 'm2', 8.1), phase: 'material', product: 'sls-38x235', 'form / work unit': 'beam', 'material cost': 100 }),
        op('fetch', 'preparation', 'sls-38x235', 'pcs', 1, 13.5),
        op('crosscut', 'preparation', 'sls-38x235', 'pcs', 2, 9),
        row({ phase: 'material', product: 'wff-140', 'form / work unit': 'batt', 'material cost': 50 }),
        op('fit_insulation', 'assembly', 'wff-140', 'pcs', 1, 20),
        row({ category: 'element', phase: 'installation', operation: 'install_wall', 'form / work unit': 'pcs', 'quantity in price unit': 1, 'installation cost': 30 }),
        row({ category: 'element', phase: 'finishing', operation: 'finish_on_site', 'form / work unit': 'm2', 'quantity in price unit': 8.1, 'finishing cost': 64.8 }),
        row({ product: 'sls-38x235, wff-140', 'material cost': 150, 'installation cost': 30 }),   // the block's total: no phase
        row({ ...head('floor', 'm2', 10), phase: 'material', product: 'sls-38x235', 'form / work unit': 'beam', 'material cost': 80 }),
        op('fetch', 'preparation', 'sls-38x235', 'pcs', 3, 13.5),
    ]
    /** A stand-in for a cloudcalc workbook. */
    function workbook()
    {
        const tables: Record<string, Array<any>> = { products: ROWS, operations: RATES, components: COMPONENTS_TABLE }
        return {
            table: (name: string) => tables[name] as Array<Record<string, unknown>>,
            tables: () => Object.keys(tables).map(name => ({ name })),
            namedRanges: () => [{ name: 'outputs.wall.costm2', range: 'AA40' }, { name: 'outputs.wall.costm3', range: 'AA42' },
                { name: 'outputs.floor.costm2', range: 'AA60' }, { name: 'outputs.floor.costm3', range: 'AA62' }],
            compute: () => ({ margins: { material: 10, labor: 20, general: 0 }, waste: [['beam', 0.1], ['batt', 0.05]] }),
        }
    }
    const sheet = () => new ProductManager().fromWorkbook(workbook())

    it('prices a beam by its length with the waste of its vorm, and its labour by the recipe in its component', () =>
    {
        const pm = sheet().assign('SLS', [box(38, 140, 2700), box(38, 140, 2700)], { component: 'wall' })
        const line = pm.compute().lines[0]!

        expect(line.costs!.material).toBeCloseTo(5.4 * 5 * 1.1, 6)
        // a beam of another size follows the group in this block: pakken 1 x st, afkorten 2 x st
        expect(line.labour).toBe('wall/SLS')
        expect(line.costs!.preparation).toBeCloseTo(2 * 1.5 + 2 * 2 * 0.5, 6)
        expect(line.costs!.total).toBeCloseTo(29.7 + 5, 6)
    })

    it('counts the same product by the recipe of each component it is in', () =>
    {
        const pm = sheet()
            .add('sls-38x235', { pcs: 2, length: 5 }, { component: 'wall' })
            .add('sls-38x235', { pcs: 1, length: 3 }, { component: 'floor' })
        const line = pm.compute().lines[0]!

        expect(line.labour).toBe('wall/sls-38x235, floor/sls-38x235')
        expect(line.costs!.preparation).toBeCloseTo((2 * 1.5 + 2 * 2 * 0.5) + (1 * 3 * 1.5), 6)
    })

    it('falls back from the component to the sheet: same product, then group, then vorm', () =>
    {
        const source = (id: string, q: any, options?: any) => sheet().add(id, q, options).compute().lines[0]!.labour
        expect(source('sls-38x235', { pcs: 1, length: 1 })).toBe('sls-38x235')
        expect(source('sls-38x140', { pcs: 1, length: 1 })).toBe('SLS')
        expect(source('sls-t-38x140', { pcs: 1, length: 1 })).toBe('beam')
    })

    it('follows the recipe of the product it is told to, where it has no row of its own', () =>
    {
        // sls-38x140 has none in the wall: by its group it would take SLS; told, it takes the mats' recipe
        const told = sheet().add('sls-38x140', { pcs: 2, length: 5 }, { component: 'wall', recipe: 'wff-140' }).compute().lines[0]!
        expect(told.labour).toBe('wall/wff-140')
        expect(told.costs!.assembly).toBeCloseTo(2 * 2, 6)
        // a product with its own row keeps it
        expect(sheet().add('sls-38x235', { pcs: 1 }, { component: 'wall', recipe: 'wff-140' }).compute().lines[0]!.labour).toBe('wall/sls-38x235')
    })

    it('takes the steps most recipes have, at the median factor, when it merges them', () =>
    {
        // two rows for sls-38x235: pakken at 1 and at 3; afkorten only in one of two still counts
        const line = sheet().add('sls-38x235', { pcs: 1 }).compute().lines[0]!
        expect(line.costs!.preparation).toBeCloseTo(2 * 1.5 + 2 * 0.5, 6)
    })

    it('reports a product without any recipe or price, instead of pricing it at nothing silently', () =>
    {
        const overview = sheet().add('screw-ss-6x100', { pcs: 10 }).add('sls-t-38x140', { pcs: 1, length: 2 }).compute()
        expect(overview.noRecipe).toEqual(['screw-ss-6x100'])
        expect(overview.noPrice).toEqual(['sls-t-38x140'])
        expect(overview.lines[0]!.costs!.material).toBeCloseTo(10 * 0.5 * 1, 6)
    })

    it('adds the margins to the totals, not to the lines', () =>
    {
        const overview = sheet().add('sls-38x235', { pcs: 2, length: 10 }, { component: 'wall' }).compute()
        const line = overview.lines[0]!.costs!
        expect(overview.material).toBeCloseTo(line.material * 1.1, 6)
        expect(overview.preparation).toBeCloseTo(line.preparation * 1.2, 6)
        expect(overview.total).toBeCloseTo(line.material * 1.1 + line.preparation * 1.2, 6)
    })

    it('adds the work on the element by size, from the representative component', () =>
    {
        const pm = sheet().elementWork('wall', { area: 16.2 })
        const overview = pm.compute()

        expect(pm.list().map(l => [l.id, l.kind])).toEqual([['install_wall', 'operation'], ['finish_on_site', 'operation']])
        expect(pm.list()[0]!.pcs).toBeCloseTo(2, 6)
        expect(pm.list()[1]!.area).toBeCloseTo(16.2, 6)
        expect(overview.installation).toBeCloseTo(2 * 30 * 1.2, 6)
        expect(overview.finishing).toBeCloseTo(16.2 * 8 * 1.2, 6)
        expect(() => sheet().elementWork('wall', { pcs: 1 })).toThrow(/sized in m2: give area/)
        expect(() => sheet().elementWork('nope', { pcs: 1 })).toThrow(/no component 'nope'.*It has: wall, floor/)
    })

    describe('the table layout: the component\'s id on every row, its first row says what it is', () =>
    {
        const t = (component: string, cells: Record<string, unknown>) => row({ component, ...cells })
        const first = (component: string, name: string, size: number, extra: Record<string, unknown> = {}) => t(component, {
            ...head(component, 'm2', size), 'building part': 'shell', 'component group': 'walls', 'name (in the offer)': name, category: '', ...extra })
        /** A wall whose beams are on two rows (frame and blocking) with one set of operations, and work per element and per m2 */
        const TABLE = [
            first('wall', 'Timber frame wall (Rc 5.2)', 8.1, { 'Rc (m2K/W)': 5.24, source: 'archiyou/timberwall@0.31' }),
            t('wall', { category: 'structural_timber', phase: 'material', product: 'sls-38x235', 'form / work unit': 'beam', 'pieces (total)': 6, 'material cost': 60, 'GWP A1-A3 (kg)': -100 }),
            t('wall', { category: 'structural_timber', phase: 'preparation', product: 'sls-38x235', operation: 'fetch', 'form / work unit': 'pcs', per: 'pcs', factor: 1, 'preparation cost': 13.5 }),
            t('wall', { category: 'insulation', phase: 'material', product: 'wff-140', 'form / work unit': 'batt', 'pieces (total)': 6, 'material cost': 50 }),
            t('wall', { category: 'structural_timber', phase: 'material', product: 'sls-38x235', 'form / work unit': 'beam', 'pieces (total)': 3, 'material cost': 40, 'GWP A1-A3 (kg)': -50 }),
            t('wall', { category: 'fasteners', phase: 'material', product: 'screw-ss-6x100', 'form / work unit': 'piece', 'pieces (total)': 30, 'material cost': 15 }),
            t('wall', { category: 'element', phase: 'installation', operation: 'install_wall', 'form / work unit': 'pcs', per: 'element', factor: 1, 'quantity in price unit': 1, 'installation cost': 30 }),
            t('wall', { category: 'element', phase: 'finishing', operation: 'finish_on_site', 'form / work unit': 'm2', per: 'area', factor: 1, 'quantity in price unit': 8.1, 'finishing cost': 64.8 }),
            first('wall_esb', 'Timber frame wall, ESB', 8.1, { 'variant of': 'wall' }),
            t('wall_esb', { category: 'structural_timber', phase: 'material', product: 'sls-38x235', 'form / work unit': 'beam', 'pieces (total)': 9, 'material cost': 100 }),
        ]
        const tableSheet = () => ({ ...workbook(), table: (name: string) => name === 'components' ? TABLE : workbook().table(name), namedRanges: () => [] })

        it('reads the components in it, with what their first row says, and the rows of each', () =>
        {
            const blocks = readComponents(TABLE)!
            expect([...blocks.keys()]).toEqual(['wall', 'wall_esb'])
            const wall = blocks.get('wall')!
            expect(wall.layout).toBe('table')
            expect(wall.info).toEqual({ building_part: 'shell', group: 'walls', name: 'Timber frame wall (Rc 5.2)', variantOf: '', rc: 5.24, source: 'archiyou/timberwall@0.31' })
            expect(blocks.get('wall_esb')!.info.variantOf).toBe('wall')
            expect(wall.costs).toMatchObject({ material: 165, preparation: 13.5, installation: 30, finishing: 64.8 })
            expect(wall.gwp).toEqual([-150, 0, 0])
            // an operation is per all rows of its product: each row has it, so the two weigh back to 1 x pcs
            expect(wall.products.filter(p => p.id === 'sls-38x235').map(p => p.steps.length)).toEqual([1, 1])
            expect(combineRows(wall.products.filter(p => p.id === 'sls-38x235'))).toEqual([{ operation: 'fetch', phase: 'preparation', per: 'pcs', factor: 1 }])
            expect(wall.element).toEqual([
                { operation: 'install_wall', quantity: 'pcs', amount: 1, per: 'element', factor: 1 },
                { operation: 'finish_on_site', quantity: 'area', amount: 8.1, per: 'area', factor: 1 }])
        })

        it('has its components without named ranges, and prices them from their rows with the margins', () =>
        {
            const pm = new ProductManager().fromWorkbook(tableSheet())
            const prices = pm.prices()
            expect(prices.map(p => [p.component, p.name, p.group, p.unit])).toEqual([['wall', 'Timber frame wall (Rc 5.2)', 'walls', 'm2'], ['wall_esb', 'Timber frame wall, ESB', 'walls', 'm2']])
            expect(prices[0]!.material).toBeCloseTo(165 / 8.1 * 1.1, 6)
            expect(prices[0]!.installation).toBeCloseTo(30 / 8.1 * 1.2, 6)
            // the products, without the screws
            expect(prices[0]!.description).not.toMatch(/screw|Schroef/i)
            // a mass of it is priced by the rows too
            expect(pm.add('wall', { area: 16.2 }).compute().lines[0]!.costs!.material).toBeCloseTo(165 * 2, 6)
        })

        it('adds the work on the element per element, or per m2 of it', () =>
        {
            const pm = new ProductManager().fromWorkbook(tableSheet()).elementWork('wall', { area: 16.2 })
            expect(pm.list().map(l => [l.id, l.pcs, l.area])).toEqual([['install_wall', 1, 0], ['finish_on_site', 0, 16.2]])
        })
    })

    it('completes a component with the products of its block the model does not show, by size', () =>
    {
        // the wall's block: 9 beams of 24.3 m1 and 6 mats of 7.29 m2, for 8.1 m2
        const wb = workbook()
        const rows = COMPONENTS_TABLE.map(r => r.component === 'wall' ? { ...r, 'pieces (total)': 9, 'length (total m)': 24.3 }
            : r.product === 'wff-140' && r.phase === 'material' ? { ...r, 'pieces (total)': 6, 'area (total m2)': 7.29 } : r)
        const completed = () => new ProductManager().fromWorkbook({ ...wb, table: (name: string) => name === 'components' ? rows : wb.table(name) })

        // a beam of the same line in the model stands for the block's beam: only the mats and the element work are added
        const pm = completed().assign('SLS', [box(38, 140, 2700)], { component: 'wall' }).complete('wall', { area: 16.2 })
        expect(pm.list().map(l => [l.id, l.kind])).toEqual([['sls-38x140', 'product'], ['wff-140', 'product'],
            ['install_wall', 'operation'], ['finish_on_site', 'operation']])
        expect(line(pm, 'wff-140').pcs).toBeCloseTo(12, 6)
        expect(line(pm, 'wff-140').area).toBeCloseTo(14.58, 6)
        expect(pm.compute().lines[1]!.labour).toBe('wall/wff-140')

        // without a model, all of it; and what the model has another build-up for can be left out
        expect(completed().complete('wall', { area: 8.1 }).list().map(l => l.id)).toEqual(['sls-38x235', 'wff-140', 'install_wall', 'finish_on_site'])
        expect(line(completed().complete('wall', { area: 8.1 }), 'sls-38x235').length).toBeCloseTo(24.3, 6)
        expect(completed().complete('wall', { area: 8.1 }, { except: ['wff-140'] }).list().map(l => l.id)).toEqual(['sls-38x235', 'install_wall', 'finish_on_site'])
        expect(() => completed().complete('wall', { pcs: 1 })).toThrow(/sized in m2: give area/)
    })

    it('prices a component as a whole: per its unit, or per m3 when it has a volume', () =>
    {
        const perUnit = sheet().add('wall', { area: 16.2 }).compute()
        expect(perUnit.lines[0]!.costs!.material).toBeCloseTo(150 * 2, 6)
        expect(perUnit.lines[0]!.costs!.installation).toBeCloseTo(30 * 2, 6)
        expect(perUnit.lines[0]!.labour).toBeNull()

        const perVolume = sheet().add('wall', { volume: 3.24 }).compute()  // the representative volume is 1.62 m3
        expect(perVolume.lines[0]!.costs!.material).toBeCloseTo(150 * 2, 6)
    })

    it('refuses a component it does not know, and clears the costs on a change', () =>
    {
        expect(() => sheet().assign('SLS', box(38, 140, 2700), { component: 'wal' })).toThrow(/no component 'wal'/)
        expect(() => sheet().add('sls-38x140', { pcs: 1 }, { component: 'wal' })).toThrow(/no component 'wal'/)

        const pm = sheet().add('install_wall', { pcs: 1 })
        pm.compute()
        expect(pm.list()[0]!.costs).not.toBeNull()
        pm.add('crosscut', { pcs: 2 })
        expect(pm.list().every(l => l.costs === null)).toBe(true)
    })

    it('takes the Dutch ids and quantities of before 2026-12 as their English ones, and says so once each', () =>
    {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const pm = sheet()
            .add('montagewand', { st: 1 } as any)
            .add('montagewand', { st: 1 } as any)
            .add('sls-38x235', { st: 2, lengte: 10 } as any, { component: 'wall' })
        expect(pm.list().map(l => [l.id, l.pcs, l.length])).toEqual([['sls-38x235', 2, 10], ['install_wall', 2, 0]])
        expect(warn.mock.calls.map(c => c[0])).toEqual([
            "ProductManager.add(): 'montagewand' is now 'install_wall' (MAKE_DATABASE is English since 2026-12)",
            "ProductManager.add(): the quantity 'st' is now 'pcs' (MAKE_DATABASE is English since 2026-12)",
            "ProductManager.add(): the quantity 'lengte' is now 'length' (MAKE_DATABASE is English since 2026-12)",
        ])
        warn.mockRestore()
        const english = sheet().add('install_wall', { pcs: 2 }).add('sls-38x235', { pcs: 2, length: 10 }, { component: 'wall' }).compute()
        expect(pm.compute().total).toBeCloseTo(english.total, 6)
    })

    it('reads a workbook of the sheet when it was Dutch as its English translation', () =>
    {
        const book = (tables: Record<string, Array<Record<string, unknown>>>, outputs: Record<string, unknown>) => ({
            table: (name: string) => tables[name] ?? [],
            tables: () => Object.keys(tables).map(name => ({ name })),
            namedRanges: () => [],
            compute: () => outputs,
        })
        const dutch = book({
            producten: [{ product_id: 'sls-38x235', productgroep: 'SLS', vorm: 'balk', breedte: 38, hoogte: 235, lengte: 5400, basiseenheid: 'st', prijseenheid: 'st', 'prijs per basiseenheid': 54 }],
            bewerkingen: [{ naam: 'afkorten', fase: 'voorbewerking', werkeenheid: 'st', 'kosten (EUR per werkeenheid)': 0.5, 'tijd (seconden)': 60 },
                { naam: 'montagewand', fase: 'montage', werkeenheid: 'st', 'kosten (EUR per werkeenheid)': 30, 'tijd (seconden)': 3600 }],
            componenten: [
                { component: 'hsbwand', 'eenheid maat': 'm2', 'representatieve maat': 8.1, fase: '', product: '', bewerking: '', per: '', factor: '', 'naam (in de offerte)': 'HSB wand' },
                { component: 'hsbwand', fase: 'materiaal', product: 'sls-38x235', bewerking: '', 'vorm / werkeenheid': 'balk', 'stuks (totaal)': 9, 'lengte (totaal m1)': 24.3, per: '', factor: '', materiaalkosten: 100 },
                { component: 'hsbwand', fase: 'voorbewerking', product: 'sls-38x235', bewerking: 'afkorten', 'vorm / werkeenheid': 'st', per: 'st', factor: 2, voorbewerkingskosten: 9 },
                { component: 'hsbwand', bouwdeel: 'element', fase: 'montage', product: '', bewerking: 'montagewand', 'vorm / werkeenheid': 'st', 'hoeveelheid in prijseenheid': 1, per: 'element', factor: 1, montagekosten: 30 },
            ],
        }, { marges: { materiaal: 10, arbeid: 20, algemeen: 5 }, verlies: [['balk', 0.1]] })
        const english = book({
            products: [{ product_id: 'sls-38x235', product_group: 'SLS', form: 'beam', width: 38, height: 235, length: 5400, 'base unit': 'pcs', 'price unit': 'pcs', 'price per base unit': 54 }],
            operations: [{ name: 'crosscut', phase: 'preparation', 'work unit': 'pcs', 'cost (EUR per work unit)': 0.5, 'time (seconds)': 60 },
                { name: 'install_wall', phase: 'installation', 'work unit': 'pcs', 'cost (EUR per work unit)': 30, 'time (seconds)': 3600 }],
            components: [
                { component: 'timber_frame_wall', 'size unit': 'm2', 'representative size': 8.1, phase: '', product: '', operation: '', per: '', factor: '', 'name (in the offer)': 'HSB wand' },
                { component: 'timber_frame_wall', phase: 'material', product: 'sls-38x235', operation: '', 'form / work unit': 'beam', 'pieces (total)': 9, 'length (total m)': 24.3, per: '', factor: '', 'material cost': 100 },
                { component: 'timber_frame_wall', phase: 'preparation', product: 'sls-38x235', operation: 'crosscut', 'form / work unit': 'pcs', per: 'pcs', factor: 2, 'preparation cost': 9 },
                { component: 'timber_frame_wall', category: 'element', phase: 'installation', product: '', operation: 'install_wall', 'form / work unit': 'pcs', 'quantity in price unit': 1, per: 'element', factor: 1, 'installation cost': 30 },
            ],
        }, { margins: { material: 10, labor: 20, general: 5 }, waste: [['beam', 0.1]] })
        const reckon = (wb: any) =>
        {
            const pm = new ProductManager().fromWorkbook(wb).assign('SLS', [box(38, 235, 2700), box(38, 235, 2700)], { component: 'timber_frame_wall' })
                .complete('timber_frame_wall', { area: 16.2 })
            const { lines, ...totals } = pm.compute()
            return { totals, lines: lines.map(l => [l.id, l.kind, l.form, l.pcs, l.length, l.labour, l.costs]) }
        }
        const fromDutch = reckon(dutch)
        expect(fromDutch).toEqual(reckon(english))
        expect(fromDutch.lines.map(l => l[0])).toEqual(['sls-38x235', 'install_wall'])
        expect(fromDutch.totals.preparation).toBeCloseTo(2 * 2 * 0.5 * 1.2 * 1.05, 6)
    })

    it('needs the sheet, with its recipes and margins', () =>
    {
        expect(() => products().compute()).toThrow(/needs the sheet/)
        expect(() => new ProductManager().fromWorkbook({} as any)).toThrow(/expected a workbook/)

        const noRecipes = { ...workbook(), tables: () => [{ name: 'products' }, { name: 'operations' }] }
        expect(() => new ProductManager().fromWorkbook(noRecipes).compute()).toThrow(/no recipes: a named range tables.components/)
        const builderLayout = { ...workbook(), table: (name: string) => (name === 'components' ? [{ component: 'wall', hoofdconstructie: 'sls' }] : workbook().table(name)) }
        expect(() => new ProductManager().fromWorkbook(builderLayout).compute()).toThrow(/no recipes/)
        const noMargins = { ...workbook(), compute: () => ({}) }
        expect(() => new ProductManager().fromWorkbook(noMargins).compute()).toThrow(/no margins: named ranges outputs.margins/)
    })

    it('orders beams in lengths of stock, cut from them longest part first', () =>
    {
        // two parts of 2600 and a saw cut of 4 fit in 5400; two of 2700 do not
        expect(cutLengths([2600, 2600, 2600], 5400)).toBe(2)
        expect(cutLengths([2700, 2700], 5400)).toBe(2)
        expect(cutLengths([2700, 2700], 5400, 0)).toBe(1)
        expect(cutLengths([400, 3000, 2000], 5400)).toBe(2)

        const pm = sheet().assign('SLS', [box(38, 140, 2600), box(38, 140, 2600), box(38, 140, 2600)], { component: 'wall' })
        expect(pm.orderList()).toEqual([expect.objectContaining({
            component: '', product: 'sls-38x140', stock: [5400], quantity: 2, unit: 'pcs', net: 7.8, netUnit: 'm', price: 27, total: 54 })])

        // the parts of all components are cut from the same lengths, those of each component from its own
        const two = sheet()
            .assign('SLS', [box(38, 140, 2600)], { component: 'wall' })
            .assign('SLS', [box(38, 140, 2600)], { component: 'floor' })
        expect(two.orderList().map(l => l.quantity)).toEqual([1])
        expect(two.orderList({ byComponent: true }).map(l => [l.component, l.quantity])).toEqual([['wall', 1], ['floor', 1]])
    })

    it('orders sheets by their area with the waste of their vorm, pieces by the piece: a line per product', () =>
    {
        const pm = sheet()
            .add('screw-ss-6x100', { pcs: 10.2 }, { component: 'wall' })
            .add('wff-140', { pcs: 4, area: 3 }, { component: 'wall' })
            .add('wff-140', { pcs: 1, area: 0.5 }, { component: 'floor' })
        const order = pm.orderList()

        // the mats of both: 3.5 m2 with 5 % waste in mats of 0.77625 m2 at 8 per m2; sheets before pieces
        expect(order.map(l => l.product)).toEqual(['wff-140', 'screw-ss-6x100'])
        expect(order[0]).toMatchObject({ component: '', stock: [575, 1350], quantity: 5, unit: 'pcs', net: 3.5, netUnit: 'm2' })
        expect(order[0]!.price).toBeCloseTo(0.77625 * 8, 6)
        expect(order[1]).toMatchObject({ description: 'screw-ss-6x100 6x100', quantity: 11, unit: 'pcs', price: 0.5 })

        // per component: 3 m2 is 5 mats, 0.5 m2 is 1
        expect(pm.orderList({ byComponent: true }).map(l => [l.component, l.product, l.quantity]))
            .toEqual([['wall', 'wff-140', 5], ['wall', 'screw-ss-6x100', 11], ['floor', 'wff-140', 1]])
    })

    it('orders the products of a component the model has as a whole, scaled by size', () =>
    {
        // the floor's block: 4 beams of 20 m1 for 10 m2
        const wb = workbook()
        const rows = COMPONENTS_TABLE.map(r => r.component === 'floor' ? { ...r, 'pieces (total)': 4, 'length (total m)': 20 } : r)
        const pm = new ProductManager().fromWorkbook({ ...wb, table: (name: string) => name === 'components' ? rows : wb.table(name) })
            .add('floor', { area: 20 })

        // 40 m1 with 10 % waste in lengths of 5.4 m at 54
        expect(pm.orderList({ byComponent: true })).toEqual([expect.objectContaining({ component: 'floor', product: 'sls-38x235', net: 40, quantity: 9, price: 54, total: 486 })])
    })

    it('gives the order list as a table with its total, also per component with a total for each', () =>
    {
        const calc = new Calc()
        calc.setArchiyou({} as any)
        const pm = new ProductManager(() => ({ calc }) as any).fromWorkbook(workbook())
            .assign('SLS', [box(38, 140, 2600)], { component: 'wall' })
            .add('screw-ss-6x100', { pcs: 10 }, { component: 'floor' })
        const table = pm.orderTable()

        expect(calc.db.table('order')).toBe(table)
        expect(table.columns()).toEqual(['product', 'description', 'stock (mm)', 'quantity', 'unit', 'net', 'price per unit', 'price'])
        expect(table.toData()[0]).toEqual({ product: 'sls-38x140', description: 'sls-38x140 38x140', 'stock (mm)': '5400',
            quantity: 1, unit: 'pcs', net: '2.6 m', 'price per unit': 27, price: 27 })
        expect(table.computeFooterRows().map(f => [f.values.product, f.values.description, f.values.price])).toEqual([['Total', 'excl. margins and VAT', 32]])
        // the html page has the total too
        expect(table.toHtml()).toMatch(/<tfoot>\n<tr class="line b"><td>Total<\/td><td>excl\. margins and VAT<\/td>.*<td class="n">32<\/td><\/tr>\n<\/tfoot>/)

        const split = pm.orderTable('order_split', { byComponent: true })
        expect(split.columns()[0]).toBe('component')
        expect(split.computeFooterRows().map(f => [f.values.component, f.values.product, f.values.price])).toEqual([
            ['wall', 'subtotal', 27], ['floor', 'subtotal', 5], ['Total', 'excl. margins and VAT', 32]])

        // one component: without the component column
        const wall = pm.orderTable('order_wall', { component: 'wall' })
        expect(wall.columns()[0]).toBe('product')
        expect(wall.toData()).toHaveLength(1)
        expect(wall.computeFooterRows().map(f => f.values.price)).toEqual([27])
    })
})

describe('ProductManager.offer()', () =>
{
    /** The product sheet as it was in Dutch, read as its English translation: three components, two of
     *  them alternatives in group wanden (walls), and the surcharges. */
    function sheet()
    {
        const rows = PRODUCTS.map(p => p.product_id === 'sls-38x140' ? { ...p, type: 'SLS-regel, C24' } : p.product_id === 'gyp-12.5-1200' ? { ...p, type: 'Gipsplaat (A, verzonken), standaard' } : p)
        const outputs: Record<string, any> = {
            wall: { costm2: 150, costm3: 600, costs: [60, 0, 15, 30, 25, 20], gebouwdeel: 'casco', groep: 'wanden', naam: 'HSB wand', producten: 'sls-38x140, gyp-12.5-1200, sls-38x140' },
            strawwall: { costm2: 140, costm3: 350, costs: [50, 0, 30, 30, 20, 10], gebouwdeel: 'casco', groep: 'wanden', naam: 'Strobalen wand', producten: '' },
            kitchen: { costst: 2000, costm3: 1600, costs: [1600, 0, 100, 100, 100, 100], gebouwdeel: 'interieur', groep: 'keuken', naam: 'Basiskeuken', producten: '' },
            opslagen: { projectkosten: 2, winst: 8 },
        }
        return {
            table: (name: string) => (name === 'producten' ? rows : OPERATIONS) as Array<Record<string, unknown>>,
            tables: () => [{ name: 'producten' }, { name: 'bewerkingen' }],
            // in the sheet's order: the row of each component's cost per m3
            namedRanges: () => [['kitchen', 'st', 265], ['wall', 'm2', 42], ['strawwall', 'm2', 70]]
                .flatMap(([c, unit, row]) => [{ name: `outputs.${c}.cost${unit}`, range: `AD${Number(row) - 2}` }, { name: `outputs.${c}.costm3`, range: `AD${row}` }]),
            compute: () => outputs,
        }
    }
    /** The template: what two builders published, its own fixed prices, and a row for wanden, keuken and vlonder. */
    function template()
    {
        const sent: Array<any> = []
        const price = (bouwer: string, groep: string, component: string, naam: string, eenheid: string, perUnit: number, perM3: number | '') =>
            ({ bouwer, prijspeil: 46325, gebouwdeel: 'casco', groep, component, naam, eenheid, 'totaal per eenheid': perUnit, 'totaal per m3': perM3 })
        const prijzen = [
            price('alle', 'logistiek', 'logistiek', 'Logistiek (< 100 km)', 'dag', 2100, ''),
            price('Bouwer A', 'wanden', 'wall', 'HSB wand', 'm2', 150, 600),
            price('Bouwer A', 'keuken', 'kitchen', 'Basiskeuken', 'st', 2000, 1600),
            price('Bouwer B', 'wanden', 'strawwall', 'Strobalen wand', 'm2', 140, 350),
            price('Bouwer B', 'wanden', 'wall', 'HSB wand B', 'm2', 170, 680),
            { bouwer: '', component: '' },
        ]
        const bouwers = [
            { bouwer: 'Bouwer A', 'Full Service': true, 'DIY Full': true },
            { bouwer: 'Bouwer B', 'Full Service': true, 'DIY Full': false },
        ]
        return {
            sent,
            tables: () => [{ name: 'bouwersprijzen' }, { name: 'bouwers' }],
            table: (name: string) => (name === 'bouwersprijzen' ? prijzen : name === 'bouwers' ? bouwers : []) as Array<Record<string, unknown>>,
            namedRanges: () => ['wanden', 'keuken', 'logistiek', 'footprint'].map(g => ({ name: `inputs.${g}`, range: 'A1' })),
            compute: (input: any) => { sent.push(input); return {} },
        }
    }

    it('lists the components with a group and a name as the price list, in the order of the sheet', () =>
    {
        const prices = new ProductManager().fromWorkbook(sheet()).prices()
        expect(prices.map(p => [p.group, p.component, p.name, p.unit])).toEqual([
            ['walls', 'wall', 'HSB wand', 'm2'], ['walls', 'strawwall', 'Strobalen wand', 'm2'], ['kitchen', 'kitchen', 'Basiskeuken', 'pcs']])
        expect(prices[0]).toMatchObject({ building_part: 'shell', material: 60, onsite: 0, preparation: 15, assembly: 30, installation: 25, finishing: 20 })
        // the products by their type up to a comma outside brackets, and their size; each once
        expect(prices[0]!.description).toBe('SLS-regel 38x140, Gipsplaat (A, verzonken) 12.5 mm')

        // the row of the cell, not a digit in the tab's name
        const wb = sheet()
        const tab = { ...wb, namedRanges: () => wb.namedRanges().map(r => ({ ...r, range: `'componenten2'!$${r.range.replace(/(\d+)/, '$$$1')}` })) }
        expect(new ProductManager().fromWorkbook(tab).prices().map(p => p.component)).toEqual(['wall', 'strawwall', 'kitchen'])
    })

    it('opens the template by its URL with the run\'s cloudcalc module', () =>
    {
        const opened: Array<any> = []
        const cloudcalc = { open: (ref: string, opts: any) => { opened.push([ref, opts]); return template() } }
        const run = (resolve: (name: string) => any) => new ProductManager(() => ({ modules: { resolve } } as any))
        const URL = 'https://docs.google.com/spreadsheets/d/abc/edit'

        new Offer(run(() => cloudcalc).fromOffer(URL, { key: 'urbuild' })).add('wall', { area: 2 })
        expect(opened).toEqual([[URL, { key: 'urbuild' }]])
        const undeclared = run((name) => { throw new Error(`$module('${name}'): no such module`) })
        expect(() => undeclared.fromOffer(URL)).toThrow(/make\.offer\(url\): the offer template is opened with the cloudcalc module/)
    })

    it('reads its components from what the builders published, without a builder\'s own sheet', () =>
    {
        const pm = new ProductManager().fromOffer(template() as any)
        expect(pm.add('wall', { area: 3 }).add('strawwall', { area: 2 }).list().map(l => [l.id, l.kind])).toEqual([['wall', 'component'], ['strawwall', 'component']])
        expect(() => pm.add('logistiek', { pcs: 1 })).toThrow(/not a product, an operation or a component/)
        expect(() => new ProductManager().fromOffer(sheet() as any)).toThrow(/expected the URL of an offer template/)

        // a copy made before the price list was renamed (tables.prijzen) still reads
        const wb = template()
        const old = { ...wb, tables: () => [{ name: 'prijzen' }, { name: 'bouwers' }],
            table: (name: string) => wb.table(name === 'prijzen' ? 'bouwersprijzen' : name) }
        expect(new ProductManager().fromOffer(old as any).add('wall', { area: 3 }).list().map(l => l.id)).toEqual(['wall'])
    })

    it('fills the quantity of each component group of the model in the unit of the builder\'s component', () =>
    {
        const wb = template()
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const offer = new Offer(new ProductManager().fromOffer(wb as any))
            .add('wall', { area: 7.5 }).add('wall', { area: 2.5 })
            .add('kitchen', box(2400, 600, 900))          // a mass: 1.296 m3 at 1600 per m3 is 1.0368 kitchens of 2000
        const pm = { offer: (o: any) => offer.compute(o), add: (c: string, q: any) => { offer.add(c, q); return pm } }
        expect(pm.offer({ scenario: 'Full Service', inputs: { floorarea_net: 54 } })).toBe(wb)

        expect(wb.sent[0]).toEqual({
            wanden: 10, keuken: 1.04, logistiek: 0,
            bouwer: 'Bouwer A', scenario: 'Full Service', floorarea_net: 54,
        })

        // another builder: no kitchen; a scenario it does not offer
        pm.offer({ bouwer: 'Bouwer B', scenario: 'DIY Full' })
        expect(wb.sent[1]).toEqual({ bouwer: 'Bouwer B', scenario: 'DIY Full', wanden: 10, keuken: 0, logistiek: 0 })
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Bouwer B does not offer the scenario 'DIY Full'/))
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Bouwer B has no price for component 'kitchen'/))

        // two alternatives of one group in the model: the row shows the first, and says so
        pm.add('strawwall', { area: 3 }).offer({ bouwer: 'Bouwer B' })
        expect(wb.sent[2].wanden).toBe(10)
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/'wall' and 'strawwall' are both in group 'wanden'/))
        warn.mockRestore()

        expect(() => pm.offer({ bouwer: 'Bouwer C' })).toThrow(/no builder 'Bouwer C' in the template; it has: Bouwer A, Bouwer B/)

        // a space after the name in the BOUWERS tab
        const spaced = template()
        const typed = { ...spaced, table: (name: string) => name === 'bouwers'
            ? spaced.table(name).map(b => ({ ...b, bouwer: `${b.bouwer} ` })) : spaced.table(name) }
        new ProductManager().fromOffer(typed as any).add('wall', { area: 1 }).offer({ bouwer: 'Bouwer B' })
        expect(spaced.sent[0]).toMatchObject({ bouwer: 'Bouwer B', wanden: 1 })
        expect(() => new ProductManager().fromRows(PRODUCTS).offer()).toThrow(/needs the offer template/)
    })

    it('gives the outputs of the last offer, also of another scenario, without changing the offer', () =>
    {
        const wb = template()
        const totals: Record<string, number> = { 'Full Service': 70000, 'DIY Full': 40000 }
        wb.compute = (input: any) => { wb.sent.push(input); return { bouwkosten: { totaal: totals[input.scenario] }, specificaties: { uren: 300 } } }
        const pm = new ProductManager().fromOffer(wb as any).add('wall', { area: 10 })
        expect(() => pm.offerOutputs()).toThrow(/needs an offer first/)

        pm.offer({ scenario: 'Full Service' })
        expect(pm.offerOutputs().bouwkosten.totaal).toBe(70000)
        expect(pm.offerOutputs({ scenario: 'DIY Full' }).bouwkosten.totaal).toBe(40000)
        expect(pm.offerOutputs().specificaties.uren).toBe(300)
        expect(wb.sent.at(-1)).toMatchObject({ scenario: 'Full Service', wanden: 10 })
    })
})
