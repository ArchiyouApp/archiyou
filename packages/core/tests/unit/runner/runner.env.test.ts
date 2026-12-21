/**
 *  The environment of a run ($env): what scripts know about the site and the building, given
 *  once and read by every component under the script that gave it (see execution/Env.ts).
 */

import { describe, it, expect, beforeAll } from 'vitest'

import type { RunnerScriptExecutionResult } from '../../../src/runner/types'
import { Runner } from '../../../src/runner/Runner'
import { Script } from '../../../src/Script'
import { Env, convertEnvLength } from '../../../src/execution/Env'

let runner: Runner

beforeAll(async () =>
{
    runner = await new Runner().load()
}, 60_000)

const run = (code: string, request: Record<string, any> = {}): Promise<RunnerScriptExecutionResult> =>
    runner.execute({ script: { code }, outputs: ['default/model/glb', 'struct/model/glb'], kernel: 'mesh', ...request } as any)

const errorOf = (result: RunnerScriptExecutionResult): string => result.errors?.map((e: any) => e.message ?? String(e)).join('\n') ?? ''

const seen = () => runner.getScope('default').seen

describe('Env', () =>
{
    it('gives what was given, else what a known name assumes, else the fallback', () =>
    {
        const env = new Env({ 'building.height': 6500, 'site.windArea': 'II' })
        expect(env.get('building.height')).toBe(6500)
        expect(env.given('building.height')).toBe(true)
        expect(env.get('building.depth')).toBe(12000)
        expect(env.given('building.depth')).toBe(false)
        expect(env.get('site.windArea')).toBe('II')
        expect(env.get('site.country')).toBeUndefined()
        expect(env.get('site.terrain', 'unbuilt')).toBe('unbuilt')
    })

    it('lists the known names and the given ones, and says which were given', () =>
    {
        const all = new Env({ 'building.height': 6500, 'site.windArea': 'II' }).all()
        expect(all.find(e => e.name === 'building.height')).toMatchObject({ value: 6500, units: 'mm', given: true, label: 'Height of the building' })
        expect(all.find(e => e.name === 'building.depth')).toMatchObject({ value: 12000, given: false })
        expect(all.find(e => e.name === 'site.windArea')).toMatchObject({ value: 'II', type: 'text', given: true })
        expect(all.find(e => e.name === 'site.country')).toMatchObject({ given: false })
        expect(all.find(e => e.name === 'site.country')).not.toHaveProperty('value')
    })

    it('takes a value away with null', () =>
    {
        const env = new Env({ 'building.height': 6500 }).set('building.height', null)
        expect(env.given('building.height')).toBe(false)
        expect(env.get('building.height')).toBe(9000)
        expect(env.values()).toEqual({})
    })

    it('refuses a name without a dot, a value that is no plain value and a wrong one for a known name', () =>
    {
        expect(() => new Env({ height: 9000 })).toThrow(/"height" is not a name of the environment.*'building\.height'/)
        expect(() => new Env({ 'building.size': [8000, 12000] })).toThrow(/'building\.size': \[8000,12000\] is not a number, a text or true\/false/)
        expect(() => new Env({ 'building.height': '9 m' })).toThrow(/'building\.height' \(Height of the building\) is a number, got "9 m"/)
        expect(() => new Env({ 'site.lat': 120 })).toThrow(/'site\.lat' \(Latitude\) is -90 to 90, got 120/)
        expect(() => new Env({ 'building.height': -1 })).toThrow(/is 0 or more, got -1/)
    })

    it('brings a length to other units, and leaves what is no length', () =>
    {
        expect(convertEnvLength(9000, 'mm', 'm')).toBe(9)
        expect(convertEnvLength(9, 'm', 'mm')).toBe(9000)
        expect(convertEnvLength(52.1, '°', 'mm')).toBe(52.1)
        expect(convertEnvLength(9000, 'mm', undefined)).toBe(9000)
    })
})

