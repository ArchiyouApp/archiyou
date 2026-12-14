/**
 * tests/unit/runner/runner.searchParam.test.ts
 *
 * A 'search' param end to end: its value is what was picked ({ id, label }), the Runner loads
 * the data for that id (`load`) before the run, and the script reads $NAME as its geometry.
 * Loaded data is kept between runs; a param defined in code for the first time gets its data
 * on a second run of the same execute().
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'

import { Runner } from '../../../src/runner/Runner'
import { ScriptParam, decodeParamValues, encodeParamValues, searchLoadUrl, searchSuggestConfig, readSearchLinkValue, readSuggestions, searchSuggestUrl } from '../../../src/execution/ScriptParam'

const PLOT = readFileSync(new URL('../../fixtures/geometry-param/vergunningvrij-engweg78.city.json', import.meta.url), 'utf8')
const ID = '0307010000479240'
const LOAD = 'https://vergunningvrij.org/api/plot/{id}/cityjson'

const DEFINE = `$PARAMS.define('SITE', 'search', {
    label: 'Address',
    suggest: { url: 'https://vergunningvrij.org/api/suggest?q={q}', items: 'suggestions', detail: 'context', pick: 'plot' },
    load: '${LOAD}',
    formats: ['cityjson'], lod: 2.2,
});`

const CODE = `${DEFINE}
site = $SITE;
names = site.toArray().map(s => s.name());
picked = $PARAMS.SITE.value;
info = $PARAMS.SITE.info;
`

/** A fetch that answers the plot's CityJSON for its URL, 404 for anything else */
function fakeFetch()
{
    return vi.fn(async (url: string) =>
    {
        const ok = String(url).includes(encodeURIComponent(`https://vergunningvrij.org/api/plot/${ID}/cityjson`))
            || String(url) === `https://vergunningvrij.org/api/plot/${ID}/cityjson`
        return ok
            ? new Response(PLOT, { status: 200, headers: { 'content-type': 'application/city+json; charset=utf-8' } })
            : new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })
    })
}

/** The stored definition of SITE, as the app keeps it after a run */
function stored()
{
    const runner = new Runner()
    return (async () =>
    {
        await runner.load()
        await runner.execute({ script: { code: DEFINE }, params: {}, outputs: ['default/model/glb'] } as any)
        return (runner.getActiveScope() as any)._paramManager.getParams().map((p: any) => p.toData())
            .reduce((all: any, p: any) => ({ ...all, [p.name]: p }), {})
    })()
}

afterEach(() => { vi.unstubAllGlobals() })

