import { describe, it, expect } from 'vitest'

import { ParamManager } from '../../../src/execution/ParamManager'
import { ScriptParam } from '../../../src/execution/ScriptParam'
import type { ScriptParamData } from '../../../src/execution/types'

// ── define() — ergonomic (name, type, options) form ──────────────────────────

describe('ParamManager.define() — ergonomic form', () =>
{
    it('builds a number param from friendly options (min/max/step/default)', () =>
    {
        const pm = new ParamManager()
        pm.define('width', 'number', { min: 50, max: 200, step: 5, default: 120, group: 'Size' })

        const p = pm.getParamsMap()['WIDTH']
        expect(p).toBeDefined()
        expect(p.name).toBe('WIDTH')                 // normalised to uppercase
        expect(p._definedProgrammatically).toBe(true)
        expect(p.group).toBe('Size')
        expect((p.schema as any).minimum).toBe(50)
        expect((p.schema as any).maximum).toBe(200)
        expect((p.schema as any).multipleOf).toBe(5)
        expect(p.default).toBe(120)
    })

    it('builds an options param from the options alias → schema.enum', () =>
    {
        const pm = new ParamManager()
        pm.define('mode', 'options', { options: ['a', 'b', 'c'], default: 'a' })

        const p = pm.getParamsMap()['MODE']
        expect((p.schema as any).enum).toEqual(['a', 'b', 'c'])
        expect(p.default).toBe('a')
    })

    it('types an options param by its values: numbers make a number param', () =>
    {
        const pm = new ParamManager()
        pm.define('depth', 'options', { options: [120, 140, 184, 235], default: 120 })

        const schema = pm.getParamsMap()['DEPTH'].schema as any
        expect(schema.type).toBe('number')
        expect(schema.enum).toEqual([120, 140, 184, 235])
    })

    it('takes a requested value of a numeric options param', () =>
    {
        const pm = new ParamManager()
        pm._requestValues = { DEPTH: 235 }
        pm.define('DEPTH', 'options', { options: [120, 140, 184, 235], default: 120 })

        expect(pm.getParamsMap()['DEPTH']._value).toBe(235)
    })

    it('keeps an options param of words a string param', () =>
    {
        const pm = new ParamManager()
        pm.define('mode', 'options', { options: ['a', 'b'], default: 'a' })

        expect((pm.getParamsMap()['MODE'].schema as any).type).toBe('string')
    })

    it('builds a boolean param', () =>
    {
        const pm = new ParamManager()
        pm.define('show', 'boolean', { default: true })
        expect(pm.getParamsMap()['SHOW'].default).toBe(true)
    })

    it('throws when type is missing in the ergonomic form', () =>
    {
        const pm = new ParamManager()
        // @ts-expect-error intentionally omitting type
        expect(() => pm.define('foo')).toThrow()
    })
})

// ── define() — object / ScriptParamData form (back-compat) ───────────────────

describe('ParamManager.define() — object form', () =>
{
    it('still accepts a raw ScriptParamData object', () =>
    {
        const pm = new ParamManager()
        pm.define({ name: 'size', type: 'number', schema: { type: 'number', minimum: 0, maximum: 10, default: 5 } } as ScriptParamData)

        const p = pm.getParamsMap()['SIZE']
        expect(p).toBeDefined()
        expect(p._definedProgrammatically).toBe(true)
        expect((p.schema as any).maximum).toBe(10)
    })
})

// ── define() — value preservation across re-runs ─────────────────────────────