describe('$env in a script', () =>
{
    it('has what the request gives, and what is assumed', async () =>
    {
        const result = await run(`box(10); seen = { height: $env.get('building.height'), given: $env.given('building.height'),
            depth: $env.get('building.depth'), country: $env.get('site.country') };`,
            { env: { 'building.height': 7000, 'site.country': 'NL' } })
        expect(errorOf(result)).toBe('')
        expect(seen()).toEqual({ height: 7000, given: true, depth: 12000, country: 'NL' })
    })

    it('is empty again in the next run', async () =>
    {
        await run(`box(10); $env.set('building.height', 4000);`)
        await run(`box(10); seen = { height: $env.get('building.height'), given: $env.given('building.height') };`)
        expect(seen()).toEqual({ height: 9000, given: false })
    })

    it('says what is wrong with a value', async () =>
    {
        const result = await run(`box(10); $env.set({ 'building.height': 'high' });`)
        expect(errorOf(result)).toMatch(/\$env\.set\(\): 'building\.height' \(Height of the building\) is a number, got "high"/)
    })
})

describe('An argument of a pipeline that names the environment', () =>
{
    const STRUCT = `
        b = box(100, 50, 30);
        seen = {};
        struct = $pipeline('struct', function()
        {
            seen.height = $HOUSE_HEIGHT; seen.depth = $HOUSE_DEPTH; seen.area = $WIND_AREA;
            seen.sources = Object.fromEntries(struct.args().map(a => [a.name, a.source + (a.given ? '' : ' (assumed)')]));
            return { b: b.copy() };
        })
        .arg('HOUSE_HEIGHT', 'number', { units: 'm', from: 'building.height' })
        .arg('HOUSE_DEPTH', 'number', { units: 'mm', default: 10000, from: 'building.depth' })
        .arg('WIND_AREA', 'options', { options: ['I', 'II', 'III'], default: 'II', from: 'site.windArea' });
    `

    it('assumes what the environment assumes, after its own default, in its own units', async () =>
    {
        const result = await run(STRUCT)
        expect(errorOf(result)).toBe('')
        expect(seen()).toEqual({ height: 9, depth: 10000, area: 'II',
            sources: { HOUSE_HEIGHT: 'default (assumed)', HOUSE_DEPTH: 'default (assumed)', WIND_AREA: 'default (assumed)' } })
    })

    it('takes what the environment was given, by the request or by the script', async () =>
    {
        await run(STRUCT, { env: { 'building.height': 6500, 'site.windArea': 'III' } })
        expect(seen()).toEqual({ height: 6.5, depth: 10000, area: 'III',
            sources: { HOUSE_HEIGHT: 'env', HOUSE_DEPTH: 'default (assumed)', WIND_AREA: 'env' } })

        await run(`$env.set({ 'building.depth': 14000 });` + STRUCT)
        expect(seen()).toMatchObject({ depth: 14000, sources: { HOUSE_DEPTH: 'env' } })
    })

    it('takes what the pipeline is given before the environment', async () =>
    {
        await run(STRUCT, { env: { 'building.height': 6500 }, pipelineArgs: { struct: { HOUSE_HEIGHT: 4.5 } } })
        expect(seen()).toMatchObject({ height: 4.5, sources: { HOUSE_HEIGHT: 'given' } })
    })

    it('refuses a value of the environment that does not fit, and says where it is from', async () =>
    {
        const result = await run(STRUCT, { env: { 'site.windArea': 'IV' }, outputs: ['struct/model/glb'] })
        expect(errorOf(result) + (result.warnings ?? []).join('\n')).toMatch(/WIND_AREA \(from 'site\.windArea' of the environment\)/)
    })

    it('has to be given when neither has a value, and says the environment has none', async () =>
    {
        const result = await run(`b = box(10); $pipeline('struct', function(){ return b.copy() }).arg('COUNTRY', 'text', { from: 'site.country' });`,
            { outputs: ['struct/model/glb'] })
        expect(errorOf(result) + (result.warnings ?? []).join('\n')).toMatch(/COUNTRY is not given, the environment has no 'site\.country', and it has no default/)
    })

    it('refuses a from that is no name of the environment', async () =>
    {
        const result = await run(`b = box(10); $pipeline('struct', function(){ return b.copy() }).arg('H', 'number', { from: 'height' });`)
        expect(errorOf(result)).toMatch(/'from' is a name of the environment, like 'building\.height', got "height"/)
    })

    it('shows in the meta and in a few words', async () =>
    {
        const result = await run(STRUCT)
        expect((result.meta as any).pipelineArgs.struct.map((a: any) => a.from)).toEqual(['building.height', 'building.depth', 'site.windArea'])
    })
})

