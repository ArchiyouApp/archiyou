import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'

import { Runner } from '../../src/runner/Runner'

/**
 * The examples of make.panelize() (fixtures/scripts/panelize_*.js) over the ends of their parameters:
 * no two parts in the same place, nothing under the ground, and as many panels as there are faces.
 */

type Kernel = 'mesh' | 'brep'

const script = (name: string): string => readFileSync(new URL(`../fixtures/scripts/${name}.js`, import.meta.url), 'utf8')

async function ask<T>(runner: Runner, name: string, probe: string, params: Record<string, unknown>, kernel: Kernel): Promise<T>
{
    const result: any = await runner.execute({
        kernel, params, messages: ['user', 'error'], outputs: ['default/model/glb'],
        script: { name, code: `${script(name)}\nprint('PROBE' + JSON.stringify(${probe}));` },
    } as any)
    expect(result.errors ?? [], `${name} ${JSON.stringify(params)}`).toEqual([])
    const said = result.messages.map((m: any) => String(m.message)).find((m: string) => m.startsWith('PROBE'))
    return JSON.parse(said.slice(5))
}

/** What the beams and boards of a result share, as pairs of names */
const CHECK = `((frames) => {
    const solids = [...frames.beams.toArray(), ...(frames.studs?.toArray() ?? []), ...(frames.boards?.toArray() ?? [])].map(s => ({ s, box: s.bbox() }));
    const apart = (p, q) => ['x', 'y', 'z'].some(k => p.box.max()[k] <= q.box.min()[k] + 0.01 || q.box.max()[k] <= p.box.min()[k] + 0.01);
    return {
        clashes: solids.flatMap((p, i) => solids.slice(i + 1).filter(q => !apart(p, q)).flatMap(q => {
            const shared = p.s.copy().tmp().intersection(q.s);
            return Math.abs(shared?.volume?.() ?? 0) > 1 ? [p.s.name() + ' x ' + q.s.name()] : [];
        })),
        low: Math.min(...solids.map(({ box }) => box.min().z)), issues: frames.issues.length,
        panels: frames.panels.length, beams: frames.beams.length + (frames.studs?.length ?? 0), large: frames.panels.flatMap(p => p.boards).filter(b => b.thickness !== 10 && (b.length > 2500.01 || b.width > 1250.01)).length, boards: frames.boards?.length ?? 0,
        sorts: [new Set(frames.panels.map(p => p.type)).size, frames.cutlist.filter(row => !row.beam.startsWith('S')).length],
        pieces: frames.cutlist.reduce((sum, row) => sum + row.pieces, 0),
        corners: [...new Set(frames.panels.map(p => p.beams.length))].sort(),
        stock: Math.max(...frames.cutlist.map(row => row.stock)), trim: Math.max(...frames.cutlist.flatMap(row => [row['trim 1'], row['trim 2']])),
        valleys: frames.cutlist.filter(row => row.bevel < 0).length,
    };
})`

interface Checked
{
    clashes: string[], low: number, issues: number, panels: number, beams: number, large: number, boards: number
    sorts: [number, number], pieces: number, corners: number[], stock: number, trim: number, valleys: number
}

describe('panelize examples', () =>
{
    let runner: Runner

    beforeAll(async () => { runner = await new Runner().load() })

    it.each<[Kernel, Record<string, unknown>, Partial<Checked>]>([
        // pentagons and hexagons meet three by three: no tips to cut off
        ['mesh', { BOARDS: 'none' }, { panels: 23, boards: 1, sorts: [3, 6], corners: [5, 6], trim: 0 }],
        ['brep', { CORNER: 'butt' }, { panels: 23, boards: 37, corners: [5, 6], trim: 0 }],
        ['mesh', { STRETCH: 1.8, CORNER: 'butt', BOARDS: 'both', EDGES: 'square' }, { panels: 23, trim: 0 }],
        ['mesh', { RADIUS: 6000, STRETCH: 1.5, BOARDS: 'both' }, { panels: 23, corners: [5, 6] }],
        ['mesh', { FREQUENCY: 4, RADIUS: 6000 }, { sorts: [7, 15], corners: [5, 6], trim: 0 }],
        ['mesh', { FACES: 'triangles' }, { panels: 37, sorts: [4, 7], corners: [3] }],
        ['brep', { FACES: 'triangles', STRETCH: 1.3 }, { panels: 37, corners: [3] }],
        ['mesh', { FACES: 'triangles', FREQUENCY: 4, STRETCH: 1.5, BOARDS: 'both' }, { corners: [3] }],
    ])('panelize_dome on %s with %j', async (kernel, params, known) =>
    {
        const dome = await ask<Checked>(runner, 'panelize_dome', `${CHECK}(dome)`, params, kernel)
        expect(dome).toMatchObject({ clashes: [], issues: 0, large: 0, ...known })
        expect(dome.pieces).toBe(dome.beams)
        expect(dome.low).toBeCloseTo(0, 2)
        expect(dome.stock).toBe(120)
        if (params.FACES === 'triangles') { expect(dome.trim).toBeGreaterThan(1) }
    }, 120_000)

    it.each<[Kernel, Record<string, unknown>]>([
        ['mesh', {}], ['brep', {}], ['mesh', { CORNER: 'mitre', BOARDS: 'all' }], ['brep', { ROOF_ANGLE: 50, BOARDS: 'all' }], ['mesh', { ROOF_ANGLE: 20, BEAM_DEPTH: 160, BOARDS: 'all' }],
    ])('panelize_meshes on %s with %j', async (kernel, params) =>
    {
        const { house, canopy, screen } = await ask<Record<string, Checked>>(runner, 'panelize_meshes', `{ house: ${CHECK}(house), canopy: ${CHECK}(canopy), screen: ${CHECK}(screen) }`, params, kernel)
        ;[house, canopy, screen].forEach(frames => expect(frames).toMatchObject({ clashes: [], issues: 0, large: 0 }))
        // the main house has two gables, three pieces of long wall and two roofs; the wing a gable, two walls and two roofs
        expect([house!.panels, canopy!.panels, screen!.panels]).toEqual([12, 30, 5])
        expect(house!.valleys).toBeGreaterThan(0)
        expect(house!.low).toBeCloseTo(0, 2)
        expect(canopy!.corners).toEqual([4])
        expect(screen!.corners).toEqual([4, 8])     // the one with the window has beams around that too
    }, 120_000)
})