describe('Runner: search param', () =>
{
    it('loads the data for the picked id before the run and gives its geometry', async () =>
    {
        const fetch = fakeFetch()
        vi.stubGlobal('fetch', fetch)
        const params = await stored()

        const runner = await new Runner().load()
        const value = { id: ID, label: 'Engweg 78, 3828 CJ Hoogland' }
        const result = await runner.execute({ script: { code: CODE, params }, params: { SITE: value }, outputs: ['default/model/glb'], assetProxyUrl: 'https://app.example/api' } as any)
        const scope = runner.getActiveScope() as any

        expect(result.status).toBe('success')
        expect(fetch).toHaveBeenCalledTimes(1)
        expect(String(fetch.mock.calls[0][0])).toBe(`https://app.example/api/proxy?url=${encodeURIComponent(`https://vergunningvrij.org/api/plot/${ID}/cityjson`)}`)
        expect(scope.picked).toEqual(value)
        expect(scope.info.format).toBe('cityjson')
        expect(scope.info.crs).toBe('EPSG:7415')
        expect(scope.info.plot.address).toBe('Engweg 78')
        expect(scope.names).toContain('house_0')
        expect(scope.names).toContain('plot_0')

        // a run with another value of another param loads nothing again
        await runner.execute({ script: { code: CODE, params }, params: { SITE: value }, outputs: ['default/model/glb'], assetProxyUrl: 'https://app.example/api' } as any)
        expect(fetch).toHaveBeenCalledTimes(1)
    })

    it('loads the data on a second run when the param is defined in code for the first time', async () =>
    {
        const fetch = fakeFetch()
        vi.stubGlobal('fetch', fetch)

        const runner = await new Runner().load()
        // as the CLI and a hand-written link give it: the id alone, as a string
        const result = await runner.execute({ script: { code: CODE }, params: { SITE: ID }, outputs: ['default/model/glb'] } as any)
        const scope = runner.getActiveScope() as any

        expect(result.status).toBe('success')
        // the CLI has no proxy: fetched as it is
        expect(String(fetch.mock.calls[0][0])).toBe(`https://vergunningvrij.org/api/plot/${ID}/cityjson`)
        expect(scope.info.empty).toBe(false)
        expect(scope.names).toContain('house_0')
        expect(scope.picked).toEqual({ id: ID })
    })

    it('gives an empty collection when nothing is picked, and says why when loading fails', async () =>
    {
        const fetch = fakeFetch()
        vi.stubGlobal('fetch', fetch)

        const runner = await new Runner().load()
        const empty = await runner.execute({ script: { code: CODE }, params: {}, outputs: ['default/model/glb'] } as any)
        expect(empty.status).toBe('success')
        expect(fetch).not.toHaveBeenCalled()
        expect((runner.getActiveScope() as any).names).toEqual([])

        const unknown = await runner.execute({ script: { code: CODE }, params: { SITE: { id: 'nope' } }, outputs: ['default/model/glb'] } as any)
        expect(unknown.status).toBe('success')
        const info = (runner.getActiveScope() as any).info
        expect(info.empty).toBe(true)
        expect(info.errors[0]).toMatch(/could not load the data for "nope".*404/)
    })

    it('is what was picked, without `load`', async () =>
    {
        const runner = await new Runner().load()
        await runner.execute({ script: { code: `$PARAMS.define('PRODUCT', 'search', { suggest: 'https://shop.example/find?q={q}' }); picked = $PRODUCT;` }, params: { PRODUCT: { id: 'p1', label: 'Chair' } }, outputs: ['default/model/glb'] } as any)
        expect((runner.getActiveScope() as any).picked).toEqual({ id: 'p1', label: 'Chair' })
    })
})

describe('Search param: settings and links', () =>
{
    const param = ScriptParam.fromData({ name: 'SITE', type: 'search', schema: { type: 'object', load: LOAD, suggest: 'https://x.example/s?q={q}' } } as any)

    it('fills {id} in, encoded, so a link cannot change the host or the path', () =>
    {
        expect(searchLoadUrl(param.schema as any, { id: ID })).toBe(`https://vergunningvrij.org/api/plot/${ID}/cityjson`)
        expect(searchLoadUrl(param.schema as any, { id: '../../x?y' })).toBe('https://vergunningvrij.org/api/plot/..%2F..%2Fx%3Fy/cityjson')
        expect(searchLoadUrl(param.schema as any, {})).toBeUndefined()
    })

    it('fills in the defaults of the suggestion source', () =>
    {
        expect(searchSuggestConfig(param.schema as any)).toEqual({ url: 'https://x.example/s?q={q}', items: undefined, id: 'id', label: 'label', detail: undefined, pick: undefined, minChars: 2 })
        expect(searchSuggestConfig({})).toBeUndefined()
    })

    it('writes the id and the label into a link, and reads them back', () =>
    {
        const value = { id: ID, label: 'Engweg 78, 3828 CJ Hoogland' }
        const query = encodeParamValues('', [param], { SITE: value })
        expect(new URLSearchParams(query).get('SITE')).toBe(`${ID}|Engweg 78, 3828 CJ Hoogland`)
        expect(decodeParamValues(query, [param])).toEqual({ SITE: value })
        // by hand: the id alone
        expect(decodeParamValues(`SITE=${ID}`, [param])).toEqual({ SITE: { id: ID } })
        expect(readSearchLinkValue(JSON.stringify(value))).toEqual(value)
    })

    it('reads suggestions from an answer by the paths of its config', () =>
    {
        // vergunningvrij.org: addresses with a plot can be picked; a postcode fills the box
        const answer = { q: 'engweg 78', suggestions: [
            { kind: 'address', id: ID, label: 'Engweg 78', context: '3828 CJ Hoogland', plot: true },
            { kind: 'address', id: '0307010000000001', label: 'Engweg 80', context: '3828 CJ Hoogland', plot: false },
            { kind: 'postcode', id: '3828CJ', label: '3828 CJ', context: 'Engweg, Hoogland' },
        ] };
        expect(readSuggestions(answer, { items: 'suggestions', detail: 'context', pick: 'plot' })).toEqual([
            { id: ID, label: 'Engweg 78', detail: '3828 CJ Hoogland', pickable: true },
            { id: '0307010000000001', label: 'Engweg 80', detail: '3828 CJ Hoogland', pickable: false },
            { id: '3828CJ', label: '3828 CJ', detail: 'Engweg, Hoogland', pickable: false },
        ]);
        // without `items`: the first list in the answer
        expect(readSuggestions(answer, {}).length).toBe(3);
        // PDOK's address search: nested, other names
        const pdok = { response: { docs: [{ id: 'adr-1', weergavenaam: 'Engweg 78, 3828CJ Hoogland' }, { weergavenaam: 'no id' }] } };
        expect(readSuggestions(pdok, { items: 'response.docs', label: 'weergavenaam' })).toEqual([{ id: 'adr-1', label: 'Engweg 78, 3828CJ Hoogland', pickable: true }]);
        expect(readSuggestions('not json', {})).toEqual([]);
        expect(searchSuggestUrl({ url: 'https://x.example/s?q={q}' }, 'engweg 78&x')).toBe('https://x.example/s?q=engweg%2078%26x');
    })
})
