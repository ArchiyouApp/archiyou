/**
 *  Which shapes an export takes (exporters/exportScope.ts): the same flags for every format, on
 *  both kernels, as options of a Modeler method and of an output path.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'

import { Modeler } from '../../../../src/modeler/Modeler'
import { Runner } from '../../../../src/runner/Runner'
import { exportKind } from '../../../../src/exporters/exportScope'

vi.setConfig({ testTimeout: 60_000 })

/** What each set of flags takes of a scene with a body, a hidden box, a box in a hidden layer and a drill */
const CASES: Array<[string, any, Array<string>]> = [
    ['nothing', undefined, ['body']],
    ['includeHidden', { includeHidden: true }, ['body', 'spare', 'jig']],
    ['includeHelpers', { includeHelpers: true }, ['body', 'drill']],
    ['all', { all: true }, ['body', 'spare', 'jig', 'drill']],
    ['all, without helpers', { all: true, includeHelpers: false }, ['body', 'spare', 'jig']],
    ['only helpers', { includeVisible: false, includeHelpers: true }, ['drill']],
    ['none at all', { includeVisible: false }, []],
]

const NAMES = ['body', 'spare', 'jig', 'drill']
/** The names of the scene that are in a text file */
const namesIn = (text: string | null | undefined): Array<string> => NAMES.filter(name => new RegExp(`\\b${name}\\b`).test(text ?? ''))
const sorted = (names: Array<string>): Array<string> => [...names].sort()

const jsonOfGLB = (glb: Uint8Array): any =>
{
    const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength)
    return JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + view.getUint32(12, true))))
}

