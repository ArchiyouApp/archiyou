/**
 * kernel.parity.test.ts — does a whole cadscript model the same thing on both kernels?
 *
 * Every script in tests/cadscripts/scripts runs twice, on mesh (the default kernel, so the
 * reference) and on brep. After each run the scene is walked and every shape is recorded by its
 * scene path with its kernel-neutral family (Mesh ↔ Solid, Curve ↔ Edge/Wire, Polygon ↔ Face,
 * Vertex) and its bounding box. Shapes are then matched across the two runs — by normalised path
 * first, by creation order (sid) for what is left — and each matched pair's bbox is compared with
 * the tolerance formula from tests/unit/modeler/kernels/parity-measure.ts. Solids also compare
 * volume.
 *
 * The result is a table, snapshotted in kernel.parity.txt (refresh with `vitest -u`): per script
 * the brep status, how many shapes matched, how many bboxes are off, how many shapes exist on one
 * kernel only, and the first divergence. A kernel fix shows up as a readable diff of that file.
 * The floor tests below pin what already works so it cannot silently regress.
 *
 * Why not compare names literally: a shape that was never named is labelled by the kernel type
 * that made it ('Mesh:Box' on mesh, 'Solid:Box' on brep), so the label is normalised to the
 * family. Everything else in the path — layers, groups, explicit names, sibling indexes — has to
 * agree, because a script reads its own scene by those.
 */

import fs from 'node:fs'
import { describe, it, expect, beforeAll } from 'vitest'

import { Runner } from '../../src/runner/Runner'
import { linkWorkspace } from './workspace'
import { round } from '../../tests/unit/modeler/kernels/parity-measure'
import { run, matchUp, bboxOf, type Row } from './parity-run'

//// SETTINGS ////

const ONLY = process.env.CADSCRIPT // run a single script by filename (without .js)
const SCRIPTS = fs.readdirSync('./tests/cadscripts/scripts')
                  .filter(f => f.endsWith('.js'))
                  .filter(f => !ONLY || f === ONLY || f === `${ONLY}.js`)
                  .sort()

//// THE TABLE ////

const pad = (s: string | number, n: number) => String(s).padEnd(n)
const num = (n: string | number, w = 4) => String(n).padStart(w)

function table(rows: Array<Row>): string
{
    const lines: Array<string> = []
    lines.push(`${pad('script', 20)} ${pad('brep', 8)} ${num('mesh')} ${num('brep')} ${num('match', 5)} ${num('ok', 4)} ${num('off', 4)} ${num('only m', 6)} ${num('only b', 6)}  first divergence`)
    rows.forEach(r =>
    {
        const off = r.pairs.filter(p => p.off.length || p.familyMismatch)
        const first = off[0]
        const firstText = !first ? ''
            : first.familyMismatch ? `${first.mesh.path}: ${first.mesh.type} on mesh, ${first.brep.type} on brep`
            : `${first.mesh.path}: ${first.off[0].key} mesh=${round(first.off[0].mesh)} brep=${round(first.off[0].brep)}`
        lines.push(`${pad(r.script, 20)} ${pad(r.brep.status, 8)} ${num(r.mesh.shapes.length)} ${num(r.brep.shapes.length)} ${num(r.pairs.length, 5)} ${num(r.pairs.length - off.length, 4)} ${num(off.length, 4)} ${num(r.onlyMesh.length, 6)} ${num(r.onlyBrep.length, 6)}  ${firstText}`)
        if (r.brep.status !== 'success') lines.push(`${' '.repeat(29)}brep: ${r.brep.error}`)
        if (r.mesh.status !== 'success') lines.push(`${' '.repeat(29)}MESH FAILED: ${r.mesh.error}`)
        off.slice(1, 4).forEach(p => lines.push(`${' '.repeat(29)}off: ${p.mesh.path} mesh=${bboxOf(p.mesh)} brep=${bboxOf(p.brep)} (${p.familyMismatch ? 'family' : p.off.map(o => o.key).join(',')})`))
        if (off.length > 4) lines.push(`${' '.repeat(29)}… ${off.length - 4} more off`)
        r.onlyMesh.slice(0, 3).forEach(m => lines.push(`${' '.repeat(29)}only mesh: ${m.path} [${m.type}]`))
        if (r.onlyMesh.length > 3) lines.push(`${' '.repeat(29)}… ${r.onlyMesh.length - 3} more only on mesh`)
        r.onlyBrep.slice(0, 3).forEach(b => lines.push(`${' '.repeat(29)}only brep: ${b.path} [${b.type}]`))
        if (r.onlyBrep.length > 3) lines.push(`${' '.repeat(29)}… ${r.onlyBrep.length - 3} more only on brep`)
    })

    const ok = rows.filter(r => r.brep.status === 'success').length
    const pairs = rows.reduce((a, r) => a + r.pairs.length, 0)
    const off = rows.reduce((a, r) => a + r.pairs.filter(p => p.off.length || p.familyMismatch).length, 0)
    const lonely = rows.reduce((a, r) => a + r.onlyMesh.length + r.onlyBrep.length, 0)
    lines.push('')
    lines.push(`corpus: ${ok}/${rows.length} scripts run on brep, ${pairs} shapes matched, ${off} off, ${lonely} on one kernel only`)
    lines.push('')
    return lines.join('\n')
}

