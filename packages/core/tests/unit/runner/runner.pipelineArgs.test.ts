/**
 *  Arguments of a pipeline: values it needs and the model does not, declared with .arg() and
 *  given by whoever asks for the pipeline (see execution/PipelineArgs.ts).
 */

import { describe, it, expect, beforeAll } from 'vitest'

import type { RunnerScriptExecutionResult } from '../../../src/runner/types'
import { Runner } from '../../../src/runner/Runner'
import { Script } from '../../../src/Script'

let runner: Runner

beforeAll(async () =>
{
    runner = await new Runner().load()
}, 60_000)

const run = (code: string, request: Record<string, any> = {}): Promise<RunnerScriptExecutionResult> =>
    runner.execute({ script: { code }, outputs: ['default/model/glb', 'struct/model/glb'], kernel: 'mesh', ...request } as any)

const errorOf = (result: RunnerScriptExecutionResult): string => result.errors?.map((e: any) => e.message ?? String(e)).join('\n') ?? ''

/** What the pipeline read: an object of the script, since its variables stay with the pipeline */
const seen = () => runner.getScope('default').seen

const STRUCT = `
    b = box(100, 50, 30);
    seen = {};
    struct = $pipeline('struct', function()
    {
        seen.height = $HOUSE_HEIGHT; seen.terrain = $TERRAIN; seen.roof = $HEAVY_ROOF;
        seen.assumed = struct.args().filter(a => !a.given).map(a => a.name);
        return { b: b.copy() };
    })
    .arg('HOUSE_HEIGHT', 'number', { default: 10000, units: 'mm', label: 'Ground to ridge' })
    .arg('terrain', 'options', { options: ['unbuilt', 'built'], default: 'unbuilt' })
    .arg('HEAVY_ROOF', 'boolean', { default: false });
`

