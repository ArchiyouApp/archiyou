/**
 *  Design tables: what a pipeline gives over a range of inputs, worked out once
 *  ($pipeline().tabulate(), makeDesignTables()) and read without running the component
 *  ($component().lookup()). See execution/DesignTable.ts.
 */

import { describe, it, expect, beforeAll } from 'vitest'

import type { RunnerScriptExecutionResult } from '../../../src/runner/types'
import { Runner } from '../../../src/runner/Runner'
import { Script } from '../../../src/Script'
import { DesignTable, designCodeMark, designGrid, type DesignTableData } from '../../../src/execution/DesignTable'
import { makeDesignTables } from '../../../src/execution/designTables'

let runner: Runner

beforeAll(async () =>
{
    runner = await new Runner().load()
}, 60_000)

const run = (code: string, request: Record<string, any> = {}): Promise<RunnerScriptExecutionResult> =>
    runner.execute({ script: { code }, outputs: ['default/model/glb'], kernel: 'mesh', ...request } as any)

const errorOf = (result: RunnerScriptExecutionResult): string => result.errors?.map((e: any) => e.message ?? String(e)).join('\n') ?? ''

const seen = () => runner.getScope('default').seen

/** A beam: deeper for a longer span and a higher house; `used` is how full the depth chosen is */
const table = (): DesignTableData => ({
    name: 'beam', pipeline: 'struct',
    axes: [{ name: 'SPAN', kind: 'param', values: [3000, 4000, 5000], units: 'mm' },
           { name: 'TERRAIN', kind: 'arg', values: ['built', 'unbuilt'], default: 'unbuilt' }],
    rows: [
        { at: [3000, 'built'], values: { depth: 170, used: 60 } }, { at: [3000, 'unbuilt'], values: { depth: 170, used: 80 } },
        { at: [4000, 'built'], values: { depth: 220, used: 70 } }, { at: [4000, 'unbuilt'], values: { depth: 220, used: 95 } },
        { at: [5000, 'built'], values: { depth: 270, used: 65 } }, { at: [5000, 'unbuilt'], values: null, error: 'no beam of the list holds' },
    ],
    worst: { column: 'used', order: 'max' },
})