//// SUITE ////

describe('mesh ↔ brep parity of the cadscripts', () =>
{
    const rows: Array<Row> = []

    beforeAll(async () =>
    {
        const runner = linkWorkspace(await new Runner().load())
        for (const filename of SCRIPTS)
        {
            const script = filename.replace('.js', '')
            const code = fs.readFileSync('./tests/cadscripts/scripts/' + filename, 'utf8')
            const mesh = await run(runner, script, code, 'mesh')
            const brep = await run(runner, script, code, 'brep')
            rows.push({ script, mesh, brep, ...matchUp(mesh.shapes, brep.shapes) })
        }
    }, 1_800_000)

    const row = (script: string) => rows.find(r => r.script === script)!
    const offIn = (r: Row) => r.pairs.filter(p => p.off.length || p.familyMismatch)

    it('reads as the checked-in parity table', async () =>
    {
        await expect(table(rows)).toMatchFileSnapshot('./kernel.parity.txt')
    })

    it('every script still runs on mesh', () =>
    {
        expect(rows.filter(r => r.mesh.status !== 'success').map(r => `${r.script}: ${r.mesh.error}`)).toEqual([])
    })

    /*  The floor: what parity already holds today, so a kernel change cannot take it away
        unnoticed. Widen these lists as the divergences in kernel-divergences.test.ts get fixed. */
    const RUNS_ON_BREP = ['artcrate', 'boxpubtest', 'gardenchair', 'kakpinchedstool', 'programmaticparams', 'sedia', 'slidercabinet', 'strawwall', 'timberfloor', 'tomy', 'ur_house_sketch', 'workbench',
        // the make module builds on brep too (kernel-divergences item 22)
        'timberwall', 'timberwallopenings', 'maritavolo', 'simplestep', 'foundation_screw', 'ur_floor', 'ur_floor_foundation', 'ur_roof']
    const CLEAN_ON_BREP = ['artcrate', 'boxpubtest', 'gardenchair', 'kakpinchedstool', 'programmaticparams', 'sedia', 'workbench', 'slidercabinet', 'strawwall', 'timberfloor',
        'timberwall', 'maritavolo', 'foundation_screw', 'ur_floor', 'ur_floor_foundation']

    it('keeps running on brep the scripts that already do', () =>
    {
        if (ONLY) return
        RUNS_ON_BREP.forEach(s => expect(row(s).brep.status, `${s}: ${row(s).brep.error ?? ''}`).toBe('success'))
    })

    it('keeps every matched bbox in agreement for the scripts that already agree', () =>
    {
        if (ONLY) return
        CLEAN_ON_BREP.forEach(s =>
            expect(offIn(row(s)).map(p => `${p.mesh.path}: ${p.off.map(o => o.key).join(',') || 'family'}`), s).toEqual([]))
    })
})
