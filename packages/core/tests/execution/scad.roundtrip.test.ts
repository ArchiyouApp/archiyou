/**
 * scad.roundtrip.test.ts — every cadscript exported to OpenSCAD and rendered back by real OpenSCAD.
 *
 * Each script runs through the Runner with `default/model/scad`, on the mesh kernel and on brep. Every
 * 3D part of the file is rendered on its own with OpenSCAD 2025.01 (WASM build, a devDependency) and
 * compared with the Archiyou shape it came from: same volume, same bounds. Mesh with the Manifold and
 * the CGAL engine, brep with Manifold. The tables are file snapshots (scad.roundtrip.txt and
 * scad.roundtrip.brep.txt, refresh with `vitest -u`); a part that renders differently from the model
 * fails the test.
 *
 * Synthetic constructs are covered in tests/unit/modeler/scad.roundtrip.test.ts.
 */

import { describe, it, expect, beforeAll } from 'vitest'

import { Runner } from '../../src/runner/Runner'
import { linkWorkspace, testScripts } from './workspace'
import { renderPart, compareWithShape, type SCADBackend } from '../unit/modeler/scad.render'
import { makeDbContent } from './makedb'

const SCRIPTS = testScripts()
const BACKENDS: SCADBackend[] = ['Manifold', 'CGAL']

/** Parts known to render a hair off the model, by `<script> <module>`, and why. The table still
 *  lists them; a part that goes off further, or another part, fails. */
const KNOWN_OFF: Record<string, string> = {
    // a membrane of 2 mm, 6 m long on the slope: its volume comes out 1.2e-5 off (the tolerance
    // is 1e-5), from the precision of the coordinates in the SCAD file
    'ur_roof waterproofing': 'thin sloped membrane',
    'ur_roof waterproofing_2': 'thin sloped membrane',
    // boards of 9 mm, up to 8 m from the origin: 1.1e-5 to 2.1e-5 off. Their corners rounded to single
    // precision, as the file has them, give the same volumes
    'panelize_meshes panel5_outside_B2': 'thin sloped board',
    'panelize_meshes panel7_outside_B2m': 'thin sloped board',
    'panelize_meshes panel16_outside_B5m': 'thin sloped board',
    'panelize_meshes panel17_outside_B5m': 'thin sloped board',
    'panelize_meshes panel23_outside_B7': 'thin sloped board',
}

interface PartResult { script: string; module: string; kind: string; results: Partial<Record<SCADBackend, { match: boolean; detail: string; warnings: string[] }>> }

interface Suite
{
    kernel: 'mesh' | 'brep'
    backends: SCADBackend[]
    snapshot: string
    /** Relative volume and bounds tolerance of a part, from the text of its module */
    tolerance: (kind: string, module: string) => [volume: number, bounds: number]
    /** Say per script how many parts are CSG */
    showKinds: boolean
}