describe('DesignTable', () =>
{
    it('gives the result at a point of the grid', () =>
    {
        const found = new DesignTable(table()).lookup({ SPAN: 4000, TERRAIN: 'built' })
        expect(found).toEqual({ values: { depth: 220, used: 70 }, from: 'exact', at: { SPAN: 4000, TERRAIN: 'built' }, considered: 1 })
    })

    it('between two points takes the worse of the two by its worst column, whole: nothing is mixed', () =>
    {
        const t = new DesignTable(table())
        expect(t.lookup({ SPAN: 3500, TERRAIN: 'built' })).toMatchObject({ values: { depth: 220, used: 70 }, from: 'neighbour', at: { SPAN: 4000 }, considered: 2 })
        expect(t.lookup({ SPAN: 4500, TERRAIN: 'built' })).toMatchObject({ values: { depth: 220, used: 70 }, at: { SPAN: 4000 } })
        // the smaller counts as the worse when the table says so
        const least = new DesignTable({ ...table(), worst: { column: 'used', order: 'min' } })
        expect(least.lookup({ SPAN: 3500, TERRAIN: 'built' })).toMatchObject({ values: { depth: 170, used: 60 } })
    })

    it('has no answer outside the grid, for a text that is not on it, or where a point gave nothing, and says why', () =>
    {
        const t = new DesignTable(table())
        expect(t.lookup({ SPAN: 6000, TERRAIN: 'built' })).toBeNull()
        expect(t.why({ SPAN: 6000, TERRAIN: 'built' })).toBe('SPAN 6000 is outside the table (3000 to 5000 mm)')
        expect(t.why({ SPAN: 4000, TERRAIN: 'sea' })).toBe('TERRAIN "sea" is not in the table (built, unbuilt)')
        expect(t.why({ SPAN: 4000 })).toBe('TERRAIN is not given')
        expect(t.lookup({ SPAN: 4500, TERRAIN: 'unbuilt' })).toBeNull()
        expect(t.why({ SPAN: 4500, TERRAIN: 'unbuilt' })).toBe('the table has no result at SPAN 5000, TERRAIN unbuilt: no beam of the list holds')
        expect(t.why({ SPAN: 4000, TERRAIN: 'built' })).toBeNull()
    })

    it('between two points it has no answer unless it says what worse is, in a number', () =>
    {
        const { worst, ...plain } = table()
        const t = new DesignTable(plain)
        expect(t.lookup({ SPAN: 4000, TERRAIN: 'built' })).toMatchObject({ from: 'exact' })
        expect(t.lookup({ SPAN: 3500, TERRAIN: 'built' })).toBeNull()
        expect(t.why({ SPAN: 3500, TERRAIN: 'built' })).toBe('SPAN 3500 is between two values of the table, and it does not say which of two results is the worse (worst)')
        const text = new DesignTable({ ...table(), worst: { column: 'beam' } })
        expect(text.lookup({ SPAN: 3500, TERRAIN: 'built' })).toBeNull()
        expect(text.why({ SPAN: 3500, TERRAIN: 'built' })).toMatch(/column 'beam' is no number at each of them/)
    })

    it('says what is other than it was made with, of the inputs that did not vary', () =>
    {
        const t = new DesignTable({ ...table(), fixed: {
            params: { WIDTH: 220 },
            args: { ROOF_WEIGHT: { value: 0.97, default: 0.97 } },
            env: { 'site.windArea': 'II', 'site.country': null },
        } })
        const now = (over: Record<string, any> = {}) => t.differs({ param: n => over[n], arg: n => over[n], env: n => (n in over ? over[n] : { 'site.windArea': 'II' }[n]) })
        expect(now()).toBeNull()
        expect(now({ WIDTH: 220, ROOF_WEIGHT: 0.97 })).toBeNull()
        expect(now({ WIDTH: 180 })).toBe('WIDTH is 180, and the table was made with 220')
        expect(now({ ROOF_WEIGHT: 1.5 })).toBe('ROOF_WEIGHT is 1.5, and the table was made with 0.97')
        expect(now({ 'site.windArea': 'III' })).toBe('site.windArea is III, and the table was made with II')
        expect(now({ 'site.country': 'NL' })).toBe('site.country is NL, and the table was made with none')
        // a table that kept nothing is taken at its word
        expect(new DesignTable(table()).differs({ param: () => 1, arg: () => 1, env: () => 1 })).toBeNull()
        // any name counted: what is given now has to be what was given then
        const all = new DesignTable({ ...table(), fixed: { params: {}, args: {}, env: {}, envAll: true, envGiven: { 'building.depth': 12000 } } })
        const given = (env: Record<string, any>) => all.differs({ param: () => undefined, arg: () => undefined, env: n => env[n], envGiven: () => env })
        expect(given({ 'building.depth': 12000 })).toBeNull()
        expect(given({ 'building.depth': 12000, 'site.country': 'NL' })).toBe('site.country is NL, and the table was made with none')
        expect(given({})).toBe('building.depth is not set, and the table was made with 12000')
    })

    it('refuses data that is no table, and gives its own back', () =>
    {
        expect(() => new DesignTable({ ...table(), axes: [] })).toThrow(/has no axes/)
        expect(() => new DesignTable({ ...table(), axes: [{ name: 'SPAN', kind: 'param', values: [4000, 3000] }] })).toThrow(/must go up/)
        expect(() => new DesignTable({ ...table(), rows: [{ at: [3000], values: {} }] })).toThrow(/not at one value per axis/)
        expect(new DesignTable(table()).toData()).toEqual(table())
        expect(designGrid([{ values: [1, 2] }, { values: ['a', 'b'] }])).toEqual([[1, 'a'], [1, 'b'], [2, 'a'], [2, 'b']])
    })
})