describe('Pipeline arguments', () =>
{
    it('have their defaults, and say that nobody gave them', async () =>
    {
        const result = await run(STRUCT)
        expect(result.status).toBe('success')
        expect(result.warnings ?? []).toEqual([])
        // a number has no range of its own: 10000 fits without a max
        expect(seen()).toEqual({ height: 10000, terrain: 'unbuilt', roof: false, assumed: ['HOUSE_HEIGHT', 'TERRAIN', 'HEAVY_ROOF'] })
    })

    it('take the values of the request, names in any case', async () =>
    {
        await run(STRUCT, { pipelineArgs: { struct: { house_height: 4500, TERRAIN: 'built' } } })
        expect(seen()).toEqual({ height: 4500, terrain: 'built', roof: false, assumed: ['HEAVY_ROOF'] })
    })

    it('are there in the pipeline only, and declared in the meta', async () =>
    {
        const result = await run(STRUCT)
        expect(runner.getScope('default').$HOUSE_HEIGHT).toBeUndefined()
        expect(result.meta?.pipelineArgs?.struct.map(a => a.name)).toEqual(['HOUSE_HEIGHT', 'TERRAIN', 'HEAVY_ROOF'])
        expect(result.meta?.pipelineArgs?.struct[0]).toMatchObject({ type: 'number', units: 'mm', label: 'Ground to ridge', default: 10000 })
        expect((await run(`b = box(10); $pipeline('struct', function(){ return b.copy() })`)).meta?.pipelineArgs).toBeUndefined()
    })

    it('stop the pipeline before it starts when a value is missing, unknown or does not fit', async () =>
    {
        const code = `b = box(10); seen = { runs: 0 };
            $pipeline('struct', function(){ seen.runs++; return b.copy() })
                .arg('SPACING', 'number', { units: 'mm', label: 'Between frames', min: 100 })
                .arg('TERRAIN', 'options', { options: ['unbuilt', 'built'], default: 'unbuilt' });`
        const cases: Array<[Record<string, any>, RegExp]> = [
            [{}, /SPACING \(Between frames\) is not given, and it has no default/],
            [{ SPACING: 4000, SPACNG: 1 }, /no argument SPACNG.*Its arguments: SPACING mm \(required\), TERRAIN = unbuilt/],
            [{ SPACING: '4000' }, /SPACING: /],
            [{ SPACING: 50 }, /SPACING: /],
            [{ SPACING: NaN }, /SPACING: NaN is not a number/],
            [{ SPACING: [4000, 4000] }, /SPACING: \[4000,4000\] is not a number, a text or true\/false/],
            [{ SPACING: 4000, TERRAIN: 'sea' }, /TERRAIN: .*"unbuilt", "built"/],
        ]
        await cases.reduce(async (prev, [struct, message]) =>
        {
            await prev
            const result = await run(code, { pipelineArgs: { struct } })
            expect(result.status).toBe('success') // the model is fine
            expect(result.warnings?.join('\n')).toMatch(message)
            expect(seen().runs).toBe(0)
        }, Promise.resolve())

        expect((await run(code, { pipelineArgs: { struct: { SPACING: 4000 } } })).warnings ?? []).toEqual([])
        expect(seen().runs).toBe(1)
    })

    it('that are missing are reported when only a document runs the pipeline', async () =>
    {
        const code = `b = box(10); report = docs.create('report').pipeline('struct');
            $pipeline('struct', function(){ report.page('one').text($SPACING) }).arg('SPACING', 'number');`
        const result = await run(code, { outputs: ['default/docs/*/svg'] })
        expect(result.warnings?.filter(w => /SPACING is not given/.test(w))).toHaveLength(1)
        // asked for by its own path and by the document: one warning
        const both = await run(code, { outputs: ['default/docs/*/svg', 'struct/model/glb'] })
        expect(both.warnings?.filter(w => /SPACING is not given/.test(w))).toHaveLength(1)
        expect((await run(code, { outputs: ['default/docs/*/svg'], pipelineArgs: { struct: { SPACING: 1 } } })).warnings ?? []).toEqual([])
    })

    it('warn when they are for a pipeline the script does not have', async () =>
    {
        const result = await run(STRUCT, { pipelineArgs: { strukt: { HOUSE_HEIGHT: 1 } } })
        expect(result.warnings?.join('\n')).toMatch(/pipeline 'strukt', but there is no such pipeline.*struct/)
    })

    it('refuse a declaration that is not a good one', async () =>
    {
        const declare = (arg: string, before = '') => run(`${before} b = box(10); $pipeline('struct', function(){ return b.copy() }).arg(${arg});`)
        const cases: Array<[string, RegExp, string?]> = [
            [`'HOUSE', 'object'`, /one of 'number', 'boolean', 'text', 'options', got "object"/],
            [`'SPACINGS', 'list'`, /separate arguments/],
            [`'HOUSE HEIGHT', 'number'`, /letters, digits and _/],
            [`'TERRAIN', 'options'`, /needs values/],
            [`'HEIGHT', 'number', { default: 5, min: 10 }`, /its default does not fit/],
            [`'HEIGHT', 'number').arg('height', 'text'`, /already has an argument HEIGHT/],
            [`'SPAN', 'number'`, /has a param SPAN/, `$PARAMS.define('SPAN', 'number', { default: 5 });`],
        ]
        await cases.reduce(async (prev, [arg, message, before]) =>
        {
            await prev
            const result = await declare(arg, before)
            expect(result.status, arg).toBe('error')
            expect(errorOf(result), arg).toMatch(message)
        }, Promise.resolve())
    })

    it('notice a param of the same name that comes after the pipeline', async () =>
    {
        const result = await run(`b = box(10); $pipeline('struct', function(){ return b.copy() }).arg('SPAN', 'number', { default: 1 });
            $PARAMS.define('SPAN', 'number', { default: 5 });`)
        expect(result.warnings?.join('\n')).toMatch(/has a param SPAN/)
    })
})

