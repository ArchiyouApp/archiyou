import { describe, it, expect, beforeAll, vi } from 'vitest'

import { Modeler } from '../../../src/modeler/Modeler'
import type { ArchiyouModules } from '../../../src/types'
import type { PanelBeam, Panel } from '../../../src/make/build/panelize'

/**
 * make.panelize(): beams in the faces of a mesh. Checked against what is known of regular solids, and
 * against a rule that has nothing to do with how the beams are made: inside a convex shape a point
 * belongs to the panel of the face it is nearest to, and is in a beam of it when it is no further from
 * the plane to a neighbour than the beam is thick.
 */

type V = [number, number, number]
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const minus = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (a: V, f: number): V => [a[0] * f, a[1] * f, a[2] * f]
const unit = (a: V): V => scale(a, 1 / Math.hypot(...a))

const PHI = (1 + Math.sqrt(5)) / 2
const signs = (p: V): V[] => [0, 1, 2, 3, 4, 5, 6, 7].map(i => p.map((x, k) => i & (1 << k) ? -x : x) as V)
const turns = ([x, y, z]: V): V[] => [[x, y, z], [y, z, x], [z, x, y]]
const unique = (points: V[]): V[] => points.filter((p, i) => points.findIndex(q => Math.hypot(...minus(p, q)) < 1e-9) === i)

/** The faces around points on a sphere-like shape, seen from outside */
function hull(points: V[]): V[][]
{
    const planes = points.flatMap((a, i) => points.slice(i + 1).flatMap((b, j) => points.slice(i + j + 2).flatMap(c =>
    {
        const n = cross(minus(b, a), minus(c, a))
        if (Math.hypot(...n) < 1e-9) { return [] }
        const normal = scale(unit(n), dot(n, a) < 0 ? -1 : 1), at = dot(normal, a)
        return points.every(p => dot(normal, p) < at + 1e-9) ? [{ normal, at }] : []
    })))
    return planes.filter((p, i) => planes.findIndex(q => dot(p.normal, q.normal) > 1 - 1e-9) === i).map(({ normal, at }) =>
    {
        const on = points.filter(p => Math.abs(dot(normal, p) - at) < 1e-9)
        const x = unit(minus(on[0]!, scale(normal, at))), y = cross(normal, x)
        const turn = (p: V) => Math.atan2(dot(p, y), dot(p, x))
        return on.sort((a, b) => turn(a) - turn(b))
    })
}

const SOLIDS: Record<string, V[][]> = {
    cube: hull(signs([500, 500, 500])),
    icosahedron: hull(unique(turns([0, 1, PHI]).flatMap(signs)).map(p => scale(p, 500))),
    football: hull(unique([[0, 1, 3 * PHI], [1, 2 + PHI, 2 * PHI], [PHI, 2, 2 * PHI + 1]].flatMap(p => turns(p as V)).flatMap(signs)).map(p => scale(p, 300))),
    cuboctahedron: hull(unique(turns([0, 1, 1]).flatMap(signs)).map(p => scale(p, 600))),
}
/** Flat stays flat when stretched, and nothing regular is left of it */
const stretched = (faces: V[][]): V[][] => faces.map(face => face.map(([x, y, z]) => [x * 1.5, y, z * 0.8]))

const inside = (faces: V[][], p: V, slack = 0) => faces.every(face =>
{
    const n = unit(face.slice(2).reduce((sum: V, q, i) => minus(sum, scale(cross(minus(face[i + 1]!, face[0]!), minus(q, face[0]!)), -1)), [0, 0, 0]))
    return dot(n, minus(p, face[0]!)) < slack
})

const modelers: Record<string, Modeler> = {}
beforeAll(async () =>
{
    await Promise.all((['mesh', 'brep'] as const).map(async kernel =>
    {
        const modeler = new Modeler(kernel)
        await modeler.load()
        modeler.setArchiyou({ modeler } as unknown as ArchiyouModules)
        modelers[kernel] = modeler
    }))
}, 180_000)