/** A frame whose pipeline needs a deeper beam for a longer span, a higher house and open terrain */
const FRAME = `
    $PARAMS.define('SPAN', 'number', { default: 4000, min: 1000, max: 10000 });
    $PARAMS.define('WIDTH', 'number', { default: 100, min: 50, max: 300 });
    box($SPAN, $WIDTH, 100);
    $pipeline('struct', function()
    {
        const need = ($SPAN/20 + $HOUSE_HEIGHT/100 + ($TERRAIN === 'unbuilt' ? 20 : 0)) * $ROOF_WEIGHT * 100/$WIDTH;
        const depth = [170, 220, 270, 320].find(d => d >= need);
        if (!depth) { throw new Error('no beam of the list holds'); }
        calc.table('beam', [{ depth, used: Math.round(need/depth*100), wind: $env.get('site.windArea') ?? 'II' }]);
    })
    .arg('HOUSE_HEIGHT', 'number', { units: 'mm', from: 'building.height' })
    .arg('TERRAIN', 'options', { options: ['built', 'unbuilt'], default: 'unbuilt' })
    .arg('ROOF_WEIGHT', 'number', { default: 1, from: 'roof.weight' })
    .tabulate('beam', { over: { SPAN: [5000, 3000, 4000], HOUSE_HEIGHT: [6000, 9000], TERRAIN: ['built', 'unbuilt'] }, worst: 'used' });`

describe('$pipeline().tabulate()', () =>
{
    it('says in the result what the script asks to be worked out, numbers going up', async () =>
    {
        const result = await run(FRAME)
        expect(errorOf(result)).toBe('')
        expect((result.meta as any).designs).toMatchObject({ struct: [{ table: 'beam', worst: { column: 'used', order: 'max' },
            over: { SPAN: [3000, 4000, 5000], HOUSE_HEIGHT: [6000, 9000], TERRAIN: ['built', 'unbuilt'] },
            params: { SPAN: { default: 4000 } } }] })
    })

    it('refuses what cannot be a range', async () =>
    {
        const bad = async (call: string) => errorOf(await run(`box(1); $pipeline('p', function(){})${call};`))
        expect(await bad(`.tabulate('', { over: { A: [1] } })`)).toMatch(/give the name of a table/)
        expect(await bad(`.tabulate('t', {})`)).toMatch(/say over which inputs/)
        expect(await bad(`.tabulate('t', { over: { A: [] } })`)).toMatch(/A should be a list/)
        expect(await bad(`.tabulate('t', { over: { A: [1, 1] } })`)).toMatch(/A has the same value twice/)
        expect(await bad(`.tabulate('t', { over: { A: Array.from({ length: 30 }, (_, i) => i), B: Array.from({ length: 30 }, (_, i) => i) } })`)).toMatch(/30 x 30 = 900 runs is more than the 400/)
        expect(await bad(`.tabulate('t', { over: { A: [1] } }).tabulate('t', { over: { A: [1] } })`)).toMatch(/already has that table/)
    })
})

