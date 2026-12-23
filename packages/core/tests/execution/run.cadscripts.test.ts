import { describe, it, expect, beforeAll } from 'vitest'

import type { RunnerScriptExecutionRequest } from '../../src/runner/types'
import { Runner } from '../../src/runner/Runner'
import { linkWorkspace, testScripts } from './workspace'
import { makeDbContent } from './makedb'

import { save } from '@archiyou/meshup/src/utils';

//// SETTINGS ////

const TEST_OUTPUTS_PATH = './tests/outputs/cadscripts/' // keep generated models out of the package root
const MAX = undefined; // use for step by step testing - undefined for all
const ONLY = process.env.CADSCRIPT; // run a single script by filename (without .js)

////

const SCRIPTS = testScripts(ONLY).slice(0, MAX)
const KERNEL = 'mesh' // default kernel for all tests, can be set per test in request

/** What this suite does not have: script modules (cloudcalc) and the Google Sheets they read. A
 *  pipeline or document that fails only for that (ur_house_sketch's offer) is not tested here;
 *  the editor and the server give a run both. */
// content a cadscript run is not given here: a module, a Google Sheet, the products of the make
// database (makedb.ts has a small one, for the part lists)
const NOT_HERE = /no such module|does not have the Google Sheet|make database was not given/


describe('cadscripts - mesh mode', () =>
{
    let runner: Runner

    beforeAll(async () =>
    {
        runner = linkWorkspace(await new Runner().load())
    })


    // Scripts are modules that can be dynamically loaded
    SCRIPTS.forEach(({ name, code }) =>
    {
        const filename = `${name}.js`
        it(`runs "${filename}"`, async () =>
        {
            // Scripts are plain JS files: the code itself, with params declared
            // inline via $PARAMS.define() - no metadata wrapper
            const request: RunnerScriptExecutionRequest = {
                kernel: 'mesh',
                script: { name: filename.replace('.js',''), code, params: {} },
                content: makeDbContent() as any,
                outputs: ['default/model/gltf'],
            }
            
            const result = await runner.execute(request)
            if (result.status !== 'success')
            {
                console.log(`!!!! ${filename}: ${JSON.stringify(result.errors?.[0])}`)
            }
            expect(result.status, `${filename}: ${result.errors?.[0]?.message ?? ''}`).toBe('success')
            expect(result.outputs[0].path.resolvedPath).toBe('default/model/gltf');

            save(TEST_OUTPUTS_PATH + 'test.' + filename.replace('.js','.gltf'), result.outputs[0].output as Uint8Array);

            // Its pipelines and documents: every pipeline has an output, no pipeline fails
            const pipelines = result.meta?.pipelines ?? [];
            if (pipelines.length === 0 && (result.meta?.docs ?? []).length === 0) { return }

            const extra = await runner.execute({
                ...request,
                outputs: [...pipelines.map(p => `${p}/model/glb`), 'default/docs/*/svg'],
            })
            if (extra.status !== 'success' && NOT_HERE.test(extra.errors?.[0]?.message ?? ''))
            {
                console.log(`---- ${filename}: pipelines and documents not run here: ${extra.errors?.[0]?.message}`)
                return
            }
            expect(extra.status, `${filename}: ${extra.errors?.[0]?.message ?? ''}`).toBe('success')
            const notHere = (extra.warnings ?? []).filter(w => / failed/.test(w) && NOT_HERE.test(w))
            expect((extra.warnings ?? []).filter(w => / failed/.test(w) && !NOT_HERE.test(w)), filename).toEqual([])
            pipelines.filter(p => !notHere.some(w => w.includes(`'${p}'`))).forEach(p =>
            {
                expect(extra.outputs.some(o => o.path.pipeline === p && o.path.category === 'model'), `${filename}: pipeline '${p}'`).toBe(true)
            })
        })
    })
})