describe('ParamManager.define() — preserves the current value', () =>
{
    it('keeps an existing _value when re-defining a param', () =>
    {
        // Simulate a re-run: WIDTH comes in from request.params with the user's
        // chosen value, then the script re-defines it.
        const incoming: ScriptParamData = {
            name: 'WIDTH', type: 'number',
            schema: { type: 'number', minimum: 0, maximum: 200, multipleOf: 1, default: 100 },
            _value: 150, _definedProgrammatically: true,
        } as ScriptParamData

        const pm = new ParamManager([incoming])
        pm.define('width', 'number', { min: 0, max: 200, default: 100 })

        expect(pm.getParamsMap()['WIDTH']._value).toBe(150)
    })

    it('takes a request value for a param with no stored definition (code-only params)', () =>
    {
        // A CLI run: the script declares WIDTH only in code, the request carries a value
        const pm = new ParamManager()
        pm._requestValues = { width: 160 }
        pm.define('WIDTH', 'number', { min: 0, max: 200, default: 100 })

        expect(pm.getParamsMap()['WIDTH']._value).toBe(160)
    })

    it('falls back to the default when the request value does not validate', () =>
    {
        const pm = new ParamManager()
        pm._requestValues = { WIDTH: 500 }
        pm.define('WIDTH', 'number', { min: 0, max: 200, default: 100 })

        const p = pm.getParamsMap()['WIDTH']
        expect(p._value ?? p.default).toBe(100)
    })

    it('warns when a request value is not taken, and when a number without min and max has its default outside 0 to 100', () =>
    {
        const warnings: Array<string> = []
        const pm = new ParamManager().setParent({ console: { warn: (m: string) => warnings.push(m) } })
        pm._requestValues = { WIDTH: 4000, DEPTH: 2000, HEIGHT: 50 }
        pm.define('WIDTH', 'number', { default: 3000 })
        pm.define('DEPTH', 'number', { min: 100, max: 1000, default: 500 })
        pm.define('HEIGHT', 'number', { min: 0, max: 200, default: 100 })

        expect(warnings).toHaveLength(3)
        expect(warnings[0]).toMatch(/'WIDTH'.*default 3000 is outside its range \(no min or max given, so it ranges 0 to 100\)/)
        expect(warnings[1]).toMatch(/'WIDTH'.*4000 given to this run is not taken.*goes on with 3000/)
        expect(warnings[2]).toMatch(/'DEPTH'.*2000 given to this run is not taken.*\(it ranges 100 to 1000\)/)
        expect(pm.getParamsMap()['HEIGHT']._value).toBe(50)
    })

    it('prefers the stored value over the request value', () =>
    {
        const incoming = {
            name: 'WIDTH', type: 'number',
            schema: { type: 'number', minimum: 0, maximum: 200, default: 100 },
            _value: 150,
        } as ScriptParamData
        const pm = new ParamManager([incoming])
        pm._requestValues = { WIDTH: 120 }
        pm.define('WIDTH', 'number', { min: 0, max: 200, default: 100 })

        expect(pm.getParamsMap()['WIDTH']._value).toBe(150)
    })
})

// ── define() — order ─────────────────────────────────────────────────────────

describe('ParamManager.define() — order', () =>
{
    it('orders params without an explicit order as the script defines them', () =>
    {
        const pm = new ParamManager()
        pm.define('WIDTH', 'number', { order: 0, default: 10 })
        pm.define('ROOF_TYPE', 'options', { options: ['gable', 'shed'], default: 'gable' })
        pm.define('ROOF_ANGLE', 'number', { default: 35 })

        const map = pm.getParamsMap()
        expect(map['WIDTH'].order).toBe(0)          // explicit order is kept
        expect(map['ROOF_TYPE'].order).toBe(1)
        expect(map['ROOF_ANGLE'].order).toBe(2)
    })

    it('replaces an order saved with the script from an earlier run', () =>
    {
        // OVERHANG_SIZE was stored at order 0, but the script now defines it second
        const stale = (name: string, order: number): ScriptParamData => ({
            name, type: 'number', order,
            schema: { type: 'number', default: 0 },
            _definedProgrammatically: true,
        } as ScriptParamData)

        const pm = new ParamManager([stale('ROOF_TYPE', 0), stale('OVERHANG_SIZE', 0)])
        pm.define('ROOF_TYPE', 'number', { default: 0 })
        pm.define('OVERHANG_SIZE', 'number', { default: 0 })

        expect(pm.getParamsMap()['OVERHANG_SIZE'].order).toBe(1)
        expect(pm.getManagedParams().updated.map(p => [p.name, p.order])).toContainEqual(['OVERHANG_SIZE', 1])
    })
})

// ── preset() ─────────────────────────────────────────────────────────────────

describe('ParamManager.preset()', () =>
{
    it('records a preset shaped like Script.presets', () =>
    {
        const pm = new ParamManager()
        pm.define('width', 'number', { min: 0, max: 200, default: 100 })
        pm.preset('SMALL', { WIDTH: 80 }, { description: 'Compact version' })

        const presets = pm.getDefinedPresets()
        expect(presets.SMALL).toBeDefined()
        expect(presets.SMALL.WIDTH._value).toBe(80)
    })

    it('throws without a values object', () =>
    {
        const pm = new ParamManager()
        // @ts-expect-error intentionally bad args
        expect(() => pm.preset('X')).toThrow()
    })
})

// ── getManagedParams() — full-sync deletions ─────────────────────────────────

