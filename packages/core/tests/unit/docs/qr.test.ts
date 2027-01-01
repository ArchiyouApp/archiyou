/** QR codes on a page (docs/Qr.ts) and the share link in the title block of an open design.
 *
 *  The code is drawn as rectangles in one SVG path; these tests read the path back into a grid
 *  and compare it with the code's own modules, so what is printed is exactly the code.
 */
import { describe, expect, it } from 'vitest'
import { encode } from 'uqr'

import { Docs } from '../../../src/docs/Docs'
import { ScriptParam } from '../../../src/execution/ScriptParam'
import type { ScriptParamData } from '../../../src/execution/types'

const LOGO = 'data:image/png;base64,iVBORw0KGgo='

function param(name:string, def:number, value?:number):ScriptParam
{
    const p = ScriptParam.fromData({
        name, type: 'number',
        schema: { type: 'number', minimum: 0, maximum: 100000, multipleOf: 1, default: def },
    } as unknown as ScriptParamData)
    if(value !== undefined){ p._value = value }
    return p
}

/** Docs whose run is of `script`, with these params, on the app at https://archiyou.com */
function makeDocs(script:Record<string, unknown>|null, params:Array<ScriptParam> = [])
{
    return new Docs(null, {
        runner: {
            getActiveScope: () => ({ _paramManager: { getParams: () => params } }),
            getActiveExecRequest: () => (script ? { script, appBaseUrl: 'https://archiyou.com' } : undefined),
        },
        calc: { metrics: () => ({}) },
    } as any)
}

const PUBLIC_SHELF = { author: 'maker', name: 'shelf', version: '1.2.0', published: { public: true } }

/** The dark cells a path of `M x y h w v u h -w z` rectangles covers, as a grid of `count` cells */
function gridFromPath(d:string, unit:number, offset:number, count:number):Array<Array<boolean>>
{
    const grid = Array.from({ length: count }, () => Array.from({ length: count }, () => false))
    const rects = [...d.matchAll(/M([\d.]+) ([\d.]+)h([\d.]+)v[\d.]+h-[\d.]+z/g)]
    rects.forEach(([, x, y, w]) =>
    {
        const row = Math.round((Number(y) - offset) / unit)
        const col = Math.round((Number(x) - offset) / unit)
        const len = Math.round(Number(w) / unit)
        Array.from({ length: len }).forEach((_, i) => { grid[row][col + i] = true })
    })
    return grid
}

describe('qr()', () =>
{
    it('draws exactly the modules of the code, inside a white quiet zone', async () =>
    {
        const doc = makeDocs(null).create('sheet')
        doc.page('p').qr('https://archiyou.com/designs/maker/shelf', { size: '30mm' })

        const svg = (await doc.toSVGPages())[0].svg
        const d = svg.match(/<path d="([^"]+)" fill="black"/)?.[1] as string
        // A square, centered in its container (whose mm sizes the page converts its own way)
        const [, x, y, w, h] = svg.match(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="white"\/>/) as RegExpMatchArray
        expect(Number(w)).toBe(Number(h))
        expect(Number(w)).toBeGreaterThan(25)

        const modules = encode('https://archiyou.com/designs/maker/shelf', { ecc: 'M', border: 0 }).data
        const unit = Number(w) / (modules.length + 4)
        const offsetX = Number(x) + 2 * unit
        expect(Number(y)).toBe(0)
        const shifted = d.replace(/M([\d.]+) /g, (_, px) => `M${(Number(px) - Number(x)).toFixed(4)} `)
        expect(gridFromPath(shifted, unit, 2 * unit, modules.length)).toEqual(modules)
        expect(offsetX).toBeGreaterThan(0)
    })

    it('is 20mm by default, and refuses nothing or too much', () =>
    {
        const doc = makeDocs(null).create('sheet')
        doc.page('p').qr('hello')
        const qr = doc._activeContainer as any
        expect(qr._type).toBe('qr')
        // as large as any other container given 20mm
        doc.image(LOGO).width('20mm').height('20mm')
        const ref = doc._activeContainer as any
        expect([qr._width, qr._height]).toEqual([ref._width, ref._height])

        expect(() => doc.qr('')).toThrow(/text or link/)
        expect(() => doc.qr('x'.repeat(1001))).toThrow(/too much/)
    })
})

describe('the share link in the title block', () =>
{
    it('links an open design to its share form, with the sizes that differ from the defaults', () =>
    {
        const docs = makeDocs(PUBLIC_SHELF, [param('WIDTH', 800, 900), param('SHELVES', 5, 5), param('DEPTH', 300)])
        const doc = docs.create('sheet')
        doc.page('p')
        expect(doc._getShareUrl()).toBe('https://archiyou.com/designs/maker/shelf/share?v=1.2.0&WIDTH=900')
    })

    it('puts the code and its line next to the title block with qr: true', async () =>
    {
        const doc = makeDocs(PUBLIC_SHELF, [param('WIDTH', 800, 900)]).create('sheet')
        doc.page('p').titleblock({ title: 'Shelf', logoUrl: LOGO, qr: true })
        const svg = (await doc.toSVGPages())[0].svg
        expect(svg).toContain('fill="black" shape-rendering="crispEdges"')
        expect(svg).toContain('Scan to share your build')
    })

    it('keeps only the version when the sizes make the link too long for a small code', () =>
    {
        const many = Array.from({ length: 12 }, (_, i) => param(`PARAMETER_${i}`, 1, 123456))
        const doc = makeDocs(PUBLIC_SHELF, many).create('sheet')
        doc.page('p')
        expect(doc._getShareUrl()).toBe('https://archiyou.com/designs/maker/shelf/share?v=1.2.0')
    })

    it('leaves the code out by default, and for a design that is not public or an unpublished run', async () =>
    {
        const svgOf = async (script:Record<string, unknown>|null, qr?:boolean) =>
        {
            const doc = makeDocs(script).create('sheet')
            doc.page('p').titleblock({ title: 'Shelf', logoUrl: LOGO, ...(qr === undefined ? {} : { qr }) })
            return (await doc.toSVGPages())[0].svg
        }
        expect(await svgOf({ ...PUBLIC_SHELF, published: { public: false } }, true)).not.toContain('Scan to share')
        expect(await svgOf({ name: 'shelf' }, true)).not.toContain('Scan to share')
        expect(await svgOf(null, true)).not.toContain('Scan to share')
        expect(await svgOf(PUBLIC_SHELF, false)).not.toContain('Scan to share')
        expect(await svgOf(PUBLIC_SHELF)).not.toContain('Scan to share')
        expect(await svgOf(PUBLIC_SHELF, true)).toContain('Scan to share')
    })
})