describe('The environment of a component', () =>
{
    const FRAME = `
        frame = box(5000, 100, 3000);
        $pipeline('struct', function()
        {
            calc.table('env', [[$HOUSE_HEIGHT, $env.get('site.country') ?? '', $env.get('site.windArea') ?? '', $env.given('building.height')]],
                ['height', 'country', 'area', 'given']);
            return { frame: frame.copy() };
        })
        .arg('HOUSE_HEIGHT', 'number', { units: 'mm', from: 'building.height' });`

    // a house with a frame in it: the frame is a component of the house
    const HOUSE = `
        box(10);
        $env.set('building.height', 7500);
        r = $component('./frame').pipeline('struct').get('struct/tables').table('env').toData()[0];
        calc.table('seen', [[r.height, r.country, r.area, r.given]], ['height', 'country', 'area', 'given']);`

    const parent = async (code: string, request: Record<string, any> = {}): Promise<RunnerScriptExecutionResult> =>
    {
        runner.linkComponentScripts([Script.fromData({ name: 'frame', code: FRAME })!, Script.fromData({ name: 'house', code: HOUSE })!])
        return runner.execute({ script: { code }, outputs: ['default/model/glb'], kernel: 'mesh', ...request } as any)
    }
    const row = `.pipeline('struct').get('struct/tables').table('env').toData()[0]`

    it('is that of the script asking for it: the request and what the script set before', async () =>
    {
        const result = await parent(`
            box(10);
            before = $component('./frame')${row};
            $env.set({ 'building.height': 6000, 'site.windArea': 'I' });
            after = $component('./frame')${row};`, { env: { 'site.country': 'NL' } })
        expect(errorOf(result)).toBe('')
        const scope = runner.getScope('default')
        expect(scope.before).toEqual({ height: 9000, country: 'NL', area: '', given: false })
        expect(scope.after).toEqual({ height: 6000, country: 'NL', area: 'I', given: true })
    })

    it('takes other values with .env(), for that component only', async () =>
    {
        const result = await parent(`
            box(10);
            $env.set({ 'building.height': 6000, 'site.country': 'NL' });
            shed = $component('./frame').env({ 'building.height': 3000 })${row};
            unknown = $component('./frame').env({ 'building.height': null })${row};
            house = $component('./frame')${row};
            own = $env.get('building.height');`)
        expect(errorOf(result)).toBe('')
        const scope = runner.getScope('default')
        expect(scope.shed).toMatchObject({ height: 3000, country: 'NL', given: true })
        expect(scope.unknown).toMatchObject({ height: 9000, given: false })
        expect(scope.house).toMatchObject({ height: 6000, given: true })
        expect(scope.own).toBe(6000)
    })

    it('goes down to the components of a component, and what a component sets stays with it', async () =>
    {
        const result = await parent(`
            box(10);
            $env.set({ 'site.country': 'BE' });
            inHouse = $component('./house').get('default/tables').table('seen').toData()[0];
            own = $env.given('building.height');`)
        expect(errorOf(result)).toBe('')
        const scope = runner.getScope('default')
        // the frame inside the house saw the country of the script on top and the height the house set
        expect(scope.inHouse).toEqual({ height: 7500, country: 'BE', area: '', given: true })
        expect(scope.own).toBe(false)
    })

    it('refuses a wrong value in .env() before the component runs', async () =>
    {
        const result = await parent(`box(10); $component('./frame').env({ 'building.height': 'high' })${row};`)
        expect(errorOf(result)).toMatch(/\$component\("\.\/frame"\)::env\(\): 'building\.height' \(Height of the building\) is a number, got "high"/)
    })
})