const SUITES: Suite[] = [
    {
        // the same facets on both sides, so the same volume; spheres apart, whose facets differ
        kernel: 'mesh', backends: BACKENDS, snapshot: './scad.roundtrip.txt', showKinds: false,
        tolerance: (_kind, module) => (/\bsphere\(/.test(module) ? [1e-3, 1e-2] : [1e-5, 1e-5]),
    },
    {
        // brep is exact where OpenSCAD has facets: a part with a cylinder or a sphere, and a baked
        // part (a tessellation), are compared at the tolerance of the facets. One engine is enough:
        // the file is the same OpenSCAD the mesh suite renders with both.
        kernel: 'brep', backends: ['Manifold'], snapshot: './scad.roundtrip.brep.txt', showKinds: true,
        tolerance: (kind, module) => ((kind === 'csg' && !/\b(cylinder|sphere)\(/.test(module)) ? [1e-5, 1e-5] : [2e-2, 2e-2]),
    },
]

describe.each(SUITES)('OpenSCAD round trip of the cadscripts, $kernel kernel', ({ kernel, backends, snapshot, tolerance, showKinds }) =>
{
    const parts: PartResult[] = []
    const failures: string[] = []

    beforeAll(async () =>
    {
        const runner = linkWorkspace(await new Runner().load())
        for (const { name: script, code } of SCRIPTS)
        {
            const result = await runner.execute({ kernel, script: { name: script, code, params: {} }, content: makeDbContent(), outputs: ['default/model/scad'] } as any)
            const text = result.outputs?.find((o: any) => o.path?.requestedPath === 'default/model/scad')?.output as string | undefined
            if (result.status !== 'success' || !text) { failures.push(`${script}: ${result.errors?.[0]?.message ?? 'no output'}`); continue }

            const modeler = runner.getScope('default').modeler
            const shapes = new Map(modeler.scene().descendants().filter((n: any) => n.shape()).map((n: any) => [n.path(), n.shape()]))
            // the same export again, for the part list with scene paths (the Runner returns the text only)
            const exported = (await modeler.buildSCAD())!
            for (const part of exported.parts.filter(p => p.kind !== '2d'))
            {
                expect(text, `${script} ${part.module}`).toContain(`module ${part.module}() {`)
                const from = text.slice(text.indexOf(`module ${part.module}() {`))
                const [volume, bounds] = tolerance(part.kind, from.slice(0, from.indexOf('\n}')))
                const row: PartResult = { script, module: part.module, kind: part.kind, results: {} }
                for (const backend of backends)
                {
                    const rendered = await renderPart(text, part.module, backend)
                    const c = compareWithShape(rendered, shapes.get(part.path), volume, bounds)
                    row.results[backend] = { match: c.match, detail: c.detail, warnings: rendered.warnings }
                }
                parts.push(row)
            }
        }
    }, 1_800_000)

    function table(): string
    {
        const lines: string[] = []
        for (const script of [...new Set(parts.map(p => p.script))])
        {
            const rows = parts.filter(p => p.script === script)
            const count = (b: SCADBackend) => rows.filter(r => r.results[b]!.match).length
            const warned = rows.filter(r => r.results.CGAL?.warnings.length).length
            const kinds = showKinds ? `  ${String(rows.filter(r => r.kind === 'csg').length).padStart(3)} CSG` : ''
            lines.push(`${script.padEnd(22)} ${String(rows.length).padStart(3)} parts${kinds}${backends.map(b => `  ${b} ${String(count(b)).padStart(3)} match`).join('')}${warned ? `  (${warned} with CGAL warnings)` : ''}`)
            for (const r of rows) for (const b of backends)
            {
                const res = r.results[b]!
                if (!res.match) lines.push(`    ${b.padEnd(8)} ${r.module} (${r.kind}): ${res.detail}`)
                else if (res.warnings.length) lines.push(`    ${b.padEnd(8)} ${r.module} (${r.kind}) matches, warning: ${[...new Set(res.warnings)].join('; ')}`)
            }
        }
        const total = (b: SCADBackend) => parts.filter(p => p.results[b]!.match).length
        const kinds = showKinds ? `  ${String(parts.filter(p => p.kind === 'csg').length).padStart(3)} CSG` : ''
        lines.push('', `${'corpus'.padEnd(22)} ${String(parts.length).padStart(3)} parts${kinds}${backends.map(b => `  ${b} ${String(total(b)).padStart(3)} match`).join('')}`, '')
        return lines.join('\n')
    }

    it('reads as the checked-in round-trip table', async () =>
    {
        expect(failures).toEqual([])
        await expect(table()).toMatchFileSnapshot(snapshot)
    })

    for (const backend of backends)
    {
        it(`renders every part with ${backend} to the model's volume and bounds`, () =>
        {
            expect(parts.length).toBeGreaterThan(300)
            expect(parts.filter(p => !p.results[backend]!.match && !KNOWN_OFF[`${p.script} ${p.module}`])
                .map(p => `${p.script} ${p.module} (${p.kind}): ${p.results[backend]!.detail}`)).toEqual([])
        })
    }
})
