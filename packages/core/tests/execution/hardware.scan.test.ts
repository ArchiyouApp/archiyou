/**
 *  The hardware components (tests/hardware) over their parameter space, on the mesh kernel
 *  (`KERNEL=brep`: on the brep kernel):
 *  - every preset: at most 10, both markets, its values are taken, model, sheet and hole build
 *  - per market and level of detail: every option and every combination of the extremes, model and
 *    (for the combinations) the document 'spec'
 *  No run may warn, and the model is as large at every level of detail.
 *  And at every level of detail both kernels make the same model.
 *
 *  In the suite only the presets run. `SCAN=1` or `CADSCRIPT=wood_screw` (one script) runs it all.
 *
 *  `MEASURE=1` writes how long model and sheet took and how large the model is to
 *  hardware.scan.txt. Measure the scripts one at a time with CADSCRIPT, a process slows down
 *  after many runs. The lines of the other scripts stay.
 */
import fs from 'node:fs'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

import { Runner } from '../../src/runner/Runner'
import { scriptsIn } from './workspace'

const MARKETS = ['EU', 'US']
const DETAILS = ['low', 'medium', 'high']
const SCRIPTS = scriptsIn(['./tests/hardware'], process.env.CADSCRIPT)
/** Without it only the presets run: the whole scan takes minutes */
const FULL = !!(process.env.CADSCRIPT || process.env.MEASURE || process.env.SCAN)
/** The brep kernel takes seconds for a thread */
const KERNEL = (process.env.KERNEL ?? 'mesh') as 'mesh' | 'brep'
const SLOWER = KERNEL === 'brep' ? 10 : 1
const RESULTS = './tests/execution/hardware.scan.txt'

type Values = Record<string, any>
interface ParamDef { name: string; schema: any; default: any; _value?: any }
interface Run { ms: number; kb: number; size: Array<number>; params: Array<ParamDef>; presets: Record<string, any>; meta: any; output: any }

/** What the runs took, by script and level of detail */
const measured: Record<string, { runs: number; model: Array<number>; sheet: Array<number>; kb: Array<number> }> = {}

const valueOf = (p: ParamDef) => p._value ?? p.default
/** Every value of an option or a switch, the ends of a number */
const valuesOf = ({ schema }: ParamDef): Array<any> =>
    Array.isArray(schema.enum) ? schema.enum
        : schema.type === 'boolean' ? [false, true]
        : [schema.minimum, schema.maximum]
const endsOf = (p: ParamDef) => [valuesOf(p)[0], valuesOf(p).at(-1)]

