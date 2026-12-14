/**
 * A page read from the top: top(), left(), right(), below() and beside() place containers in mm
 * from the top of the content area, or under / next to what is already there, measured when the
 * document is made (a table with its rows, an SVG image with its own size). And a size in mm is
 * that size on the page: '30mm' was 7 % short on A4, relative to the content area.
 */

import { describe, it, expect } from 'vitest'

import { Runner } from '../../../src/runner/Runner'

const svg = (w: number, h: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#2a788e"/></svg>`

/** Each container of the page as drawn: where its top left is and how large its box is, mm */
function boxes(out: string): Array<{ x: number, y: number, w?: number, h?: number }>
{
    const clips = new Map([...out.matchAll(/<clipPath id="([^"]+)"><rect x="0" y="0" width="([\d.]+)" height="([\d.]+)"\/><\/clipPath>/g)]
        .map(m => [m[1], { w: Number(m[2]), h: Number(m[3]) }]))
    return [...out.matchAll(/<g transform="translate\(([-\d.]+),([-\d.]+)\)">\s*(?:<text[^]*?<\/text>\s*)?(?:<g clip-path="url\(#([^)]+)\)">)?/g)]
        .map(m => ({ x: Number(m[1]), y: Number(m[2]), ...(m[3] ? clips.get(m[3]) : {}) }))
}

async function make(page: string)
{
    const runner = await new Runner().load()
    const result = await runner.execute({ script: { code: `
box(100);
doc.create('layout').pageSize('A4').pageOrientation('portrait')
   .page('p')
${page};
` }, outputs: ['default/docs/*/svg'] } as any)
    expect(result.status).toBe('success')
    return boxes(String(result.outputs[0].output))
}

describe('Doc layout from the top', () =>
{
    it('places from the top and the sides, in mm inside the margins, and sizes in mm are mm', async () =>
    {
        const [a, b, c] = await make(`
   .image(\`${svg(40, 20)}\`).width('40mm').height('30mm').top('20mm')
   .image(\`${svg(40, 20)}\`).width('40mm').height('20mm').top('100mm').right()
   .image(\`${svg(40, 20)}\`).width('50%').height('10mm').top().left('15mm')`)
        // A4 has margins of 1 cm: the content area starts at (10, 10) and ends at (200, 287)
        expect([a!.x, a!.y, a!.w, a!.h]).toEqual([10, 30, 40, 30])
        expect([b!.x, b!.y]).toEqual([160, 110])
        expect([c!.x, c!.y, c!.w]).toEqual([25, 10, 95])
    }, 120000)

    it('puts a container below what is above it, and one beside the one before it', async () =>
    {
        const [title, intro, table, wide, right, under] = await make(`
   .text('Energy advice', { size: 18, bold: true }).top()
   .textarea('Some words about the house.').width(0.5).height('30mm').below('2mm')
   .table([{ what: 'heating', value: 2334 }, { what: 'cost', value: 187 }, { what: 'hours', value: 186 }]).width(0.5).below()
   .image(\`${svg(60, 20)}\`).below('8mm')
   .image(\`${svg(40, 20)}\`).width('40mm').beside('10mm')
   .image(\`${svg(40, 20)}\`).width(1).height('10mm').below('5%')`)
        // under the title, which has no width of its own: it counts where it starts
        expect(intro!.y).toBeGreaterThan(title!.y + 5)
        expect(intro!.h).toBe(30)
        // the table under the text, with the default gap of 5 mm
        expect(table!.y).toBeCloseTo(intro!.y + 30 + 5, 3)
        // under the table as measured with its rows; an SVG that says its size in mm is that size
        expect(table!.h).toBeGreaterThan(5)
        expect(wide!.y).toBeCloseTo(table!.y + table!.h! + 8, 3)
        expect([wide!.x, wide!.w, wide!.h]).toEqual([10, 60, 20])
        // beside it: as high, 10 mm to the right
        expect([right!.x, right!.y]).toEqual([80, wide!.y])
        // under both, 5 % of the content height (277 mm) lower
        expect(under!.y).toBeCloseTo(wide!.y + 20 + 0.05 * 277, 3)
    }, 120000)

    it('says what is wrong with a gap or a place', async () =>
    {
        const runner = await new Runner().load()
        const result = await runner.execute({ script: { code: `doc.create('d').page('p').text('x').below('a bit')` }, outputs: [] } as any)
        expect((result.errors ?? []).map((e: any) => e.message).join('\n')).toMatch(/Invalid gap "a bit"/)
    }, 120000)
})