describe.each(['mesh', 'brep'])('make.panelize on %s', (kernel) =>
{
    const M = (): any => modelers[kernel]
    const mesh = (faces: V[][]) => M().collection(faces.map(face => M().polyline(...face).close().toFace()))
    const panelize = (faces: V[][], options: any): any => M().make.panelize(mesh(faces), options)
    const beamsOf = (frames: any): PanelBeam[] => frames.panels.flatMap((panel: Panel) => panel.beams)
    const around = (x: number) => Math.round(x * 1000) / 1000

    it('runs on the kernel it says', () =>
    {
        const frames = panelize(SOLIDS.cube!, { width: 20, depth: 30 })
        expect(!!frames.beams.first()._kShape).toBe(kernel === 'brep')
    })

    it.each([
        // half the turn between two faces: 180° minus the angle between them
        ['cube', [45], 1, 1],
        ['icosahedron', [20.905], 1, 1],
        ['football', [18.689, 20.905], 2, 3],     // two hexagons, a hexagon and a pentagon
        ['cuboctahedron', [27.368], 2, 2],
    ])('knows the bevels and sorts of a %s', (name, bevels, panels, beams) =>
    {
        const frames = panelize(SOLIDS[name]!, { width: 20, depth: 30 })
        expect([...new Set(beamsOf(frames).map(beam => around(beam.bevel)))].sort()).toEqual(bevels)
        expect(new Set(frames.panels.map((panel: Panel) => panel.type)).size).toBe(panels)
        expect(frames.cutlist).toHaveLength(beams)
        expect(frames.issues).toEqual([])
        expect(frames.beams.length).toBe(beamsOf(frames).length)
    })

    it.each(Object.entries(SOLIDS).flatMap(([name, faces]) => [[name, faces], [`stretched ${name}`, stretched(faces)]] as Array<[string, V[][]]>))(
        'puts the beams of a %s where the rule says', (_, faces) =>
    {
        const WIDTH = 30, DEPTH = 60
        const frames = panelize(faces, { width: WIDTH, depth: DEPTH })
        expect(frames.issues).toEqual([])
        const beams = beamsOf(frames)
        // the solids are the calculated ones
        beams.forEach(beam => expect(Math.abs(beam.shape.volume() - beam.volume)).toBeLessThan(0.01))

        const planes = faces.map(face => unit(cross(minus(face[1]!, face[0]!), minus(face[2]!, face[1]!)))).map((normal, i) => ({ normal, at: dot(normal, faces[i]![0]!) }))
        const next = faces.map((face, i) => faces.flatMap((other, j) => i !== j && face.filter(p => other.some(q => Math.hypot(...minus(p, q)) < 1e-6)).length > 1 ? [j] : []))
        // places just under each face, by a fixed sequence
        const spread = (i: number, base: number): number => { let f = 1, r = 0, k = i; while (k > 0) { f /= base; r += f * (k % base); k = Math.floor(k / base) } return r }
        let hits = 0
        const wrong = Array.from({ length: 3000 }, (_, i) => i + 1).filter(i =>
        {
            const face = faces[i % faces.length]!, c = 1 + i % (face.length - 2), u = Math.sqrt(spread(i, 2)), v = spread(i, 3)
            const { normal } = planes[i % faces.length]!
            const p = face[0]!.map((x, k) => x * (1 - u) + u * (face[c]![k]! * (1 - v) + face[c + 1]![k]! * v) - normal[k]! * spread(i, 5) * DEPTH * 1.2) as V
            const depths = planes.map(plane => plane.at - dot(plane.normal, p))
            const near = depths.indexOf(Math.min(...depths)), deep = depths[near]!
            // how far from the plane to each neighbour
            const sides = next[near]!.map(j => (depths[j]! - deep) / Math.hypot(...minus(planes[j]!.normal, planes[near]!.normal)))
            const others = depths.map((d, j) => j === near ? Infinity : (d - deep) / Math.hypot(...minus(planes[j]!.normal, planes[near]!.normal)))
            if (deep < 0.01 || Math.abs(deep - DEPTH) < 0.01 || Math.min(...others) < 0.01 || sides.some(d => Math.abs(d - WIDTH) < 0.01)) { return false }   // on a border
            const should = deep < DEPTH && Math.min(...sides) < WIDTH ? 1 : 0
            hits += should
            return beams.filter(beam => inside(beam.faces as V[][], p)).length !== should
        })
        expect(wrong).toEqual([])
        expect(hits).toBeGreaterThan(300)
    })

    it('gives the cuts of a beam as angles and as sizes', () =>
    {
        // a square frame with sides that lean 45° is mitred at 45° on the face, and on the side by as much
        // as it leans in
        const [beam] = beamsOf(panelize(SOLIDS.cube!, { width: 30, depth: 60 }))
        const { face, side, lean, stock, outer, length, ends } = beam!
        expect([face, side, lean, outer, length].map(around)).toEqual([42.426, 84.853, 60, 1000, 1000])
        expect(around(stock)).toBe(114.853)                        // what the 30 takes of it on the slant
        expect(ends.map(end => [end.mitre, end.across, end.slope, end.down, end.tilt, end.trim].map(around))).toEqual([0, 1].map(() => [45, 42.426, 35.264, 60, 0, 0]))
    })

    it('makes the beams as deep as the timber allows', () =>
    {
        const frames = panelize(SOLIDS.football!, { width: 38, stock: 120 })
        expect(Math.max(...beamsOf(frames).map(beam => beam.stock))).toBeCloseTo(120, 6)
        expect(frames.depth).toBeCloseTo((120 - 38 * Math.tan(20.905 * Math.PI / 180)) * Math.cos(20.905 * Math.PI / 180), 2)
        expect(() => panelize(SOLIDS.cube!, { width: 38, stock: 30 })).toThrow(/too low/)
    })

    it('keeps the gap between panels, square to where they meet', () =>
    {
        const [a, b] = beamsOf(panelize(SOLIDS.football!, { width: 30, depth: 60, gap: 4 })).reduce((pairs, beam, _, all) =>
            pairs.length ? pairs : [beam, all.find(other => other !== beam && other.edge === beam.edge)!], [] as PanelBeam[])
        const side = [a!.outside[0], a!.outside[1], a!.inside[1]] as V[]
        const n = unit(cross(minus(side[1]!, side[0]!), minus(side[2]!, side[0]!)))
        ;[b!.outside[0], b!.outside[1], b!.inside[0], b!.inside[1]].forEach(p => expect(Math.abs(dot(n, minus(p as V, side[0]!)))).toBeCloseTo(4, 6))
    })

    it('lets a beam run through at every butt corner', () =>
    {
        const frames = panelize([[[0, 0, 0], [1000, 0, 0], [1000, 600, 0], [0, 600, 0]]], { width: 50, depth: 80, corner: 'butt' })
        expect(beamsOf(frames).map(beam => around(beam.length)).sort()).toEqual([550, 550, 950, 950])
        expect(beamsOf(frames).reduce((sum, beam) => sum + beam.volume, 0)).toBeCloseTo((1000 * 600 - 900 * 500) * 80, 3)
        expect(beamsOf(frames).every(beam => beam.ends.every(end => end.mitre === 0 && end.tilt === 0))).toBe(true)
    })

    it.each(['mitre', 'butt'])('goes around an inward corner and a hole (%s)', (corner) =>
    {
        const shape = mesh([[[0, 0, 0], [2000, 0, 0], [2000, 1000, 0], [1000, 1000, 0], [1000, 2000, 0], [0, 2000, 0]]]).first()
        const hole = M().polyline([300, 300, 0], [700, 300, 0], [700, 700, 0], [300, 700, 0]).close().toFace()
        const frames = M().make.panelize(shape.subtract(hole), { width: 50, depth: 80, corner, boards: 10 })
        const beams = beamsOf(frames)
        expect(beams).toHaveLength(10)
        // a strip of 50 within the outline and around the hole
        const strip = (3e6 - (1900 * 900 + 900 * 1000)) + (500 * 500 - 400 * 400)
        expect(beams.reduce((sum, beam) => sum + beam.volume, 0)).toBeCloseTo(strip * 80, 2)
        expect(frames.boards.first().volume()).toBeCloseTo((3e6 - 160000) * 10, 1)
        expect(frames.panels[0].boards[0].volume).toBeCloseTo((3e6 - 160000) * 10, 1)
        expect(frames.panels[0].boards[0]).toMatchObject({ length: 2000, width: 2000, area: 3e6 - 160000 })
        expect(frames.issues).toEqual([])
    })

    it('stands flat on an opening in one plane, or square to its panels', () =>
    {
        const tent: V[][] = [[[0, 0, 0], [2000, 0, 0], [1000, 1000, 1500]], [[2000, 0, 0], [2000, 2000, 0], [1000, 1000, 1500]], [[2000, 2000, 0], [0, 2000, 0], [1000, 1000, 1500]], [[0, 2000, 0], [0, 0, 0], [1000, 1000, 1500]]]
        const low = (frames: any) => Math.min(...beamsOf(frames).flatMap(beam => beam.faces.flat().map(p => p[2])))
        const flat = panelize(tent, { width: 40, depth: 90 }), square = panelize(tent, { width: 40, depth: 90, boundary: 'square' })
        expect(low(flat)).toBeCloseTo(0, 6)
        expect(low(square)).toBeLessThan(-40)
        expect(beamsOf(flat).filter(beam => beam.edge.boundary).map(beam => around(beam.bevel))).toEqual([0, 1, 2, 3].map(() => around(Math.atan2(1000, 1500) * 180 / Math.PI)))
        expect(beamsOf(square).filter(beam => beam.edge.boundary).map(beam => around(beam.bevel) + 0)).toEqual([0, 0, 0, 0])
    })

    it('cuts a valley the other way', () =>
    {
        const gutter: V[][] = [[[0, -1000, 500], [2000, -1000, 500], [2000, 0, 0], [0, 0, 0]], [[0, 0, 0], [2000, 0, 0], [2000, 1000, 500], [0, 1000, 500]]]
        const frames = panelize(gutter, { width: 40, depth: 90 })
        const [a, b] = beamsOf(frames).filter(beam => !beam.edge.boundary)
        expect([a!.bevel, b!.bevel].map(around)).toEqual([-26.565, -26.565])
        // turned over it is a ridge
        const turned = panelize(gutter, { width: 40, depth: 90, flip: true })
        expect(beamsOf(turned).filter(beam => !beam.edge.boundary).map(beam => around(beam.bevel))).toEqual([26.565, 26.565])
        expect(Math.max(...beamsOf(frames).flatMap(beam => beam.inside.map(p => p[2])))).toBeLessThan(500)
        expect(Math.max(...beamsOf(turned).flatMap(beam => beam.inside.map(p => p[2])))).toBeGreaterThan(500)
    })

    it('keeps beams apart on a wavy surface, with its hills, valleys and saddles', () =>
    {
        const N = 9, at = (i: number, j: number): V => [i * 500, j * 500, 900 * Math.sin(i / 2) * Math.cos(j / 2)]
        const steps = Array.from({ length: N }, (_, i) => i)
        const faces = steps.flatMap(i => steps.flatMap(j => [[at(i, j), at(i + 1, j), at(i, j + 1)], [at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]]))
        const frames = panelize(faces, { width: 30, depth: 60, gap: 2, boards: { outside: 10, inside: 8 } })
        expect(frames.issues).toEqual([])
        const beams = beamsOf(frames), solids = [...frames.beams.toArray(), ...frames.boards.toArray()].map((s: any) => ({ s, box: s.bbox() }))
        // with the booleans of the kernel, which panelize() does not use. Those around the middle are enough
        const some = solids.filter(({ box }) => [box.center().x, box.center().y].every(x => x > 1200 && x < 3300))
        const apart = (p: any, q: any) => (['x', 'y', 'z'] as const).some(k => p.box.max()[k] <= q.box.min()[k] + 0.01 || q.box.max()[k] <= p.box.min()[k] + 0.01)
        const clashes = some.flatMap((p, i) => some.slice(i + 1).filter(q => !apart(p, q)).filter(q => Math.abs(p.s.copy().intersection(q.s)?.volume?.() ?? 0) > 1).map(q => `${p.s.name()} ${q.s.name()}`))
        expect(some.length).toBeGreaterThan(80)
        expect(clashes).toEqual([])
        // only tips go: of most beams nothing, of none more than a small part
        const whole = (beam: PanelBeam) => beam.face * 60 * beam.outer
        const gone = beams.filter(beam => beam.ends.some(end => end.trim > 0))
        expect(gone.length).toBeGreaterThan(0)
        expect(Math.max(...beams.flatMap(beam => beam.ends.map(end => end.trim)))).toBeLessThan(60)
        gone.forEach(beam => expect(beam.volume).toBeGreaterThan(whole(beam) * 0.5))
    }, 60_000)

    it('puts boards on both sides that close against each other, or with square edges stay apart', () =>
    {
        const all = (frames: any, side: string) => frames.panels.flatMap((panel: Panel) => panel.boards.filter(board => board.side === side)).reduce((sum: number, board: any) => sum + board.volume, 0)
        const bevel = panelize(SOLIDS.cube!, { width: 40, depth: 60, boards: { outside: 12, inside: 10 } })
        expect(all(bevel, 'outside') / (1024 ** 3 - 1000 ** 3)).toBeCloseTo(1, 9)
        expect(all(bevel, 'inside') / (880 ** 3 - 860 ** 3)).toBeCloseTo(1, 9)
        expect(bevel.boards.toArray().map((s: any) => s.volume()).reduce((a: number, b: number) => a + b, 0)).toBeCloseTo(all(bevel, 'outside') + all(bevel, 'inside'), 0)
        expect(bevel.boardlist).toEqual([
            { board: 'B1', pieces: 6, mirrored: 0, side: 'outside', thickness: 12, length: 1024, width: 1024, corners: 4, bevels: '45', runs: '12' },
            { board: 'B2', pieces: 6, mirrored: 0, side: 'inside', thickness: 10, length: 880, width: 880, corners: 4, bevels: '45', runs: '10' },
        ])
        expect(bevel.boards.toArray().map((s: any) => s.name()).slice(0, 2)).toEqual(['panel1_outside_B1', 'panel1_inside_B2'])

        const square = panelize(SOLIDS.cube!, { width: 40, depth: 60, boards: { outside: 12, inside: 10, edges: 'square' } })
        expect(all(square, 'outside')).toBeCloseTo(6 * 1000 ** 2 * 12, 1)
        expect(all(square, 'inside')).toBeCloseTo(6 * 860 ** 2 * 10, 1)
        expect(square.boardlist.map((row: any) => [row.length, row.bevels, row.runs])).toEqual([[1000, '0', '0'], [860, '0', '0']])
    })

    it('keeps square boards out of each other in a valley', () =>
    {
        const gutter: V[][] = [[[0, -1000, 500], [2000, -1000, 500], [2000, 0, 0], [0, 0, 0]], [[0, 0, 0], [2000, 0, 0], [2000, 1000, 500], [0, 1000, 500]]]
        const wide = (edges: string) => panelize(gutter, { width: 40, depth: 90, gap: 2, boundary: 'square', boards: { outside: 20, edges } }).boardlist.map((row: any) => [row.pieces, row.width, row.bevels, row.runs])
        // each side leans atan(1/2), and the gap is square to the joint
        const slant = Math.hypot(1000, 500), gap = 1 / Math.cos(Math.atan(0.5)), one = (x: number) => Number(x.toFixed(1))
        expect(wide('bevel')).toEqual([[2, one(slant - gap), '0, 26.6', '0, 10']])
        expect(wide('square')).toEqual([[2, one(slant - gap - 10), '0', '0']])
    })

    it('names boards like the panels they are on, and turns square ones over', () =>
    {
        const frames = panelize(stretched(SOLIDS.football!), { width: 30, depth: 60, gap: 2, boards: { outside: 10, inside: 8 } })
        const sorts = (of: (panel: Panel) => string) => [...new Set(frames.panels.map((panel: Panel) => `${panel.type} ${of(panel)}`))]
        const types = new Set(frames.panels.map((panel: Panel) => panel.type)).size
        expect(types).toBeGreaterThan(3)
        ;[0, 1].forEach(i => expect(sorts(panel => panel.boards[i]!.type)).toHaveLength(types))
        expect(frames.boardlist).toHaveLength(2 * types)
        expect(frames.boardlist.reduce((sum: number, row: any) => sum + row.pieces, 0)).toBe(frames.boards.length)

        // the same slanted quad and its mirror image, flat and between slanted sides
        const quad: V[] = [[0, 0, 0], [1000, 0, 0], [1200, 800, 0], [300, 500, 0]]
        const hill = [quad, ...quad.map((p, i) => [p, [p[0] * 1.5 - 300, p[1] * 1.5 - 200, -400], [quad[(i + 1) % 4]![0] * 1.5 - 300, quad[(i + 1) % 4]![1] * 1.5 - 200, -400], quad[(i + 1) % 4]!] as V[]).map(face => [...face])]
        const both = [...hill, ...hill.map(face => face.map(([x, y, z]) => [-x - 2000, y, z] as V).reverse())]
        const top = (edges: string) => M().make.panelize(mesh(both), { width: 40, depth: 60, boards: { outside: 10, edges } }).panels
            .filter((panel: Panel) => panel.face.normal[2] > 0.999).map((panel: Panel) => [panel.boards[0]!.type, panel.boards[0]!.mirrored])
        expect(new Set(top('bevel').map(([type]: any) => type)).size).toBe(1)
        expect(top('bevel').map(([, mirrored]: any) => mirrored).sort()).toEqual([false, true])
        expect(top('square').map(([, mirrored]: any) => mirrored)).toEqual([false, false])
    })

    /** What every divided panel has to keep: no stud in a beam or another stud, every piece fits, nothing lost but the gaps */
    const checkSeams = (frames: any, sheet: [number, number]) => frames.panels.forEach((panel: Panel) =>
    {
        const solids = [...panel.beams, ...panel.studs].map(({ shape, volume }) => ({ shape, volume }))
        solids.slice(panel.beams.length).forEach(({ shape, volume }, i) =>
        {
            expect(volume).toBeGreaterThan(0)
            expect(shape.volume()).toBeCloseTo(volume, 0)
            solids.slice(0, panel.beams.length + i).forEach(other => expect(Math.abs(shape.copy().intersection(other.shape)?.volume?.() ?? 0)).toBeLessThan(1))
        })
        panel.boards.forEach(board =>
        {
            expect(board.length).toBeLessThanOrEqual(Math.max(...sheet) + 0.01)
            expect(board.width).toBeLessThanOrEqual(Math.min(...sheet) + 0.01)
            expect(board.shape.volume() / board.volume).toBeCloseTo(1, 4)
        })
    })
    const amount = (frames: any): number => frames.panels.flatMap((panel: Panel) => panel.boards).reduce((sum: number, board: any) => sum + board.volume, 0)
    const rect = (x: number, y: number): V[] => [[0, 0, 0], [x, 0, 0], [x, y, 0], [0, y, 0]]

    it('divides boards that are larger than a sheet, with a stud behind the seam', () =>
    {
        const sheet: [number, number] = [2500, 1250]
        const one = panelize([rect(2400, 2000)], { width: 40, depth: 90, gap: 2, boards: { outside: 12, inside: 9, sheet } })
        checkSeams(one, sheet)
        // square to the long side: that stud is the shortest
        expect(one.panels[0].studs.map((stud: PanelBeam) => [around(stud.length), stud.edge, stud.type])).toEqual([[1920, null, 'S1']])
        expect(one.boardlist.map((row: any) => [row.side, row.pieces, row.length, row.width])).toEqual([['outside', 2, 2000, 1199], ['inside', 2, 2000, 1199]])
        expect(amount(one)).toBeCloseTo((2400 - 2) * 2000 * (12 + 9), 0)
        expect(one.cutlist.at(-1)).toMatchObject({ beam: 'S1', pieces: 1, length: 1920, stock: 90, bevel: 0, 'mitre 1': 0, 'slope 2': 0 })
        expect(one.studs.toArray().map((s: any) => s.name())).toEqual(['panel1_studS1'])

        // one that fits stays whole
        const small = panelize([rect(2500, 1250)], { width: 40, depth: 90, gap: 2, boards: { outside: 12, sheet } })
        expect([small.panels[0].studs.length, small.boards.length, small.studs.length]).toEqual([0, 1, 0])
    })

    it('has seams two ways in a panel that is larger than a sheet both ways', () =>
    {
        const sheet: [number, number] = [2500, 1250]
        const frames = panelize([rect(5000, 3600)], { width: 40, depth: 90, boards: { outside: 12, sheet } })
        checkSeams(frames, sheet)
        expect(frames.boards.length).toBe(6)            // 2 x 3 of 2500 x 1200
        expect(amount(frames)).toBeCloseTo(5000 * 3600 * 12, 0)
        // the studs of one way run through, the others are in between
        const way = (stud: PanelBeam) => Math.abs(stud.outside[1][0] - stud.outside[0][0]) > 1 ? 'x' : 'y'
        expect(new Set(frames.panels[0].studs.map(way))).toEqual(new Set(['x', 'y']))
    })

    it('divides around inward corners and holes', () =>
    {
        const sheet: [number, number] = [1500, 1000]
        const shape = mesh([[[0, 0, 0], [4000, 0, 0], [4000, 1500, 0], [1700, 1500, 0], [1700, 3000, 0], [0, 3000, 0]]]).first()
        const hole = M().polyline([2200, 400, 0], [3100, 400, 0], [3100, 1000, 0], [2200, 1000, 0]).close().toFace()
        const frames = M().make.panelize(shape.subtract(hole), { width: 40, depth: 80, boards: { outside: 10, sheet } })
        checkSeams(frames, sheet)
        expect(frames.issues).toEqual([])
        // seams that fall together with an edge are moved by 2 micron
        expect(amount(frames) / 10 / (4000 * 1500 + 1700 * 1500 - 900 * 600)).toBeCloseTo(1, 5)
        // small windows that no seam runs through stay holes
        const wide = mesh([rect(3000, 1000)]).first(), window = M().polyline([300, 300, 0], [700, 300, 0], [700, 700, 0], [300, 700, 0]).close().toFace()
        const half = M().make.panelize(wide.subtract(window), { width: 40, depth: 80, boards: { outside: 10, sheet } })
        checkSeams(half, sheet)
        expect(half.panels[0].boards.map((board: any) => board.holes.length).sort()).toEqual([0, 1])
        expect(half.panels[0].studs).toHaveLength(1)
    })

    it('keeps studs within the panel where a hole is close to its edge', () =>
    {
        // the beams around the hole reach over the one along the edge
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const shape = mesh([rect(2004, 1551)]).first(), hole = M().polyline([38, 385, 0], [840, 385, 0], [840, 951, 0], [38, 951, 0]).close().toFace()
        const frames = M().make.panelize(shape.subtract(hole), { width: 45, depth: 95, gap: 2, boards: { outside: 12, inside: 9, sheet: [2500, 1250] } })
        warn.mockRestore()
        expect(frames.issues.map((issue: any) => issue.code)).toEqual(['overlap'])
        const studs: PanelBeam[] = frames.panels[0].studs
        expect(studs.length).toBeGreaterThan(0)
        studs.forEach(stud =>
        {
            stud.faces.flat().forEach(([x, y]) => expect(x > 44.9 && x < 1959.1 && y > 44.9 && y < 1506.1).toBe(true))
            frames.panels[0].beams.forEach((beam: PanelBeam) => expect(Math.abs(stud.shape.copy().intersection(beam.shape)?.volume?.() ?? 0)).toBeLessThan(1))
        })
    })

    it('has a group of studs whenever boards have a sheet, and asks for the boards of a face once', () =>
    {
        const asked: number[] = []
        const t = mesh([rect(1200, 1000), rect(1200, 1000).map(([x, y]) => [x, y + 1000, 0] as V)]).topology()
        const frames = M().make.panelize(t, { width: 40, depth: 80, boards: (face: any) => { asked.push(face.index); return { outside: 12, sheet: [2500, 1250] } } })
        expect(asked.sort()).toEqual([0, 1])
        expect([frames.studs.length, frames.boards.length, frames.panels.flatMap((panel: Panel) => panel.studs).length]).toEqual([0, 2, 0])
        expect(panelize([rect(1200, 1000)], { width: 40, depth: 80, boards: 12 }).studs).toBeUndefined()
    })

    it.each(['football', 'icosahedron', 'cuboctahedron'])('cuts studs to the beams they stand between (%s)', (name) =>
    {
        const sheet: [number, number] = [900, 450]
        const frames = panelize(stretched(SOLIDS[name]!).map(face => face.map(p => scale(p, 1.3))), { width: 30, depth: 60, gap: 2, boards: { outside: 10, inside: 8, sheet } })
        checkSeams(frames, sheet)
        const studs = frames.panels.flatMap((panel: Panel) => panel.studs)
        expect(studs.length).toBeGreaterThan(frames.panels.length / 2)
        expect(frames.cutlist.filter((row: any) => /^S/.test(row.beam)).reduce((sum: number, row: any) => sum + row.pieces, 0)).toBe(studs.length)
        const whole = panelize(stretched(SOLIDS[name]!).map(face => face.map(p => scale(p, 1.3))), { width: 30, depth: 60, gap: 2, boards: { outside: 10, inside: 8 } })
        expect(amount(frames) / amount(whole)).toBeGreaterThan(0.985)
        expect(amount(frames) / amount(whole)).toBeLessThan(1)
    }, 60_000)

    it('can give every face its own boards', () =>
    {
        const t = mesh(SOLIDS.cube!).topology()
        t.faces((face: any) => face.normal[2] > 0.9).tag('roof')
        const frames = M().make.panelize(t, { width: 40, depth: 60, boards: (face: any) => face.tags().includes('roof') ? { outside: 18, inside: 9 } : Math.abs(face.normal[2]) < 0.1 ? 12 : null })
        expect(frames.panels.map((panel: Panel) => panel.boards.map(board => board.thickness).join()).sort()).toEqual(['', '12', '12', '12', '12', '18,9'])
        expect(panelize(SOLIDS.cube!, { width: 40, depth: 60 }).boardlist).toEqual([])
        expect(() => panelize(SOLIDS.cube!, { width: 40, depth: 60, boards: -3 })).toThrow(/boards are a thickness/)
        expect(() => panelize(SOLIDS.cube!, { width: 40, depth: 60, boards: { outside: 9, edges: 'round' } })).toThrow(/edges of boards/)
        expect(() => panelize(SOLIDS.cube!, { width: 40, depth: 60, boards: { outside: 9, sheet: 1250 } })).toThrow(/sheet of boards/)
    })

    it('tells a beam from its mirror image', () =>
    {
        // a slanted quad and the same one in a mirror
        const quad: V[] = [[0, 0, 0], [1000, 0, 0], [1200, 800, 0], [300, 500, 0]]
        const frames = panelize([quad, quad.map(([x, y]) => [-x - 100, y, 0] as V).reverse()], { width: 40, depth: 90 })
        expect(frames.panels.map((panel: Panel) => [panel.type, panel.mirrored]).sort()).toEqual([['A', false], ['A', true]])
        expect(frames.cutlist.map((row: any) => [row.pieces, row.mirrored])).toEqual([0, 1, 2, 3].map(() => [2, 1]))
        expect(frames.beams.toArray().filter((s: any) => /m$/.test(s.name()))).toHaveLength(4)
    })

    it('leaves faces out without a change to the rest', () =>
    {
        // stretched, the tips of beams around a point no longer come together: they are cut off
        const t = mesh(stretched(SOLIDS.icosahedron!)).topology()
        t.faces((_: any, i: number) => i < 3).tag('open')
        const all = M().make.panelize(t, { width: 30, depth: 60 }), some = M().make.panelize(t, { width: 30, depth: 60, skip: 'open' })
        expect([all.panels.length, some.panels.length]).toEqual([20, 17])
        const cuts = (frames: any) => frames.panels.filter((panel: Panel) => panel.face.index >= 3).map((panel: Panel) => panel.beams.map(beam => [beam.outer, beam.volume, ...beam.ends.map(end => end.trim)].map(around)))
        expect(cuts(some)).toEqual(cuts(all))
        expect(Math.max(...beamsOf(all).flatMap(beam => beam.ends.map(end => end.trim)))).toBeGreaterThan(1)
    })

    it('divides equal panels alike, wherever they are in the mesh', () =>
    {
        const frames = panelize(stretched(SOLIDS.icosahedron!).map(face => face.map(p => scale(p, 3))), { width: 38, depth: 90, gap: 2, boards: { outside: 12, sheet: [1250, 1250] } })
        const parts = (panel: Panel) => [...panel.studs, ...panel.boards].map(part => `${part.type}${part.mirrored ? 'm' : ''}`).sort().join(' ')
        const sorts = frames.panels.reduce((all: Map<string, Set<string>>, panel: Panel) =>
        {
            const key = `${panel.type}${panel.mirrored ? 'm' : ''}`
            return all.set(key, (all.get(key) ?? new Set<string>()).add(parts(panel)))
        }, new Map<string, Set<string>>())
        expect(sorts.size).toBeGreaterThan(3)
        expect([...sorts.values()].map((ways: any) => ways.size)).toEqual([...sorts.keys()].map(() => 1))
    })

    it('gives the same lists in metres as in millimetres', () =>
    {
        const lists = (unit: string, f: number) =>
        {
            M().units(unit)
            const frames = panelize(stretched(SOLIDS.icosahedron!).map(face => face.map(p => scale(p, 3 * f))), { width: 38 * f, depth: 90 * f, gap: 2 * f, boards: { outside: 12 * f, sheet: [1250 * f, 1250 * f] } })
            M().units('mm')
            return [frames.cutlist, frames.boardlist]
        }
        const [cuts, boards] = lists('mm', 1), [cutsM, boardsM] = lists('m', 0.001)
        expect(cuts.some((row: any) => /^S/.test(row.beam))).toBe(true)
        const SIZES = /^(length|outer|stock|lean|across|down|trim|thickness|width)/
        const inMm = (rows: any[]) => rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]: [string, any]) =>
            [key, SIZES.test(key) ? Number((value * 1000).toFixed(1)) + 0 : key === 'runs' ? value.split(', ').map((x: string) => Number((Number(x) * 1000).toFixed(1)) + 0).join(', ') : value])))
        expect(inMm(cutsM)).toEqual(cuts)
        expect(inMm(boardsM)).toEqual(boards)
        expect(cutsM[0].length).not.toBe(Number(cutsM[0].length.toFixed(1)))      // more than a decimal of a metre
    })

    it('says where it can not be done', () =>
    {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const small = panelize([...SOLIDS.cube!, ...SOLIDS.cube!.slice(0, 1).map(face => face.map(p => [p[0] * 0.05 + 2000, p[1] * 0.05, p[2] * 0.05] as V))], { width: 40, depth: 60 })
        warn.mockRestore()
        expect(small.panels).toHaveLength(6)
        expect(small.issues.map((issue: any) => [issue.code, issue.faces.length])).toEqual([['small', 1]])
        const [a, b] = SOLIDS.cube!
        expect(() => panelize([a!, [...b!].reverse()], { width: 40, depth: 60 })).toThrow(/opposite directions/)
        // on the mesh kernel a cylinder has flat sides
        const round = () => M().make.panelize(M().cylinder(100, 200), { width: 1, depth: 6 })
        if (kernel === 'brep') { expect(round).toThrow(/not flat/) } else { expect(round().issues).toEqual([]) }
        expect(() => M().make.panelize(M().line([0, 0, 0], [1, 0, 0]), { width: 4, depth: 6 })).toThrow(/no faces/)
        expect(() => panelize(SOLIDS.cube!, { depth: 60 })).toThrow(/needs the width/)
        expect(() => panelize(SOLIDS.cube!, { width: 40, depth: 60, corner: 'lap' })).toThrow(/corner/)
    })
})