describe.each(SCRIPTS)('$name', ({ name, code }) =>
{
    let runner: Runner

    const run = async (params: Values, output: string, kernel = KERNEL): Promise<Run> =>
    {
        const start = performance.now()
        const result: any = await runner.execute({ kernel, script: { name, code, params: {} }, params, outputs: [output] } as any)
        const ms = performance.now() - start
        const at = `${JSON.stringify(params)} ${output}`
        expect(result.errors ?? [], `${at}: ${result.errors?.[0]?.message}`).toEqual([])
        expect((result.warnings ?? []).filter((w: string) => !/Empty ScriptOutputPath/.test(w)), at).toEqual([])

        const defs: Array<ParamDef> = result.state.managedParams.new
        // a value was taken, unless this size does not come with it (a length only larger ones have)
        defs.filter(p => p.name in params && (!p.schema.enum || p.schema.enum.includes(params[p.name])))
            .forEach(p => expect(valueOf(p), `${at}: ${p.name}`).toEqual(params[p.name]))

        const out = result.outputs[0].output
        const [x0, y0, z0, x1, y1, z1] = result.meta.bbox ?? [0, 0, 0, 0, 0, 0]
        return { ms, output: out, kb: (out?.byteLength ?? 0) / 1024, size: [x1 - x0, y1 - y0, z1 - z0], params: defs, presets: result.state.managedPresets, meta: result.meta }
    }

    const measure = (detail: string, model: Run, sheet?: Run) =>
    {
        const row = measured[`${name} ${detail}`] ??= { runs: 0, model: [], sheet: [], kb: [] }
        row.runs++
        row.model.push(model.ms)
        row.kb.push(model.kb)
        if (sheet) { row.sheet.push(sheet.ms) }
    }

    /** All runs one after the other: they share the kernel */
    const each = <T>(items: Array<T>, fn: (item: T) => Promise<void>) =>
        items.reduce((done, item) => done.then(() => fn(item)), Promise.resolve())

    beforeAll(async () =>
    {
        runner = await new Runner().load()
        await run({}, 'default/model/glb') // the first run is slower: not measured
        await run({}, 'default/docs/spec/svg')
    }, 60_000)

    // let go of the runner with the results it keeps, or every next script runs slower
    afterAll(() => { runner = null as any })

    it('presets', async () =>
    {
        const { presets, params, meta } = await run({}, 'default/model/glb')
        const names = Object.keys(presets)
        expect(params.map(p => p.name)).toEqual(expect.arrayContaining(['LOCALE', 'DETAIL']))
        expect(names.length).toBeGreaterThan(1)
        expect(names.length).toBeLessThanOrEqual(10)
        const values = names.map(n => Object.fromEntries(Object.entries(presets[n]).map(([k, p]: [string, any]) => [k, p._value])))
        expect([...new Set(values.map(v => v.LOCALE))].sort()).toEqual(MARKETS)

        await each(values, async (preset) =>
        {
            const model = await run(preset, 'default/model/glb')
            // here every value has to be one the script offers
            Object.entries(preset).forEach(([k, v]) => expect(valueOf(model.params.find(p => p.name === k)!), JSON.stringify(preset)).toEqual(v))
            const sheet = await run(preset, 'default/docs/spec/svg')
            expect(JSON.stringify(sheet.output)).toContain('<svg')
            if (meta.pipelines.includes('hole'))
            {
                expect((await run(preset, 'hole/model/glb')).kb).toBeGreaterThan(0.5)
            }
        })
    }, 120_000 * SLOWER)

    it('the same on the mesh and the brep kernel', async () =>
    {
        // name, size and volume of what is in view
        const parts = async (kernel: 'mesh' | 'brep', DETAIL: string): Promise<Array<[string, Array<number>, number]>> =>
        {
            const measured = `${code}
                print(JSON.stringify(all().onlyVisible().toArray().map(s =>
                    [s.name(), [s.bbox().width(), s.bbox().depth(), s.bbox().height()], s.type === 'Solid' ? s.volume() : 0])));`
            const result: any = await runner.execute({ kernel, script: { name, code: measured, params: {} }, params: { DETAIL }, messages: ['user'], outputs: ['default/model/glb'] } as any)
            expect(result.errors ?? [], `${kernel} ${DETAIL}`).toEqual([])
            const said = result.messages.at(-1)
            return JSON.parse(said.message ?? said)
        }

        await each(DETAILS, async (DETAIL) =>
        {
            const [mesh, brep] = [await parts('mesh', DETAIL), await parts('brep', DETAIL)]
            expect(brep.map(p => p[0]), DETAIL).toEqual(mesh.map(p => p[0]))
            mesh.forEach(([part, size, volume], i) =>
            {
                size.forEach((v, axis) => expect(Math.abs(brep[i]![1][axis]! - v), `${DETAIL} ${part}`).toBeLessThan(0.05))
                // the brep circles are true ones, those of the mesh have 16 sides or more
                expect(Math.abs(brep[i]![2] - volume), `${DETAIL} ${part}: ${brep[i]![2]} against ${volume}`).toBeLessThanOrEqual(0.03 * volume)
            })
        })
    }, 120_000)

    describe.skipIf(!FULL).each(MARKETS)('%s', (LOCALE) =>
    {
        const sizes: Record<string, Array<number>> = {}

        it.each(DETAILS)('%s', async (DETAIL) =>
        {
            const { params } = await run({ LOCALE, DETAIL }, 'default/model/glb')
            const free = params.filter(p => !['LOCALE', 'DETAIL'].includes(p.name))
            const single = free.flatMap(p => valuesOf(p).map(v => ({ [p.name]: v })))
            const corners = free.reduce((all, p) => all.flatMap(c => endsOf(p).map(v => ({ ...c, [p.name]: v }))), [{}] as Array<Values>)

            await each([{}, ...single, ...corners], async (values) =>
            {
                const given = { LOCALE, DETAIL, ...values }
                const model = await run(given, 'default/model/glb')
                expect(model.kb, JSON.stringify(given)).toBeGreaterThan(0.5)
                const sheet = corners.includes(values) || Object.keys(values).length === 0
                    ? await run(given, 'default/docs/spec/svg')
                    : undefined
                measure(DETAIL, model, sheet)

                // as large as at the levels before
                const key = JSON.stringify(values)
                sizes[key] ??= model.size
                model.size.forEach((s, i) => expect(Math.abs(s - sizes[key]![i]!), `${JSON.stringify(given)}: ${model.size} against ${sizes[key]}`)
                    .toBeLessThan(0.2 + 0.03 * s))
            })
        }, 240_000 * SLOWER)
    })
})

afterAll(() =>
{
    if (!process.env.MEASURE || KERNEL !== 'mesh') { return }
    const median = (n: Array<number>) => [...n].sort((a, b) => a - b)[Math.floor(n.length / 2)] ?? 0
    const cell = (n: Array<number>, digits: number) => `${median(n).toFixed(digits)} (${Math.max(0, ...n).toFixed(digits)})`
    const lines = Object.entries(measured).map(([key, m]) =>
    {
        const [script, detail] = key.split(' ')
        return `${script!.padEnd(18)} ${detail!.padEnd(7)} ${String(m.runs).padStart(4)} ${cell(m.model, 0).padStart(14)} ${cell(m.sheet, 0).padStart(14)} ${cell(m.kb, 1).padStart(18)}`
    })
    // the other scripts keep their lines when one is measured
    const names = new Set(Object.keys(measured).map(k => k.split(' ')[0]))
    const kept = fs.existsSync(RESULTS)
        ? fs.readFileSync(RESULTS, 'utf8').split('\n').slice(2).filter(l => l.trim() && !names.has(l.split(' ')[0]!))
        : []
    const order = (l: string) => `${l.split(/\s+/)[0]}${DETAILS.indexOf(l.split(/\s+/)[1]!)}`
    const all = [...kept, ...lines].sort((a, b) => order(a) < order(b) ? -1 : 1)
    fs.writeFileSync(RESULTS, [
        'median (largest) over the parameter space, both markets, mesh kernel, on a desktop: compare levels, not machines',
        `${'script'.padEnd(18)} ${'detail'.padEnd(7)} runs ${'model ms'.padStart(14)} ${'sheet ms'.padStart(14)} ${'model glb kB'.padStart(18)}`,
        ...all, ''].join('\n'))
})
