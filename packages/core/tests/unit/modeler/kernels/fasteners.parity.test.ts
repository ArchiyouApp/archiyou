/**
 *  What the hardware components (tests/hardware) are made with, the same on both kernels: a closed
 *  outline revolved into a solid, the names results get, scale per axis, and a long screw thread
 *  and its drawing.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { Runner } from '../../../../src/runner/Runner'

/** A tooth swept along a helix of `turns`, for a rod of 12 mm */
const THREAD = (turns: number) => `
    pitch = 1.75; core = 9.8; turns = ${turns};
    path = helix(core/2, turns * pitch, turns * 360, [0, 0, 0]).tmp();
    tooth = polyline([core*0.47, 0, -pitch*0.45], [6, 0, 0], [core*0.47, 0, pitch*0.45], [core*0.47, 0, -pitch*0.45]).tmp();
    thread = tooth.sweep(path, true, false, null, [0, 0, 1], 24).tmp();
    long = (turns + 2) * pitch;`

describe.each(['mesh', 'brep'] as const)('fasteners on the %s kernel', (kernel) =>
{
    let runner: Runner
    beforeAll(async () => { runner = await new Runner().load() }, 120_000)

    /** What a script prints, and the solids it leaves in view */
    const run = async (code: string, list = true) =>
    {
        const result: any = await runner.execute({
            kernel, outputs: ['default/model/glb'], messages: ['user'],
            script: { code: !list ? code : `${code}
                print(JSON.stringify(all().onlyVisible().toArray().map(s => [s.name(), s.type, s.volume?.()])));` },
        } as any)
        expect(result.errors ?? []).toEqual([])
        const said = result.messages.map((m: any) => m.message ?? m)
        return JSON.parse(said.at(-1)) as Array<[string, string, number]>
    }

    it('revolves a closed outline into a solid that is in view, named after its variable', async () =>
    {
        const [[name, type, volume], ...others] = await run(`
            pin = polyline([0, 0, 0], [5, 0, 0], [5, 0, 20], [0, 0, 20], [0, 0, 0]).revolve(360, [0, 0, 0], [0, 0, 1], 64);`)
        expect([name, type, others.length]).toEqual(['pin', 'Solid', 0])
        expect(volume / (Math.PI * 25 * 20)).toBeCloseTo(1, 2)
    }, 60_000)

    it('names an extrusion after its variable, not after its outline', async () =>
    {
        const parts = await run(`outline = circle(5).name('outline'); pin = outline.extrude(10);`)
        expect(parts.map(p => p[0])).toEqual(['pin'])
    }, 60_000)

    it('scales per axis around a point', async () =>
    {
        const [[, , volume]] = await run(`b = box(10, 10, 10).scale([2, 1, 0.5], [0, 0, 0]);
            print(b.bbox().width(), b.bbox().depth(), b.bbox().height());`)
        expect(volume).toBeCloseTo(1000, 3)
    }, 60_000)

    // 8, 12, 16 and 24: a kernel that samples at a fixed number of places sees one angle only
    // (packages/cadrs-wasm/patches/0002-long-screw-threads.patch)
    it.each([8, 12, 16, 20, 24, 33.5])('adds a thread of %s turns to a rod, and cuts it from a block', async (turns) =>
    {
        const [[, , rod], [, , nut]] = await run(`${THREAD(turns)}
            rod = cylinder(core/2, long).moveZ(-pitch);
            rod.union(thread);
            nut = box(20, 20, long).moveZ(long/2 - pitch).moveX(40);
            nut.subtract(thread.copy().moveX(40).tmp());`)
        // by Pappus: the area of the tooth times the way of its centroid
        const [root, crest, half] = [9.8 * 0.47, 6, 1.75 * 0.45]
        const swept = (from: number) =>
        {
            const height = crest - from
            const width = 2 * half * height / (crest - root)
            return 0.5 * height * width * 2 * Math.PI * (from + height/3) * turns
        }
        const smooth = Math.PI * 4.9 ** 2 * (turns + 2) * 1.75
        const block = 400 * (turns + 2) * 1.75
        // the mesh thread has 24 facets a turn, which lie inside the curve
        const least = kernel === 'mesh' ? 0.88 : 0.99
        const parts = { rod: (rod - smooth) / swept(4.9), nut: (block - nut) / swept(root) }
        Object.entries(parts).forEach(([part, ratio]) =>
        {
            expect(ratio, part).toBeGreaterThan(least)
            expect(ratio, part).toBeLessThan(1.01)
        })
    }, 240_000) // seconds alone, but a minute next to the other suites

    // the back of the thread was seen through the rod, from the third turn on
    it.each([6, 17])('draws only the front of a thread of %s turns, without joints', async (turns) =>
    {
        const [[, , , length, upright]] = await run(`${THREAD(turns)}
            rod = cylinder(core/2, long).moveZ(-pitch);
            rod.union(thread);
            lines = rod.elevation('front', { featureAngle: 25 }).toArray();
            rod.hide();
            drawn = lines.map(l => l.length()).reduce((sum, l) => sum + l, 0);
            joints = lines.filter(l => Math.abs(l.start().x - l.end().x) < 0.01 && Math.abs(l.start().x) < 4).length;
            print(JSON.stringify([['', '', 0, drawn, joints]]));`, false) as any
        // about 40 mm of lines a turn on both kernels: the back would add some 20
        expect(length / turns).toBeGreaterThan(38)
        expect(length / turns).toBeLessThan(44)
        expect(upright).toBe(0)
    }, 240_000) // seconds alone, but a minute next to the other suites
})
