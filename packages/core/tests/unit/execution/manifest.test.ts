/**
 *  The manifest of a script: what a run reports that is the same for every run, kept with the
 *  script and read instead of running it. See execution/manifest.ts.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest'

import { Runner } from '../../../src/runner/Runner'
import { Script } from '../../../src/Script'
import { currentManifest, makeManifest, readManifest, sameManifest, MAX_MANIFEST_LENGTH } from '../../../src/execution/manifest'

const CODE = `
$PARAMS.define('WIDTH', 'number', { default: 2400, min: 100, max: 6000 });
$PARAMS.preset('wide', { WIDTH: 5000 }, { label: 'Wide wall', component: 'wall_wide' });
$PARAMS.preset('short', { WIDTH: 1200 }, { label: 'Short wall' });
make.component('wall', { unit: 'm2' });
box($WIDTH, 100, 2700);
calc.table('sizes', [{ width: $WIDTH }], ['width']);
$pipeline('struct').arg('LOAD', 'number', { default: 3 }).do(() => { calc.table('beam', [{ depth: 170 }], ['depth']); return box(1, 1, 1); });
`

let runner: Runner
beforeAll(async () => { runner = await new Runner().load() }, 60_000)

const run = async (code: string, params?: Record<string, unknown>) =>
{
    const result: any = await runner.execute({ script: { code }, outputs: ['default/model/glb'], kernel: 'mesh', ...(params ? { params } : {}) } as any)
    expect(result.errors ?? []).toEqual([])
    return result
}

describe('manifest', () =>
{
    it('is made from what a run reports, and goes with the script', async () =>
    {
        const result = await run(CODE)
        const manifest = makeManifest(result.meta, CODE, 'editor')!
        expect(manifest).toMatchObject({
            format: 1, made: { by: 'editor' }, params: ['WIDTH'], pipelines: ['struct'], tables: ['sizes'], docs: [],
            component: { id: 'wall', unit: 'm2' },
            presets: { wide: { values: { WIDTH: 5000 }, options: { label: 'Wide wall', component: 'wall_wide' } }, short: { values: { WIDTH: 1200 }, options: { label: 'Short wall' } } },
        })
        expect(manifest.pipelineArgs!.struct).toMatchObject([{ name: 'LOAD', default: 3 }])
        expect(Object.keys(manifest.presets)).toEqual(['wide', 'short'])

        const script = Script.fromData({ name: 'wall', code: CODE, meta: manifest })!
        expect(script.toData().meta).toEqual(manifest)
        expect(script.manifest()).toEqual(manifest)
        // of other code it says nothing
        script.code = `${CODE}\nbox(1, 1, 1)`
        expect(script.manifest()).toBeNull()
        expect(script.meta).toEqual(manifest)
    })

    it('of a script that is no component says so, and one made at other times is the same', async () =>
    {
        const { meta } = await run('box(1, 2, 3)')
        const a = makeManifest(meta, 'box(1, 2, 3)', 'editor')!
        expect(a.component).toBeNull()
        expect(sameManifest(a, { ...a, made: { ...a.made, at: '2020-01-01T00:00:00Z', by: 'server' } })).toBe(true)
        expect(sameManifest(a, { ...a, tables: ['x'] })).toBe(false)
        expect(sameManifest(a, null)).toBe(false)
    })

    it('that is wrong or too large is left out, and the script stays readable', async () =>
    {
        const { meta } = await run('box(1, 2, 3)')
        const good = makeManifest(meta, 'box(1, 2, 3)', 'editor')!
        expect(readManifest({ ...good, docs: ['x'.repeat(MAX_MANIFEST_LENGTH)] })).toBeNull()
        expect(Script.fromData({ name: 'a', code: 'box(1, 2, 3)', meta: { format: 2 } })!.meta).toBeNull()
        // what a newer version adds is no reason to refuse it
        expect(currentManifest({ code: 'box(1, 2, 3)', meta: { ...good, anchors: {} } })).toMatchObject({ anchors: {} })
        // a core that reports too little gives none
        expect(makeManifest({ ...meta, params: undefined }, 'box(1, 2, 3)', 'editor')).toBeNull()
    })

    it('answers presets(), preset() and info() of a component without running it for them', async () =>
    {
        const { meta, state } = await run(CODE)
        const params = Object.fromEntries(state.managedParams.new.map((p: any) => [p.name, p]))
        const manifest = makeManifest(meta, CODE, 'editor')!
        const runs = vi.spyOn(Runner.prototype, '_executeComponentScript')
        try
        {
            const r = await new Runner().load()
            r.linkComponentScripts([
                Script.fromData({ name: 'wall', code: CODE, params, meta: manifest }) as Script,
                Script.fromData({ name: 'bare', code: CODE, meta: manifest }) as Script,
                Script.fromData({ name: 'stale', code: `${CODE}\n`, meta: manifest }) as Script,
            ])
            const result: any = await r.execute({ script: { code: `
                NAMES = $component('wall').presets();
                $component('wall').info();
            ` }, outputs: [] } as any)
            expect(result.errors ?? []).toEqual([])
            expect((r.getScope('default') as any).NAMES).toEqual(['wide', 'short'])
            expect(runs).not.toHaveBeenCalled()
            const said = JSON.stringify(result.messages)
            expect(said).toContain('WIDTH (number)')
            expect(said).toContain('pipelines: struct')

            // the model of a preset is one run, at the preset's values
            const model: any = await r.execute({ script: { code: `W = $component('wall').preset('wide').model().bbox().width();` }, outputs: [] } as any)
            expect(model.errors ?? []).toEqual([])
            expect(Math.round((r.getScope('default') as any).W)).toBe(5000)
            expect(runs.mock.calls.map(([q]: any) => q.params)).toEqual([{ WIDTH: 5000 }])

            // params the script does not have stored, or a manifest of other code: a run has to tell
            runs.mockClear()
            await r.execute({ script: { code: `$component('bare').info()` }, outputs: [] } as any)
            expect(runs).toHaveBeenCalledTimes(1)
            await r.execute({ script: { code: `$component('stale').presets()` }, outputs: [] } as any)
            expect(runs).toHaveBeenCalledTimes(2)
        }
        finally { runs.mockRestore() }
    })
})