describe.each(['mesh', 'brep'] as const)('export flags on %s', kernel =>
{
    /** A rectangle is one path on mesh, a path per side on brep */
    const PATHS = kernel === 'mesh' ? 1 : 4

    let m: any
    beforeAll(async () => { m = new Modeler(kernel); await m.load() }, 180_000)
    beforeEach(() => { m.reset() })

    const solids = () =>
    {
        m.layer('main')
        m.box(10, 10, 10).name('body')
        m.box(20, 20, 20).name('spare').hide()
        m.layer('jigs').hide()
        m.box(30, 30, 30).name('jig')
        m.layer('holes').helper()
        m.box(40, 40, 40).name('drill')
    }

    const drawing = () =>
    {
        m.layer('main')
        m.rect(10, 10).name('body')
        m.rect(20, 20).name('spare').hide()
        m.layer('jigs').hide()
        m.rect(30, 30).name('jig')
        m.layer('holes').helper()
        m.rect(40, 40).name('drill')
    }

    it('tells visible, hidden and helper apart', () =>
    {
        solids()
        const kinds = m.all().toArray().map((s: any) => [s.name?.() ?? s.getName(), exportKind(s.node(), s)])
        expect(Object.fromEntries(kinds)).toEqual({ body: 'visible', spare: 'hidden', jig: 'hidden', drill: 'helper' })
    })

    it.each(CASES)('OBJ, AMF and STL with %s', (_, options, names) =>
    {
        solids()
        expect(sorted(namesIn(m.toOBJ(options)))).toEqual(sorted(names))
        expect((m.toAMF(options) ?? '').split('<object').length - 1).toBe(names.length)
        const stl = m.toSTL(options)
        // 12 triangles a box
        expect(stl ? new DataView(stl.buffer).getUint32(80, true) : 0).toBe(names.length * 12)
    })

    it.each(CASES)('DAE, SCAD and FCStd with %s', async (_, options, names) =>
    {
        solids()
        expect(sorted(namesIn(await m.toDAE(options)))).toEqual(sorted(names))
        expect(sorted(namesIn(await m.toSCAD(options)))).toEqual(sorted(names))
        const document = await m.toFCStd({ ...options, compress: false })
        expect(sorted(namesIn(document ? new TextDecoder().decode(document) : ''))).toEqual(sorted(names))
    })

    it.each(CASES)('IFC with %s', async (_, options, names) =>
    {
        solids()
        const ifc = await m.toIFC({ ...options, timestamp: 0 })
        const products = (ifc ?? '').split('\n').filter((line: string) => /'ScenePath'/.test(line)).join('\n')
        expect(sorted(namesIn(products))).toEqual(sorted(names))
    })

    it.each(CASES)('DXF and SVG with %s', (_, options, names) =>
    {
        drawing()
        const dxf = m.toDXF(options)
        expect((dxf ?? '').split(/\n(?:LWPOLYLINE|POLYLINE)\r?\n/).length - 1).toBe(names.length)
        if (!options) { return }
        const svg = m.toSVG(options)
        expect((svg ?? '').split('<path').length - 1).toBe(names.length * PATHS)
        expect(svg ?? '').not.toContain('display="none"')
    })

    it('SVG without flags draws what is visible only', () =>
    {
        drawing()
        const groups = m.toSVG().split('<g ').filter((group: string) => group.includes('<path'))
        const shown = groups.filter((group: string) => !group.includes('display="none"'))
        expect(groups).toHaveLength(4 * PATHS)
        expect(shown).toHaveLength(PATHS)
    })

    it('a projection and a thumbnail draw what is visible, unless asked', () =>
    {
        solids()
        const extents = (svg: string): string => svg.match(/viewBox="([^"]+)"/)![1]
        const own = extents(m.toProjectionSVG({ view: 'top' }))
        const more = extents(m.toProjectionSVG({ view: 'top', includeHelpers: true }))
        expect(Number(more.split(/\s+/)[2])).toBeCloseTo(4 * Number(own.split(/\s+/)[2]), 1)
        expect(m.toThumbnailSVG({ view: 'top' }).svg).not.toBe(m.toThumbnailSVG({ view: 'top', all: true }).svg)
    })

    it('GLB has all of it by default, and leaves out what a flag says', async () =>
    {
        solids()
        const count = m.all().length
        const meshes = async (options?: any) => (jsonOfGLB(await m.toGLB(options)).meshes ?? []).length
        const whole = await meshes()
        expect(await meshes({ all: true })).toBe(whole)
        expect(await meshes({ all: false })).toBe(whole / 4)
        expect(await meshes({ includeHidden: false })).toBe(whole / 2)
        expect(await meshes({ includeHidden: false, includeHelpers: false })).toBe(whole / 4)

        const state = JSON.stringify(jsonOfGLB(await m.toGLB({ includeHidden: false, includeHelpers: false })))
        expect(namesIn(state)).toEqual(['body'])
        // the scene is whole afterwards
        expect(m.all().length).toBe(count)
        expect(m.all().toArray().every((s: any) => s.node()?.root() === m.scene())).toBe(true)
    })

    it('a node keeps its path when one beside it is left out', async () =>
    {
        m.box(10, 10, 10).name('peg').hide()
        const peg = m.box(20, 20, 20).name('peg')
        const names = jsonOfGLB(await m.toGLB({ includeHidden: false })).nodes.map((n: any) => n.name)
        expect(names).toContain(decodeURIComponent(peg.node().path().split('/').pop()))
    })

    if (kernel === 'brep')
    {
        it.each(CASES)('STEP with %s', (_, options, names) =>
        {
            solids()
            const step = m.toSTEP(options) ?? ''
            expect(step.split('MANIFOLD_SOLID_BREP').length - 1).toBe(names.length)
        })
    }

    it('takes the flags from an output path', async () =>
    {
        const paths = ['obj', 'obj?includeHelpers=true', 'obj?includeVisible=false&includeHelpers=true', 'step', 'step?all=true']
            .map(p => `default/model/${p}`)
        const code = `box(10, 10, 10).name('body'); box(40, 40, 40).name('drill').helper(); box(20, 20, 20).name('spare').hide();`
        const runner: any = await new Runner().load()
        const result = await runner.execute({ script: { code }, outputs: paths, kernel })
        const output = (path: string): string => result.outputs.find((o: any) => o.path.requestedPath === path)?.output ?? ''
        expect(paths.slice(0, 3).map(path => namesIn(output(path)))).toEqual([['body'], ['body', 'drill'], ['drill']])
        // STEP is of the brep kernel only: a mesh run goes on without it
        const solidsIn = paths.slice(3).map(path => output(path).split('MANIFOLD_SOLID_BREP').length - 1)
        expect(solidsIn).toEqual(kernel === 'brep' ? [1, 3] : [0, 0])
        expect(result.status).toBe('success')
    })
})
