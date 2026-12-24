/**
 *  Helper shapes (modeler/helper.ts) and the layers of a component as groups of its
 *  model: beam.subtract(bolt.hole), on both kernels.
 */

import { describe, it, expect, beforeAll } from 'vitest'

import { Modeler } from '../../../../src/modeler/Modeler'
import { Runner } from '../../../../src/runner/Runner'
import { Script } from '../../../../src/Script'

const box = (o: any): Array<number> => [o.bbox().min(), o.bbox().max()].flatMap((p: any) => [p.x, p.y, p.z]).map(v => Math.round(v * 100) / 100 + 0)

/** A bolt of 60, its hole of 100, a helper that is only hidden, and a layer named as a method */
const BOLT = `
    layer('body');
    cylinder(6, 60).moveZ(-60);
    layer('hole').helper();
    cylinder(8, 100).moveZ(-100);
    layer('helper').hide();
    box(500, 500, 500);
    layer('top');
    cylinder(10, 5);
    layer('body').activate();
    box(4, 4, 90).moveZ(-45).helper().name('mark');
    $anchor('entry', [0, 0, 0], { axis: '-z' });
`

describe.each(['mesh', 'brep'] as const)('helper() on %s', kernel =>
{
    let m: any
    beforeAll(async () => { m = new Modeler(kernel); await m.load() }, 60_000)

    it('is hidden, stays with a copy, and is not in the size of a collection', () =>
    {
        const drill = m.box(10, 10, 100).helper()
        expect(drill.style.visible).toBe(false)
        expect(drill.copy()._helper).toBe(true)
        expect(drill.copy().style.visible).toBe(false)
        const part = m.collection(m.box(50, 50, 20), drill)
        expect(box(part)).toEqual([-25, -25, -10, 25, 25, 10])
        expect(box(m.collection(drill))).toEqual([-5, -5, -50, 5, 5, 50])
        drill.helper(false)
        expect(drill.style.visible).toBe(true)
        expect(box(part)).toEqual([-25, -25, -50, 25, 25, 50])
    })

    it('a layer takes what is in it and what comes in it later', () =>
    {
        const own = new Modeler(kernel) as any
        return own.load().then(() =>
        {
            const hole = own.layer('hole')
            const before = own.box(10, 10, 10)
            hole.helper()
            const after = own.box(20, 20, 20)
            own.layer('body')
            const body = own.box(30, 30, 30)
            expect([before, after, body].map(s => !!s._helper)).toEqual([true, true, false])
            expect(after.style.visible).toBe(false)
            expect(box(own.all())).toEqual([-15, -15, -15, 15, 15, 15])
        })
    }, 60_000)

    const run = async (code: string) =>
    {
        const r: any = await new Runner().load()
        r.linkComponentScripts([Script.fromData({ name: 'bolt', code: BOLT } as any)])
        const result = await r.execute({ script: { code: `${code}\ncalc.table('out', [{ data: JSON.stringify(OUT) }], ['data']);` }, outputs: ['default/tables/*/json'], kernel })
        if (result.status === 'error') { throw new Error(JSON.stringify(result.errors)) }
        const rows = (result.outputs.find((o: any) => o.path?.category === 'tables')?.output ?? [])
        return { data: JSON.parse(rows[0].data), meta: result.meta }
    }
    const SIZE = 'size = c => [c.bbox().min(), c.bbox().max()].flatMap(p => p.toArray()).map(v => Math.round(v));'

    it('comes along with a component, in the group of its layer; what is only hidden does not', async () =>
    {
        const { data } = await run(`${SIZE}
            bolt = $component('bolt').model();
            OUT = { groups: bolt.groupNames(), count: bolt.length, body: size(bolt.body), hole: size(bolt.hole), all: size(bolt),
                top: size(bolt.getGroup('top')), hidden: bolt.hole.toArray().map(s => s.style.visible) };`)
        expect(data.groups.sort()).toEqual(['body', 'hole', 'top'])
        expect(data.count).toBe(4) // body and its mark, hole, top
        expect(data.body).toEqual([-6, -6, -60, 6, 6, 0])
        expect(data.hole).toEqual([-8, -8, -100, 8, 8, 0])
        expect(data.all).toEqual([-10, -10, -60, 10, 10, 5])
        expect(data.top).toEqual([-10, -10, 0, 10, 10, 5]) // a method of collections: by getGroup()
        expect(data.hidden).toEqual([false])
    }, 60_000)

    it('goes along with place(), each copy with its own, and cuts', async () =>
    {
        const { data, meta } = await run(`${SIZE}
            beam = box(400, 60, 60);
            bolt = $component('bolt').model();
            bolts = [-100, 0, 100].map(x => bolt.copy().place({ at: [x, -30, 0], axis: 'y' }));
            again = $component('bolt').model().place(beam.select('F||top'));
            before = beam.volume();
            bolts.concat(again).forEach(b => beam.subtract(b.hole));
            OUT = { holes: bolts.map(b => size(b.hole)), first: size(bolt.hole), again: size(again.hole), cut: (before - beam.volume()) / before, size: size(beam) };`)
        expect(data.holes).toEqual([-100, 0, 100].map(x => [x - 8, -30, -8, x + 8, 70, 8]))
        expect(data.first).toEqual([-8, -8, -100, 8, 8, 0])
        expect(data.again).toEqual([-8, -8, -70, 8, 8, 30])
        expect(data.cut).toBeGreaterThan(0.02)
        expect(data.cut).toBeLessThan(0.04)
        expect(data.size).toEqual([-200, -30, -30, 200, 30, 30])
        // the model is as large as what is in it, without the holes through it
        expect(meta.bbox[4]).toBeCloseTo(60 - 30, 0)
    }, 60_000)
})