describe('ParamManager.getManagedParams() — full sync', () =>
{
    const progParam = (name: string): ScriptParamData => ({
        name, type: 'number',
        schema: { type: 'number', minimum: 0, maximum: 100, multipleOf: 1, default: 0 },
        _definedProgrammatically: true,
    } as ScriptParamData)

    it('reports a previously script-defined param as deleted when not re-defined', () =>
    {
        const pm = new ParamManager([progParam('AAA'), progParam('BBB')])
        // Re-define only AAA this run → BBB was dropped by the script
        pm.define('AAA', 'number', { min: 0, max: 100, default: 0 })

        const managed = pm.getManagedParams()
        const deletedNames = managed.deleted.map(p => p.name)
        expect(deletedNames).toContain('BBB')
        expect(deletedNames).not.toContain('AAA')
    })

    it('never deletes UI-authored (non-programmatic) params', () =>
    {
        const uiParam: ScriptParamData = {
            name: 'MANUAL', type: 'number',
            schema: { type: 'number', minimum: 0, maximum: 100, multipleOf: 1, default: 0 },
        } as ScriptParamData

        const pm = new ParamManager([uiParam])
        // script defines nothing this run
        const managed = pm.getManagedParams()
        expect(managed.deleted.map(p => p.name)).not.toContain('MANUAL')
    })

    it('reports a freshly defined param as new', () =>
    {
        const pm = new ParamManager()
        pm.define('FRESH', 'number', { min: 0, max: 10, default: 1 })
        const managed = pm.getManagedParams()
        expect(managed.new.map(p => p.name)).toContain('FRESH')
    })
})

// ── defineObject() + the `of:` alias ─────────────────────────────────────────

describe('ParamManager.defineObject()', () =>
{
    const OPENING = {
        wall:   ['left', 'right', 'front', 'back'],
        left:   { type: 'number', min: 0, max: 20000, step: 10, default: 1000, units: 'mm' },
        width:  { type: 'number', min: 100, max: 5000, step: 10, default: 1200 },
        name:   'text',
    }

    it('registers a type and inlines it into a list param via of:', () =>
    {
        const pm = new ParamManager()
        pm.defineObject('Opening', OPENING)
        pm.define('openings', 'list', { of: 'Opening', default: [{ wall: 'front', left: 500, width: 900, name: 'a' }] })

        const p = pm.getParamsMap()['OPENINGS']
        const schema = p.schema as any

        expect(schema.type).toBe('array')
        // Inlined, not referenced: the app has to validate with no ParamManager around.
        expect(schema.items.type).toBe('object')
        expect(schema.items.title).toBe('Opening')
        expect(schema.items.properties.left.maximum).toBe(20000)
        expect(schema.items.properties.wall.enum).toEqual(['left', 'right', 'front', 'back'])
        expect(p.validateValue(p.default)).toBe(true)
    })

    it('gives each param its own copy, so one cannot mutate the other', () =>
    {
        const pm = new ParamManager()
        pm.defineObject('Opening', OPENING)
        pm.define('alpha', 'list', { of: 'Opening' })
        pm.define('beta',  'list', { of: 'Opening' })

        const a = pm.getParamsMap()['ALPHA'].schema as any
        const b = pm.getParamsMap()['BETA'].schema as any

        a.items.properties.left.maximum = 1
        expect(b.items.properties.left.maximum).toBe(20000)
        expect((pm.getDefinedObjects()['Opening'] as any).properties.left.maximum).toBe(20000)
    })

    it('throws on an unknown type, naming what IS defined', () =>
    {
        const pm = new ParamManager()
        pm.defineObject('Opening', OPENING)
        expect(() => pm.define('holes', 'list', { of: 'Hole' })).toThrow(/Opening/)
    })

    it('accepts an inline properties map without registering a type', () =>
    {
        const pm = new ParamManager()
        pm.define('points', 'list', { of: { x: 'number', y: 'number' } })
        expect((pm.getParamsMap()['POINTS'].schema as any).items.properties.x.type).toBe('number')
    })

    it('still accepts a raw items schema (back-compat)', () =>
    {
        const pm = new ParamManager()
        pm.define('points', 'list', { items: { type: 'object', properties: { x: { type: 'number' } } } })
        expect((pm.getParamsMap()['POINTS'].schema as any).items.properties.x.type).toBe('number')
    })

    it('rejects a seeded default that does not fit, pointing at the entry', () =>
    {
        const pm = new ParamManager()
        pm.defineObject('Opening', OPENING)

        expect(() => pm.define('openings', 'list', {
            of: 'Opening',
            default: [
                { wall: 'front', left: 500,  width: 900 },
                { wall: 'ceiling', left: 500, width: 900 }, // not an allowed wall
            ],
        })).toThrow(/entry 1/)
    })

    it('builds an object param, defaulting to a fully populated value', () =>
    {
        const pm = new ParamManager()
        pm.defineObject('Opening', OPENING)
        pm.define('main', 'object', { of: 'Opening' })

        const p = pm.getParamsMap()['MAIN']
        expect(p.default).toEqual({ wall: 'left', left: 1000, width: 1200, name: '' })
        expect(p.validateValue(p.default)).toBe(true)
    })

    it('keeps a user-edited list across a re-definition', () =>
    {
        const edited = [{ wall: 'back', left: 20, width: 300, name: 'edited' }]

        const pm = new ParamManager([{
            name: 'OPENINGS', type: 'list',
            schema: {
                type: 'array',
                items: ParamManager.buildObjectSchema('Opening', OPENING),
                default: [],
            },
            _value: edited, _definedProgrammatically: true,
        } as unknown as ScriptParamData])

        pm.defineObject('Opening', OPENING)
        pm.define('openings', 'list', { of: 'Opening', default: [{ wall: 'front', left: 10, width: 200 }] })

        expect(pm.getParamsMap()['OPENINGS']._value).toEqual(edited)
    })
})

