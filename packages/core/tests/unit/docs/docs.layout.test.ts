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

    it('lines the title block up: its title, rules and blocks one width, the version left of the logo', async () =>
    {
        const runner = await new Runner().load()
        const result = await runner.execute({ script: { code: `
box(100);
doc.create('tb').page('p').titleblock({ title: 'Workbench', designer: 'Me', description: 'A bench' });
` }, outputs: ['default/docs/*/svg'] } as any)
        expect(result.status).toBe('success')
        const all = boxes(String(result.outputs[0].output)).filter(b => b.w !== undefined)
        // A4 landscape: the content area ends at 287 mm; the block is 60 mm wide, the logo 30 mm
        const block = all.filter(b => Math.abs(b.w! - 60) < 0.01)
        expect(block.length).toBeGreaterThan(5)
        expect(new Set(block.map(b => b.x)).size).toBeGreaterThan(1) // the licence columns sit inside it
        expect(Math.min(...block.map(b => b.x))).toBeCloseTo(227, 2)
        expect(block.filter(b => Math.abs(b.x - 227) < 0.01).length).toBeGreaterThan(5)
        // the version and the units under it end where the logo starts
        const small = all.filter(b => Math.abs(b.w! - 30) < 0.01 && b.h! < 4)
        expect(small.map(b => b.x + b.w!)).toEqual([257, 257])
    }, 120000)

    it('puts a view and a title block on a page of its own when the document has none', async () =>
    {
        const runner = await new Runner().load()
        const result = await runner.execute({ script: { code: `
box(100);
$pipeline('spec', function(){ return { iso: all().iso() } });
doc.create('spec').pipeline('spec')
   .titleblock({ title: 'Roof', designer: 'URBUILD' })
   .view('iso').shapes('iso');
` }, outputs: ['default/docs/*/svg'] } as any)
        expect(result.status).toBe('success')
        const out = String(result.outputs[0].output)
        expect(out).toMatch(/inkscape:label="default"/)
        expect(out).toMatch(/>Roof</)
    }, 120000)

    it('sizes a view given one side to its drawing, with its caption right under it', async () =>
    {
        const run = async (view: string) =>
        {
            const runner = await new Runner().load()
            const result = await runner.execute({ script: { code: `
box(3000, 1000, 2000);
$pipeline('spec', function(){ return { iso: all().iso() } });
doc.create('spec').pipeline('spec').page('spec')
   .view('iso').shapes('iso')${view}.caption();
` }, outputs: ['default/docs/*/svg'] } as any)
            expect(result.status).toBe('success')
            const out = String(result.outputs[0].output)
            const caption = Number(out.match(/<text[^>]*y="([\d.]+)"[^>]*>iso/)![1])
            return { box: boxes(out)[0]!, caption }
        }
        // A4 landscape: the content area is 277 x 190 mm
        const auto = await run(`.width(0.5).height('auto').autoScale()`)
        const open = await run(`.width(0.5).autoScale()`)
        const full = await run(`.width(0.5).height(1).autoScale()`)
        expect(open.box.h).toBeCloseTo(auto.box.h!, 3)
        expect(open.box.h).toBeLessThan(full.box.h! - 20)
        expect(open.caption).toBeCloseTo(auto.caption, 3)
        // the other way round: given a height, the width follows
        const wide = await run(`.height(0.4).autoScale()`)
        expect(wide.box.w).toBeLessThan(277 - 20)
        // a fitted drawing (no scale) taller than wide takes no more than the page has
        const tall = await run(`.width(1)`)
        expect(tall.box.h).toBeLessThanOrEqual(190 + 1e-6)
    }, 120000)

    it('picks the largest scale at which a drawing with many short dimensions fits', async () =>
    {
        // a roof in plan: 15 rafters 38 wide, 438 apart, and three purlins between them,
        // dimensioned along a line across them.
        // At smaller scales their values crowd and spread out along the row: measured at two
        // scales and drawn straight through, the room came out absurd and the view went to 1:200
        const runner = await new Runner().load()
        const result = await runner.execute({ script: { code: `
const rafters = collection(
    ...Array.from({ length: 15 }, (_, i) => rect(6000, 38).moveY(i * 438)),
    // purlins and blocks between them: values of 100 with short gaps (82, 40) beside them
    ...[0, 6, 13].map(i => rect(6000, 100).moveY(i * 438 + 38 + 82 + 50)));
$pipeline('spec', function(){ return { plan: rafters.copy().autoDim({ x: 0.3, offset: 500 }) } });
doc.create('spec').pipeline('spec').page('spec')
   .view('plan').shapes('plan').width(0.6).autoScale().caption();
` }, outputs: ['default/docs/*/svg'] } as any)
        expect(result.status).toBe('success')
        const denominator = Number(String(result.outputs[0].output).match(/plan — 1:(\d+)/)![1])
        expect(denominator).toBeLessThanOrEqual(50)
    }, 120000)
})

