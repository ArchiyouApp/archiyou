/** A page's orientation turns its size, in what is drawn and exported (SVG pages, PDF) */
import { describe, expect, it } from 'vitest'

import { Docs } from '../../../src/docs/Docs'

const makeDocs = () => new Docs(null, { runner: { getActiveScope: () => ({}) }, calc: { metrics: () => ({}), tables: () => [] } } as any)
const sizeOf = (svg:string) => svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/)!.slice(1).map(Number)

describe('page orientation', () =>
{
    it('is landscape by default', async () =>
    {
        const doc = makeDocs().create('d')
        doc.page('p').text('x')
        expect(sizeOf((await doc.toSVGPages())[0].svg)).toEqual([297, 210])
    })

    it('turns the pages after pageOrientation(), and the active page with orientation()', async () =>
    {
        const doc = makeDocs().create('d').pageSize('A4').pageOrientation('portrait')
        doc.page('one').text('x').page('two').orientation('landscape').text('y').page('three').size('A3').text('z')
        const pages = await doc.toSVGPages()
        expect(pages.map(p => sizeOf(p.svg))).toEqual([[210, 297], [297, 210], [297, 420]])
    })
})