describe('makeDesignTables() and $component().lookup()', () =>
{
    let tables: Array<DesignTableData>
    const frame = () => Script.fromData({ name: 'frame', code: FRAME })!

    beforeAll(async () =>
    {
        const script = frame()
        tables = await makeDesignTables(request => runner.execute({ script, kernel: 'mesh', ...request } as any) as any,
            { params: script.params, made: { script: 'frame' } })
    }, 120_000)

    it('runs the pipeline once per combination of the inputs and keeps the first row of its table', () =>
    {
        expect(tables).toHaveLength(1)
        const [t] = tables
        expect(t).toMatchObject({ name: 'beam', pipeline: 'struct', worst: { column: 'used', order: 'max' }, made: { script: 'frame' } })
        expect(t.axes).toEqual([
            { name: 'SPAN', kind: 'param', values: [3000, 4000, 5000], label: 'SPAN', default: 4000 },
            { name: 'HOUSE_HEIGHT', kind: 'arg', values: [6000, 9000], units: 'mm', from: 'building.height' },
            { name: 'TERRAIN', kind: 'arg', values: ['built', 'unbuilt'], default: 'unbuilt' },
        ])
        expect(t.rows).toHaveLength(12)
        // what did not vary: the table is of these values only
        expect(t.fixed).toEqual({ params: { WIDTH: 100 }, args: { ROOF_WEIGHT: { value: 1, default: 1, from: 'roof.weight' } }, env: { 'site.windArea': null } })
        // 3000/20 + 6000/100 = 210, on built terrain: 220 deep, 95% used
        expect(t.rows[0]).toEqual({ at: [3000, 6000, 'built'], values: { depth: 220, used: 95, wind: 'II' } })
        // 5000/20 + 9000/100 + 20 = 360: no beam of the list, said and not left out
        expect(t.rows[11]).toMatchObject({ at: [5000, 9000, 'unbuilt'], values: null })
        expect(t.rows[11].error).toMatch(/no beam of the list holds/)
    })

    it('reads the table for a component instead of running it, from its params, arguments and the environment', async () =>
    {
        // the table says 999 where a run would say 220: what comes back shows which of the two answered
        const marked = tables.map(t => ({ ...t, rows: t.rows.map(r => (r.values ? { ...r, values: { ...r.values, depth: r.values.depth === 220 ? 999 : r.values.depth } } : r)) }))
        runner.linkComponentScripts([frame()])
        runner.setDesignTables('frame', marked)
        const result = await run(`box(1);
            const beam = (params, args, env = {}) => $component('./frame', params).env(env).pipeline('struct', args).lookup('beam');
            seen = {
                exact: beam({ SPAN: 3000 }, { HOUSE_HEIGHT: 6000, TERRAIN: 'built' }),
                defaults: beam({}, { TERRAIN: 'built' }, { 'building.height': 6000 }),        // SPAN 4000, the height from the environment
                between: beam({ SPAN: 3500 }, { HOUSE_HEIGHT: 6000, TERRAIN: 'built' }),
                assumed: beam({ SPAN: 3000 }, {}),                                             // a house of 9000 high, unbuilt
            };`)
        expect(errorOf(result)).toBe('')
        expect(seen().exact).toEqual({ values: { depth: 999, used: 95, wind: 'II' }, from: 'exact', at: { SPAN: 3000, HOUSE_HEIGHT: 6000, TERRAIN: 'built' } })
        // 4000/20 + 60 = 260: 270 deep
        expect(seen().defaults).toMatchObject({ values: { depth: 270, used: 96 }, from: 'exact', at: { SPAN: 4000, HOUSE_HEIGHT: 6000 } })
        // between 3000 (95%) and 4000 (96%): the worse of the two
        expect(seen().between).toMatchObject({ values: { depth: 270, used: 96 }, from: 'neighbour', at: { SPAN: 4000 } })
        // 3000/20 + 90 + 20 = 260
        expect(seen().assumed).toMatchObject({ values: { depth: 270, used: 96 }, from: 'exact', at: { HOUSE_HEIGHT: 9000, TERRAIN: 'unbuilt' } })
    })

    it('runs the component where the table has no answer, and says why; or gives nothing when told not to run', async () =>
    {
        runner.linkComponentScripts([frame()])
        runner.setDesignTables('frame', tables)
        const result = await run(`box(1);
            const frame = (span) => $component('./frame', { SPAN: span }).pipeline('struct', { HOUSE_HEIGHT: 6000, TERRAIN: 'built' });
            seen = { outside: frame(2000).lookup('beam'), none: frame(2000).lookup('beam', { run: false }), other: frame(3000).lookup('nothing', { run: false }) };`)
        expect(errorOf(result)).toBe('')
        // 2000/20 + 60 = 160: the run says 170 deep
        expect(seen().outside).toMatchObject({ values: { depth: 170, used: 94 }, from: 'run', why: 'SPAN 2000 is outside the table (3000 to 5000)' })
        expect(seen().none).toBeNull()
        expect(seen().other).toBeNull()

        // without tables every lookup is a run
        runner.setDesignTables('frame', null)
        const bare = await run(`box(1); seen = $component('./frame', { SPAN: 3000 }).pipeline('struct', { HOUSE_HEIGHT: 6000, TERRAIN: 'built' }).lookup('beam');`)
        expect(errorOf(bare)).toBe('')
        expect(seen()).toMatchObject({ values: { depth: 220 }, from: 'run', why: "no table 'beam' of pipeline 'struct' was worked out for this component" })
    })

    it('runs the component when something that is no axis is other than the table was made with', async () =>
    {
        runner.linkComponentScripts([frame()])
        runner.setDesignTables('frame', tables)
        const result = await run(`box(1);
            const frame = (params = {}, args = {}, env = {}) => $component('./frame', { SPAN: 3000, ...params }).env(env)
                .pipeline('struct', { HOUSE_HEIGHT: 6000, TERRAIN: 'built', ...args }).lookup('beam');
            seen = { same: frame({ WIDTH: 100 }, { ROOF_WEIGHT: 1 }), param: frame({ WIDTH: 200 }), arg: frame({}, { ROOF_WEIGHT: 0.5 }),
                     viaEnv: frame({}, {}, { 'roof.weight': 0.5 }), env: frame({}, {}, { 'site.windArea': 'III' }), other: frame({}, {}, { 'site.country': 'NL' }) };`)
        expect(errorOf(result)).toBe('')
        expect(seen().same).toMatchObject({ values: { depth: 220 }, from: 'exact' })
        // 210 * 100/200 = 105: the run finds the smaller beam the table could not know of
        expect(seen().param).toMatchObject({ values: { depth: 170, used: 62 }, from: 'run', why: 'WIDTH is 200, and the table was made with 100' })
        expect(seen().arg).toMatchObject({ values: { depth: 170 }, from: 'run', why: 'ROOF_WEIGHT is 0.5, and the table was made with 1' })
        // the argument takes it from the environment: the same other calculation
        expect(seen().viaEnv).toMatchObject({ values: { depth: 170 }, from: 'run', why: 'ROOF_WEIGHT is 0.5, and the table was made with 1' })
        expect(seen().env).toMatchObject({ values: { wind: 'III' }, from: 'run', why: 'site.windArea is III, and the table was made with none' })
        // a name the pipeline never read changes nothing
        expect(seen().other).toMatchObject({ values: { depth: 220 }, from: 'exact' })
    })

    it('a table made with a param given holds for that value, not for the default', async () =>
    {
        const script = frame()
        const wide = await makeDesignTables(request => runner.execute({ script, kernel: 'mesh', ...request, params: { WIDTH: 200, ...request.params } } as any) as any)
        expect(wide[0].fixed).toMatchObject({ params: { WIDTH: 200 }, paramDefaults: { WIDTH: 100 } })
        runner.linkComponentScripts([frame()])
        runner.setDesignTables('frame', wide)
        const result = await run(`box(1);
            const frame = (params) => $component('./frame', { SPAN: 3000, ...params }).pipeline('struct', { HOUSE_HEIGHT: 6000, TERRAIN: 'built' }).lookup('beam');
            seen = { asMade: frame({ WIDTH: 200 }), atDefault: frame({}) };`)
        expect(errorOf(result)).toBe('')
        expect(seen().asMade).toMatchObject({ values: { depth: 170, used: 62 }, from: 'exact' })
        expect(seen().atDefault).toMatchObject({ values: { depth: 220 }, from: 'run', why: 'WIDTH is 100, and the table was made with 200' })
    })

    it('runs the component when its code is not the code the table was made from', async () =>
    {
        runner.linkComponentScripts([frame()])
        const lookup = `box(1); seen = $component('./frame', { SPAN: 3000 }).pipeline('struct', { HOUSE_HEIGHT: 6000, TERRAIN: 'built' }).lookup('beam');`
        runner.setDesignTables('frame', tables.map(t => ({ ...t, made: { code: designCodeMark(FRAME) } })))
        expect(errorOf(await run(lookup))).toBe('')
        expect(seen()).toMatchObject({ from: 'exact' })
        runner.setDesignTables('frame', tables.map(t => ({ ...t, made: { code: designCodeMark(FRAME + ' ') } })))
        expect(errorOf(await run(lookup))).toBe('')
        expect(seen()).toMatchObject({ values: { depth: 220 }, from: 'run', why: 'the script changed since the table was made' })
    })

    it('refuses tables that are none', () =>
    {
        expect(() => runner.setDesignTables('frame', [{ name: 'beam' } as any])).toThrow(/'beam' has no axes/)
    })
})
