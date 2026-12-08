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

    it('lines a second site up with the first: origin: <NAME>', async () =>
    {
        const rd = { type: 'name', properties: { name: 'EPSG:28992' } }
        // the plot, and one building 30 m east and 10 m north of the plot's middle
        const site = { type: 'FeatureCollection', crs: rd, features: [
            { type: 'Feature', properties: { role: 'plot' }, geometry: { type: 'Polygon', coordinates: [[[100, 200], [120, 200], [120, 220], [100, 220], [100, 200]]] } },
        ] }
        const buildings = { type: 'FeatureCollection', crs: rd, features: [
            { type: 'Feature', properties: { height: 9 }, geometry: { type: 'Polygon', coordinates: [[[135, 215], [145, 215], [145, 225], [135, 225], [135, 215]]] } },
        ] }
        const code = `
            $PARAMS.define('SITE', 'geometry', { formats: ['geojson'] });
            $PARAMS.define('NEAR', 'geometry', { formats: ['geojson'], origin: 'SITE', extrude: true });
            near = $NEAR.bbox();
            at = [near.center().x, near.center().y, near.max().z];
            origins = [$PARAMS.SITE.info.origin, $PARAMS.NEAR.info.origin];
        `
        const { result, scope } = await run(code, { SITE: GeometryValue.encode(JSON.stringify(site)), NEAR: GeometryValue.encode(JSON.stringify(buildings)) })
        expect(result.status).toBe('success')
        expect(scope.origins[1]).toEqual(scope.origins[0])          // the plot's middle, 110, 210
        expect(scope.at.map(Math.round)).toEqual([30_000, 10_000, 9_000])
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