// ── diffManagedValues() — what the app takes from managedValues ──────────────

describe('ParamManager.diffManagedValues()', () =>
{
    const width = () => ScriptParam.fromData({
        name: 'WIDTH', type: 'number',
        schema: { type: 'number', minimum: 0, maximum: 200, multipleOf: 1, default: 100 },
    } as unknown as ScriptParamData)

    it('returns a changed value with its rerun flag', () =>
    {
        expect(ParamManager.diffManagedValues([width()], { WIDTH: { value: 150, rerun: true } }))
            .toEqual({ changes: [{ name: 'WIDTH', value: 150 }], rerun: true })
    })

    it('compares with the value in effect, the default when nothing was set', () =>
    {
        expect(ParamManager.diffManagedValues([width()], { WIDTH: { value: 100, rerun: false } }).changes).toHaveLength(0)

        const edited = width()
        edited._value = 150
        expect(ParamManager.diffManagedValues([edited], { WIDTH: { value: 150, rerun: false } }).changes).toHaveLength(0)
    })

    it('still re-runs for a value the app already has', () =>
    {
        // A param defined in the same run arrives with its set value in the definition, but
        // the model was built with the value before the set()
        const defined = width()
        defined._value = 150
        expect(ParamManager.diffManagedValues([defined], { WIDTH: { value: 150, rerun: true } }))
            .toEqual({ changes: [], rerun: true })
    })

    it('does not ask for a re-run when no change asked for one', () =>
    {
        expect(ParamManager.diffManagedValues([width()], { WIDTH: { value: 150, rerun: false } }))
            .toEqual({ changes: [{ name: 'WIDTH', value: 150 }], rerun: false })
    })

    it('skips unknown params and values that do not fit', () =>
    {
        const diff = ParamManager.diffManagedValues([width()], {
            HEIGHT: { value: 10, rerun: true },
            WIDTH:  { value: 999, rerun: true },
        })
        expect(diff).toEqual({ changes: [], rerun: false })
    })
})

// ── define() — number-ranges ─────────────────────────────────────────────────

describe('ParamManager.define() — number-ranges', () =>
{
    it('maps mode, minSpan and labels into the schema and sets the global', () =>
    {
        const pm = new ParamManager()
        pm.define('bays', 'number-ranges', { mode: 'split', minimum: 0, maximum: 100, minSpan: 10, labels: ['a', 'b', 'c'], default: [25, 50, 25] })

        const s = pm.getParamsMap()['BAYS'].schema as any
        expect(s.mode).toBe('split')
        expect(s.minSpan).toBe(10)
        expect(s.labels).toEqual(['a', 'b', 'c'])
        expect(pm.getParamsMap()['BAYS'].default).toEqual([25, 50, 25])
    })

    it('rescales the current value when the track changes, instead of resetting it', () =>
    {
        // The user split a 4000 wall 1000/2000/1000; the wall grows to 6000
        const incoming = {
            name: 'BAYS', type: 'number-ranges',
            schema: { type: 'array', mode: 'split', minimum: 0, maximum: 4000, multipleOf: 10 },
            _value: [1000, 2000, 1000], _definedProgrammatically: true,
        } as unknown as ScriptParamData

        const pm = new ParamManager([incoming])
        pm.define('bays', 'number-ranges', { mode: 'split', minimum: 0, maximum: 6000, multipleOf: 10 })

        expect(pm.getParamsMap()['BAYS']._value).toEqual([1500, 3000, 1500])
    })
})
