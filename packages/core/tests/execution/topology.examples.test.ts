import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'

import { Runner } from '../../src/runner/Runner'
import { hangarCounts } from '../fixtures/topology'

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

    describe('topo_frame', () =>
    {
        const WALL = `{
            timber: timber.map(m => ({ length: m.length, notched: notched.includes(m.member) })), corners: contour.length, sheathed,
            bays: bays.map(b => b.width * b.height), brace: board && board.length, leans: leans.map(m => m.vertices.map(v => m.direction(v))), rafters: rafters.length, ways: ways.map(w => w.nodes[0].z),
            volumes: all().toArray().filter(s => s.type === 'Solid').map(s => [s.name(), s.volume()]), clashes: ${CLASHES} }`
        interface Wall
        {
            timber: Array<{ length: number, notched: boolean }>, corners: number, sheathed: number, bays: number[], brace: number | null
            leans: number[][][], rafters: number, ways: number[], volumes: Array<[string, number]>, clashes: string[]
        }
        const total = (list: number[]): number => list.reduce((sum, x) => sum + x, 0)

        it.each([
            ['mesh', {}], ['brep', {}], ['mesh', { GRID: 400 }], ['mesh', { WIDTH: 5400, BRACE: false }],
            ['mesh', { WIDTH: 5400, HEIGHT: 3200, GRID: 400 }], ['mesh', { WIDTH: 9000, HEIGHT: 2400 }],
        ] as Array<[Kernel, Record<string, number | boolean>]>)('the timber and the bays fill the wall (%s, %o)', async (kernel, params) =>
        {
            const wall = await ask<Wall>(runner, 'topo_frame', WALL, params, kernel)
            const { WIDTH = 6600, HEIGHT = 2700, BRACE = true } = params as { WIDTH?: number, HEIGHT?: number, BRACE?: boolean }
            const front = WIDTH * HEIGHT - 900 * 2100                       // less the door
            expect(38 * total(wall.timber.map(m => m.length)) + total(wall.bays)).toBeCloseTo(front, 3)
            // the contour goes around the door, and the sheathing is as large, less the window
            expect(wall.corners).toBe(8)
            expect(wall.sheathed).toBeCloseTo(front - 1200 * 1200, 3)
            const volume = (kind: string): number => total(wall.volumes.filter(([name]) => name.startsWith(kind)).map(([, v]) => v))
            expect(volume('sheathing') / (12 * (front - 1200 * 1200))).toBeCloseTo(1, 6)
            // the brace is let in: what it takes in is taken out of the timber, and nothing more
            expect(wall.clashes).toEqual([])
            if (BRACE) { expect(volume('brace')).toBeGreaterThan(0) }
            else { expect(wall.timber.some(m => m.notched)).toBe(false) }
            // without the brace it goes one way: sideways
            expect(wall.leans).toHaveLength(BRACE ? 0 : 1)
            wall.leans.flat().forEach(([, y, z]) => { expect(y).toBeCloseTo(0, 6); expect(z).toBeCloseTo(0, 6) })
            // every rafter stands on the bottom plate: a way begins at the ground
            expect(wall.ways).toHaveLength(wall.rafters)
            wall.ways.forEach(z => expect(z).toBeCloseTo(19, 6))
        })
    })

    describe('topo_rigidity', () =>
    {
        it.each([['mesh', {}], ['brep', {}], ['mesh', { WIDTH: 5000, HEIGHT: 2000 }], ['mesh', { WIDTH: 2000, HEIGHT: 4000 }]] as Array<[Kernel, Record<string, number>]>)(
            'three frames move and three do not, whatever their triangles (%s, %o)', async (kernel, params) =>
        {
            const tested = await ask<Array<{ triangles: number, ways: number[][][] }>>(runner, 'topo_rigidity',
                'tested.map(f => ({ triangles: f.triangles, ways: f.motions.map(m => m.vertices.map(v => [v.z, ...m.direction(v)])) }))', params, kernel)
            const { HEIGHT = 2700 } = params
            expect(tested.map(f => f.triangles)).toEqual([0, 1, 2, 1, 1, 0])
            // how high the joints are that go along, and all of them go straight sideways
            expect(tested.map(f => f.ways.map(way => way.map(([z]) => Math.round(z / HEIGHT)))))
                .toEqual([[[1, 1]], [], [[1, 1, 2, 2]], [[2, 2]], [], []])
            tested.flatMap(f => f.ways.flat()).forEach(([, x, y, z]) => { expect(x).toBeCloseTo(1, 6); expect(y).toBeCloseTo(0, 6); expect(z).toBeCloseTo(0, 6) })
        })
    })

    describe('topo_hangar', () =>
    {
        const HANGAR = `{
            joints: t.vertices().length, members: t.edges().length, issues: t.check().length, pieces: g.components().length, rings: rings.map(r => r.length),
            contour: contour.map(r => r.length), ways: ways.length, loose: loose.length, weak: weak.length, neck: neck.length, valence: top.valence,
            short: t.vertices().filter(v => down.to(v) < v.z - 1).length, grounded: g.components().filter(c => c.some(v => v.z < 1)).map(c => c.length) }`
        interface Hangar
        {
            joints: number, members: number, issues: number, pieces: number, rings: number[], contour: number[], ways: number
            loose: number, weak: number, neck: number, valence: number, short: number, grounded: number[]
        }

        it.each([
            ['mesh', { ARCHES: 11, PANELS: 32, BRACED: 5 }], ['brep', { ARCHES: 11, PANELS: 32, BRACED: 5 }],
            ['mesh', { ARCHES: 2, PANELS: 8, BRACED: 1 }], ['mesh', { ARCHES: 51, PANELS: 32, BRACED: 5 }],
        ] as Array<[Kernel, { ARCHES: number, PANELS: number, BRACED: number }]>)('is one sound frame (%s, %o)', async (kernel, params) =>
        {
            const hangar = await ask<Hangar>(runner, 'topo_hangar', HANGAR, params, kernel)
            const { joints, members } = hangarCounts(params.ARCHES, params.PANELS, params.BRACED)
            expect(hangar).toMatchObject({ joints, members, issues: 0, pieces: 1, loose: 0, weak: 0, short: 0 })
            // Euler: as many rings as members more than a tree of them has
            expect(hangar.rings).toHaveLength(members - joints + 1)
            // squares only between arches without wind bracing
            expect(Math.max(...hangar.rings)).toBe(params.BRACED === 1 ? 3 : 4)
            expect(hangar.contour).toEqual([2 * params.PANELS + 2])     // two chords and two feet
            expect(hangar.ways).toBe(hangar.valence)                   // nothing narrower than the top itself
            // on both sides of an arch two chords and a web, and of every braced bay two braces
            expect(hangar.neck).toBe(6 * params.ARCHES + 4 * Math.ceil((params.ARCHES - 1) / params.BRACED))
        })

        it.each([10, 30, 60])('says what falls when %i%% of the members fail', async (FAILED) =>
        {
            const hangar = await ask<Hangar>(runner, 'topo_hangar', HANGAR, { FAILED })
            expect(hangar.rings).toHaveLength(hangar.members - hangar.joints + hangar.pieces)
            expect(hangar.joints - hangar.loose).toBe(hangar.grounded.reduce((sum, n) => sum + n, 0))
            expect(hangar.weak).toBeGreaterThan(0)
            expect(hangar.short).toBe(0)
        })
    })
})
