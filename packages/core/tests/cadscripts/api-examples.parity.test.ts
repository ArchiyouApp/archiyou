/**
 * api-examples.parity.test.ts — does every example in the API reference model the same thing
 * on both kernels?
 *
 * The API reference (packages/ui/src/editor/help/api.generated.json, made from the doc comments)
 * carries an `@example` for most methods. runner.help.test.ts checks that each runs on the
 * default kernel; this runs each on mesh and on brep and compares the scenes the way
 * kernel.parity.test.ts compares whole cadscripts (shared code in parity-run.ts): shapes paired
 * by scene path, then their kernel-neutral family and bbox, and volume for solids.
 *
 * The result is snapshotted in api-examples.parity.txt (refresh with `vitest -u`): a summary,
 * then one line for every example that does not come out the same on brep — it fails there,
 * a shape comes out different, or a shape exists on one kernel only. An example that is fine
 * on both kernels is only counted. A kernel fix shows up as lines leaving that file.
 */

import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, beforeAll } from 'vitest'

import { Runner } from '../../src/runner/Runner'
import { round } from '../../tests/unit/modeler/kernels/parity-measure'
import { run, matchUp, type Row } from './parity-run'

//// THE EXAMPLES ////

const API_FILE = path.resolve(import.meta.dirname, '../../../ui/src/editor/help/api.generated.json')
const ONLY = process.env.API_EXAMPLE // a single example by id, e.g. Solid.fillet

/** Written as fragments, not whole scripts: skipped in runner.help.test.ts too. */
const FRAGMENTS = ['Solid.align', 'Curve.align', 'Polygon.align', 'ShapeCollection.align', 'Vertex.align',
    'Curve.fillet', 'Bbox.corner', 'Bbox.getSidesShapes']

const EXAMPLES: Array<{ id: string, code: string }> = (JSON.parse(fs.readFileSync(API_FILE, 'utf8')).entries as Array<{ id: string, examples?: string[] }>)
    .flatMap(e => (e.examples ?? []).map((code, i) => ({ id: e.examples!.length > 1 ? `${e.id} #${i + 1}` : e.id, code })))
    .filter(e => !FRAGMENTS.includes(e.id.replace(/ #\d+$/, '')))
    .filter(e => !ONLY || e.id === ONLY || e.id.startsWith(`${ONLY} #`))

//// THE TABLE ////

type Verdict = 'same' | 'brep fails' | 'differs' | 'mesh fails' | 'both fail'

interface ExampleRow extends Row { id: string, verdict: Verdict, detail: string }

function judge(id: string, row: Row): ExampleRow
{
    const off = row.pairs.filter(p => p.off.length || p.familyMismatch)
    const meshOk = row.mesh.status === 'success'
    const brepOk = row.brep.status === 'success'
    const first = off[0]
    const offText = !first ? ''
        : first.familyMismatch ? `${first.mesh.path}: ${first.mesh.type} on mesh, ${first.brep.type} on brep`
        : `${first.mesh.path}: ${first.off[0].key} mesh=${round(first.off[0].mesh)} brep=${round(first.off[0].brep)}`
    const lonely = [...row.onlyMesh.map(m => `only mesh: ${m.path} [${m.type}]`), ...row.onlyBrep.map(b => `only brep: ${b.path} [${b.type}]`)]
    const verdict: Verdict = (!meshOk && !brepOk) ? 'both fail'
        : !meshOk ? 'mesh fails'
        : !brepOk ? 'brep fails'
        : (off.length || lonely.length) ? 'differs'
        : 'same'
    const detail = (verdict === 'brep fails' || verdict === 'both fail') ? `${row.brep.error}`
        : verdict === 'mesh fails' ? `mesh: ${row.mesh.error}`
        : verdict === 'differs' ? [offText, ...lonely.slice(0, 2)].filter(Boolean).join('; ') + ((off.length > 1 || lonely.length > 2) ? ` (+${Math.max(0, off.length - 1) + Math.max(0, lonely.length - 2)} more)` : '')
        : ''
    return { ...row, id, verdict, detail }
}

function table(rows: Array<ExampleRow>): string
{
    const count = (v: Verdict) => rows.filter(r => r.verdict === v).length
    const lines = [
        `${rows.length} API reference examples, each run on mesh and on brep`,
        `  same on both kernels  ${count('same')}`,
        `  differ                ${count('differs')}`,
        `  fail on brep only     ${count('brep fails')}`,
        `  fail on mesh only     ${count('mesh fails')}`,
        `  fail on both          ${count('both fail')}`,
        '',
    ]
    const section = (v: Verdict, title: string) =>
    {
        const these = rows.filter(r => r.verdict === v)
        if (!these.length) return
        lines.push(`== ${title} (${these.length})`)
        these.forEach(r => lines.push(`${r.id.padEnd(36)} ${r.detail.replace(/\s+/g, ' ').slice(0, 170)}`))
        lines.push('')
    }
    section('brep fails', 'fail on brep only')
    section('differs', 'differ')
    section('mesh fails', 'fail on mesh only')
    section('both fail', 'fail on both')
    return lines.join('\n')
}

//// SUITE ////

describe('mesh ↔ brep parity of the API reference examples', () =>
{
    const rows: Array<ExampleRow> = []

    beforeAll(async () =>
    {
        const runner = await new Runner().load()
        for (const example of EXAMPLES)
        {
            const mesh = await run(runner, 'example', example.code, 'mesh')
            const brep = await run(runner, 'example', example.code, 'brep')
            rows.push(judge(example.id, { script: example.id, mesh, brep, ...matchUp(mesh.shapes, brep.shapes) }))
        }
    }, 3_600_000)

    it('reads as the checked-in table', async () =>
    {
        if (ONLY)
        {
            console.log(table(rows))
            return
        }
        await expect(table(rows)).toMatchFileSnapshot('./api-examples.parity.txt')
    })
})