describe('Pipeline arguments of a component', () =>
{
    const FRAME = `
        $PARAMS.define('SPAN', 'number', { default: 5000, min: 1000, max: 9000 });
        frame = box($SPAN, 100, 3000);
        $pipeline('struct', function()
        {
            calc.table('loads', [[$SPAN, $SPACING, $TERRAIN]], ['span', 'spacing', 'terrain']);
            docs.create('advice').page('one').text('Frame at ' + $SPACING);
            return { frame: frame.copy() };
        })
        .arg('SPACING', 'number', { units: 'mm', label: 'Between frames' })
        .arg('TERRAIN', 'options', { options: ['unbuilt', 'built'], default: 'unbuilt' });`

    const parent = async (code: string): Promise<RunnerScriptExecutionResult> =>
    {
        runner.linkComponentScripts([Script.fromData({ name: 'frame', code: FRAME })!])
        return runner.execute({ script: { code }, outputs: ['default/model/glb'], kernel: 'mesh' } as any)
    }

    it('are given with .pipeline(name, values), each set its own result', async () =>
    {
        const result = await parent(`
            HOUSE = { TERRAIN: 'built' };
            at = (SPACING) => $component('./frame', { SPAN: 4800 }).pipeline('struct', { ...HOUSE, SPACING }).get('struct/tables').table('loads').toData()[0];
            rows = [at(4000), at(2000), at(4000)];
            advice = $component('./frame').pipeline('struct', { SPACING: 3000 }).docs('advice');
            name = advice._name;
        `)
        expect(errorOf(result)).toBe('')
        const scope = runner.getScope('default')
        expect(scope.rows).toEqual([4000, 2000, 4000].map(spacing => ({ span: 4800, spacing, terrain: 'built' })))
        expect(scope.name).toBe('advice')
    })

    it('do not reach the pipelines of the script that uses it, or the other way round', async () =>
    {
        runner.linkComponentScripts([Script.fromData({ name: 'frame', code: FRAME })!])
        const result = await runner.execute({
            script: { code: `b = box(10); $pipeline('struct', function(){ return b.copy() }).arg('SPACING', 'number');
                try { $component('./frame').pipeline('struct').get('struct/tables'); } catch(e) { caught = e.message; }` },
            outputs: ['struct/model/glb'], kernel: 'mesh', pipelineArgs: { struct: { SPACING: 1 } },
        } as any)
        expect(result.warnings ?? []).toEqual([])
        expect(runner.getScope('default').caught).toMatch(/SPACING \(Between frames\) is not given/)
    })

    it('that are wrong stop the script, with the reason', async () =>
    {
        const cases: Array<[string, RegExp]> = [
            [`'struct'`, /SPACING \(Between frames\) is not given/],
            [`'struct', { SPACING: 4000, HOUSE: 1 }`, /no argument HOUSE/],
            [`'struct', { SPACING: 4000, TERRAIN: undefined }`, /TERRAIN should be a number, a text or true\/false/],
            [`'struct', { SPACING: [1, 2] }`, /SPACING should be/],
            [`'struct', 4000`, /by name/],
            [`'default', { SPACING: 1 }`, /Set its parameters with params\(\)/],
        ]
        await cases.reduce(async (prev, [args, message]) =>
        {
            await prev
            const result = await parent(`$component('./frame').pipeline(${args}).docs();`)
            expect(result.status, args).toBe('error')
            expect(errorOf(result), args).toMatch(message)
        }, Promise.resolve())
    })

    it('that are missing are reported in the script that uses the component, when its document needs them', async () =>
    {
        runner.linkComponentScripts([Script.fromData({ name: 'reported', code: `box(10); report = docs.create('report').pipeline('struct');
            $pipeline('struct', function(){ report.page('one').text($SPACING) }).arg('SPACING', 'number');` })!])
        const warnings = async (pipeline: string) =>
        {
            const result = await runner.execute({ script: { code: `box(5); $component('./reported')${pipeline}.docs();` }, outputs: ['default/model/glb'], kernel: 'mesh', messages: ['warn'] } as any)
            expect(result.status).toBe('success')
            return (result.messages ?? []).map((m: any) => String(m.message)).filter(m => /SPACING is not given/.test(m))
        }
        expect(await warnings('')).toHaveLength(1)
        expect(await warnings('')).toHaveLength(1) // memoised
        expect(await warnings(`.pipeline('struct', { SPACING: 1 })`)).toHaveLength(0)
    })

    it('are listed by info()', async () =>
    {
        const result = await parent(`$component('./frame').info();`)
        const text = (result.messages ?? []).map((m: any) => String(m.message)).join('\n')
        expect(text).toContain(`arguments of pipeline 'struct':`)
        expect(text).toContain('SPACING mm (required)  "Between frames"')
        expect(text).toContain('TERRAIN = unbuilt')
    })
})
