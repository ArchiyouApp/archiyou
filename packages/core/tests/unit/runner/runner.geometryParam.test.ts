/**
 * tests/unit/runner/runner.geometryParam.test.ts
 *
 * A 'geometry' param end to end: the file travels as the param's value (base64), and the
 * script reads $NAME as its geometry, without await and without any fetch.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'

import { Runner } from '../../../src/runner/Runner'
import { GeometryValue } from '../../../src/importer/GeometryValue'

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 10 5"><rect x="0" y="0" width="10" height="5"/></svg>`

const CODE = `
$PARAMS.define('LOGO', 'geometry', { label: 'Logo', formats: ['svg'], dims: 2, fit: [200, 200] });
logo = $LOGO;
size = logo.isEmpty() ? null : [logo.bbox().width(), logo.bbox().depth()];
info = $PARAMS.LOGO.info;
corner = $PARAMS.LOGO.toModel([10, 0, 0]);
`

async function run(code: string, params: Record<string, any> = {}, scriptParams?: Record<string, any>)
{
    const runner = await new Runner().load()
    const result = await runner.execute({
        script: { code, ...(scriptParams ? { params: scriptParams } : {}) },
        params,
        outputs: ['default/model/glb'],
    } as any)
    return { result, scope: runner.getActiveScope() as any }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('Runner: geometry param', () =>
{
    it('gives the script the geometry of the file in the value, with no fetch', async () =>
    {
        const fetchSpy = vi.fn()
        vi.stubGlobal('fetch', fetchSpy)

        const { result, scope } = await run(CODE, { LOGO: GeometryValue.encode(SVG) })

        expect(result.status).toBe('success')
        expect(fetchSpy).not.toHaveBeenCalled()
        // 100 × 50 mm, fitted into 200 × 200 keeping proportions
        expect(scope.size.map(Math.round)).toEqual([200, 100])
        expect(scope.info.format).toBe('svg')
        expect(scope.info.sourceUnits).toBe('mm')
        expect(scope.info.scale).toBe(20)          // 10 mm per unit × fit 2
        expect(scope.corner).toEqual([100, 50, 0]) // SVG top right → model top right
        expect(scope.logo.name()).toBe('LOGO')     // the layer is named after the param
    })

    it('gives an empty collection without a value, and the run goes on', async () =>
    {
        const { result, scope } = await run(CODE)
        expect(result.status).toBe('success')
        expect(scope.size).toBe(null)
        expect(scope.info.empty).toBe(true)
        expect(scope.info.errors).toEqual([])
    })

    it('says why a refused file is empty, without failing the run', async () =>
    {
        const stl = `solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid t\n`
        const { result, scope } = await run(CODE, { LOGO: GeometryValue.encode(stl) })
        expect(result.status).toBe('success')
        expect(scope.size).toBe(null)
        expect(scope.info.errors[0]).toMatch(/STL file is not taken here, only SVG/)
    })

    it('works for a param defined in the editor (a stored definition), read without define()', async () =>
    {
        const params = { LOGO: { name: 'LOGO', type: 'geometry', schema: { type: 'string', default: '', formats: ['svg'] } } }
        const { result, scope } = await run(`w = $LOGO.bbox().width()`, { LOGO: GeometryValue.encode(SVG) }, params)
        expect(result.status).toBe('success')
        expect(Math.round(scope.w)).toBe(100)
    })

    it('reads nothing when the script never uses $NAME', async () =>
    {
        const buildSpy = vi.spyOn(GeometryValue, 'build')
        const { result } = await run(`$PARAMS.define('LOGO', 'geometry', {}); b = box(10)`, { LOGO: GeometryValue.encode(SVG) })
        expect(result.status).toBe('success')
        expect(buildSpy).not.toHaveBeenCalled()
        buildSpy.mockRestore()
    })
})
