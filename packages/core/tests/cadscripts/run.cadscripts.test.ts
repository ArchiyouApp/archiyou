import fs from 'node:fs'

import { describe, it, expect, beforeAll } from 'vitest'

import type { RunnerScriptExecutionRequest } from '../../src/runner/types'
import { Runner } from '../../src/runner/Runner'
import { linkWorkspace } from './workspace'

import { save } from '@archiyou/meshup/src/utils';

//// SETTINGS ////

const TEST_OUTPUTS_PATH = './tests/outputs/cadscripts/' // keep generated models out of the package root
const MAX = undefined; // use for step by step testing - undefined for all
const ONLY = process.env.CADSCRIPT; // run a single script by filename (without .js)

////

const SCRIPTS = fs.readdirSync('./tests/cadscripts/scripts')
                    .filter(f => f.endsWith('.js'))
                    .filter(f => !ONLY || f === ONLY || f === `${ONLY}.js`)
                    .slice(0,MAX)
const KERNEL = 'mesh' // default kernel for all tests, can be set per test in request

/** Scripts whose document pipeline uses API that changed since (found 2026-10-09, when this
 *  suite started exporting documents): lineWidth(), moveToOrigin(), line() of a vertex
 *  collection, autoDim() without levels, an empty first(), named members of a flattened copy.
 *  Take a script off once it is updated. */
const DOCS_KNOWN_BROKEN = ['gardenchair', 'kakpinchedstool', 'sedia', 'simplestep', 'timberwall', 'tomy']

/** What this suite does not have: script modules (cloudcalc) and the Google Sheets they read. A
 *  pipeline or document that fails only for that (ur_house_sketch's offer) is not tested here;
 *  the editor and the server give a run both. */
// content a cadscript run is not given here: a module, a Google Sheet, the make database
const NOT_HERE = /no such module|does not have the Google Sheet|make database was not given/


describe('cadscripts - mesh mode', () =>
{
    let runner: Runner

    beforeAll(async () =>
    {
        runner = linkWorkspace(await new Runner().load())
    })


    // Scripts are modules that can be dynamically loaded
    SCRIPTS.forEach((filename) =>
    {
        it(`runs "${filename}"`, async () =>
        {
            // Scripts are plain JS files: the code itself, with params declared
            // inline via $PARAMS.define() - no metadata wrapper
            const code = fs.readFileSync('./tests/cadscripts/scripts/' + filename, 'utf8');

            const request: RunnerScriptExecutionRequest = {
                kernel: 'mesh',
                script: { name: filename.replace('.js',''), code, params: {} },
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
            if (DOCS_KNOWN_BROKEN.includes(filename.replace('.js', ''))) { return }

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
