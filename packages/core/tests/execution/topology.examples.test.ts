import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'

import { Runner } from '../../src/runner/Runner'

/**
 * The topology examples (fixtures/scripts/topo_*.js) held against numbers worked out here in
 * another way, over the ends of their parameters. That they run at all, and the same on both
 * kernels, is in run.cadscripts and kernel.parity.
 */

type Kernel = 'mesh' | 'brep'

const script = (name: string): string => readFileSync(new URL(`../fixtures/scripts/${name}.js`, import.meta.url), 'utf8')

/** Runs an example and gives what `probe`, an expression on its variables, says */
async function ask<T>(runner: Runner, name: string, probe: string, params: Record<string, unknown> = {}, kernel: Kernel = 'mesh'): Promise<T>
{
    const result: any = await runner.execute({
        kernel, params, messages: ['user', 'error'], outputs: ['default/model/glb'],
        script: { name, code: `${script(name)}\nprint('PROBE' + JSON.stringify(${probe}));` },
    } as any)
    expect(result.errors ?? [], `${name} ${JSON.stringify(params)}`).toEqual([])
    const said = result.messages.map((m: any) => String(m.message)).find((m: string) => m.startsWith('PROBE'))
    return JSON.parse(said.slice(5))
}

/** The solids in the scene that share more than a thousandth of the smaller one, by name */
const CLASHES = `(() => {
    const solids = all().toArray().filter(s => s.type === 'Solid' && s.isVisible?.() !== false).map(s => ({ s, box: s.bbox(), volume: s.volume() }));
    const apart = (p, q) => ['x', 'y', 'z'].some(k => p.box.max()[k] <= q.box.min()[k] + 0.01 || q.box.max()[k] <= p.box.min()[k] + 0.01);
    return solids.flatMap((p, i) => solids.slice(i + 1).filter(q => !apart(p, q)).flatMap(q => {
        const shared = p.s.intersection(q.s);
        const volume = Math.abs(shared?.volume?.() ?? 0);
        shared?.tmp?.();
        return volume > Math.min(p.volume, q.volume) / 1000 ? [p.s.name() + ' x ' + q.s.name()] : [];
    }));
})()`

describe('topology examples', () =>
{
    let runner: Runner

    beforeAll(async () => { runner = await new Runner().load() })

    describe('topo_floorplan', () =>
    {
        const ROOMS = `{
            rooms: rooms.map(r => ({ name: r.name, area: r.area })),
            doors: doors.map(d => d.wall.faces().map(nameOf).sort().join('-')),
            glass: windows.map(w => [w.room.name, w.width]),
            volume: shell.volume(), outline: area(outline), closed: shell.topology().closed(),
            edges: shell.edges().length, topologyEdges: shell.topology().edges().length,
        }`
        interface Plan
        {
            rooms: Array<{ name: string, area: number }>, doors: string[], glass: Array<[string, number]>
            volume: number, outline: number, closed: boolean, edges: number, topologyEdges: number
        }

        it.each(['mesh', 'brep'] as const)('gives the rooms between the walls (%s)', async (kernel) =>
        {
            const plan = await ask<Plan>(runner, 'topo_floorplan', ROOMS, {}, kernel)
            const areas = Object.fromEntries(plan.rooms.map(r => [r.name, r.area]))
            // between the walls: 300 outside and 100 inside, half of it on either side of a line
            expect(areas.living).toBeCloseTo(5.3 * 3.25, 6)
            expect(areas.hall).toBeCloseTo(9.7 * 1.4, 6)
            expect(areas.bathroom).toBeCloseTo(4.3 * 1.35, 6)
            expect(areas.study).toBeCloseTo(2.8 * 2.05, 6)
            // its last wall goes from an inside to an outside wall, 100 thicker on this side
            expect(areas.bedroom2).toBeCloseTo(3.3 * 3.25 - 0.1 * 1.05, 6)
            expect(plan.outline).toBeCloseTo(10300 * 8700 - 3000 * 1200, 3)
        })

        it('takes the rooms and the openings out of the walls, and nothing else', async () =>
        {
            const plan = await ask<Plan>(runner, 'topo_floorplan', ROOMS)
            const floors = plan.rooms.reduce((sum, r) => sum + r.area * 1e6, 0)
            const doors = 930 * 2115 * (300 + 100 * (plan.doors.length - 1))
            const windows = plan.glass.reduce((sum, [, width]) => sum + width * 1400 * 300, 0)
            expect(plan.volume / ((plan.outline - floors) * 2600 - doors - windows)).toBeCloseTo(1, 9)
            expect(plan.closed).toBe(true)
            // no lines across a flat wall: they come out as lines in the drawings
            expect(plan.edges).toBe(plan.topologyEdges)
        })

        it('has the fewest doors that lead to every room, and none where it may not', async () =>
        {
            const { doors } = await ask<Plan>(runner, 'topo_floorplan', ROOMS)
            expect(doors).toEqual(expect.arrayContaining(['bathroom-bedroom1', 'hall']))
            expect(doors).not.toContain('bathroom-living')
            expect(doors).toHaveLength(7)      // six to the rooms beside the hall, one at the front
            expect(new Set(doors).size).toBe(7)
        })

        it.each([
            { WIDTH: 8000, DEPTH: 7500 }, { WIDTH: 15000, DEPTH: 12000 }, { WIDTH: 8000, WALL_OUT: 500, WALL_IN: 200, HALL: 2500 }, { DAYLIGHT: 30, WALL_IN: 70, WALL_OUT: 150 },
        ])('leads to every room at %o', async (params) =>
        {
            const { found, clashes } = await ask<{ found: boolean[], clashes: string[] }>(runner, 'topo_floorplan', `{ found: ways.map(Boolean), clashes: ${CLASHES} }`, params)
            expect(found).toEqual(Array(7).fill(true))
            expect(clashes).toEqual([])
        })
    })

    describe('topo_dome', () =>
    {
        // a sphere of 20 n² triangles cut at the ground, less the entrance
        it.each([[1, 14], [2, 37], [4, 148]])('%iV: beams that fit, without a clash', async (FREQUENCY, panels) =>
        {
            const dome = await ask<{ panels: number, beams: number, kinds: number, bevels: number[], turns: number[], clashes: string[] }>(runner, 'topo_dome', `{
                panels: panels.length, beams: beams.length, kinds: new Set(beams.map(b => b.key)).size,
                bevels: beams.filter(b => !b.edge.boundary).map(b => b.bevel), turns: beams.filter(b => !b.edge.boundary).map(b => b.edge.angle), clashes: ${CLASHES} }`, { FREQUENCY })
            expect(dome.beams).toBe(3 * dome.panels)
            expect(dome.panels).toBe(panels)
            // half the turn between two panels for either of them
            dome.bevels.forEach((bevel, i) => expect(Math.abs(bevel - dome.turns[i] / 2)).toBeLessThan(0.051))
            expect(dome.clashes).toEqual([])
            if (FREQUENCY === 1)
            {
                expect(dome.kinds).toBe(1)
                expect(dome.turns[0]).toBeCloseTo(180 - Math.acos(-Math.sqrt(5) / 3) * 180 / Math.PI, 6)    // an icosahedron
            }
        })
    })
})
