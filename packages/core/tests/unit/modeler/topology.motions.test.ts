/** How a flat frame can move: topology.motions(). Without a kernel, like topology.test.ts */
import { describe, expect, it } from 'vitest'

import { Topology } from '../../../src/modeler/topology/Topology'
import type { TopologyInput } from '../../../src/modeler/topology/build'
import { frame, lineInput, random } from '../../fixtures/topology'

const NOTHING = { vertex: () => null, line: () => null, face: () => null, solid: () => null, collection: () => null }
/** Lines in the plane of x and z, each [x, z, x, z] and what it is a piece of: by itself when left out */
const input = (lines:Array<Array<number>>, of:Array<number> = lines.map((_, i) => i)):TopologyInput =>
    ({ ...lineInput(Float64Array.from(lines.flatMap(([a, b, c, d]) => [a, 0, b, c, 0, d]))), lineSources: Int32Array.from(of) })
const make = (given:TopologyInput) => new Topology({ input: given, tolerance: 1e-7, sources: Array.from({ length: 99 }, (_, i) => i), make: NOTHING })
const motions = (t:Topology) => t.motions(t.vertices(v => v.z < 1e-6))
const count = (lines:Array<Array<number>>, of?:Array<number>) => motions(make(input(lines, of))).length

const PORTAL = [[0, 0, 0, 10], [0, 10, 10, 10], [10, 10, 10, 0]]
const UPPER = [[0, 10, 0, 20], [0, 20, 10, 20], [10, 20, 10, 10]]

describe('motions() of a flat frame', () =>
{
    it('a portal leans, with its top going sideways, and a brace holds it', () =>
    {
        const t = make(input(PORTAL)), [lean, ...more] = motions(t)
        expect(more).toEqual([])
        expect(lean.vertices.map(v => [v.x, v.z])).toEqual([[0, 10], [10, 10]])
        t.vertices().forEach(v => lean.direction(v).forEach((x, k) => expect(x).toBeCloseTo(k === 0 && v.z > 1 ? 1 : 0, 12)))
        expect(count([...PORTAL, [0, 0, 10, 10]])).toBe(0)
        expect(count([...PORTAL, [0, 0, 10, 10], [10, 0, 0, 10]])).toBe(0)
    })
    it('is not told by triangles: braced only above it still leans, and without one it can be stiff', () =>
    {
        const above = make(input([...PORTAL, ...UPPER, [0, 10, 10, 20]])), found = motions(above)
        expect(above.graph().rings().some(ring => ring.length === 3)).toBe(true)
        expect(found).toHaveLength(1)
        expect(found[0].vertices).toHaveLength(4)       // the upper storey goes along
        expect(count([...PORTAL, ...UPPER, [0, 0, 10, 10]])).toBe(1)
        expect(count([...PORTAL, ...UPPER])).toBe(2)
        // three feet, each joined to the same three points in the air: not one triangle
        const none = [[0, 0], [10, 0], [21, 0]].flatMap(([a, b]) => [[2, 9], [11, 12], [18, 7]].map(([c, d]) => [a, b, c, d]))
        expect(make(input(none)).graph().rings().some(ring => ring.length === 3)).toBe(false)
        expect(count(none)).toBe(0)
    })
    it('a line that runs on past a joint is straight there, two that meet are not', () =>
    {
        // a post in two pieces, with an arm on the joint between them, held up by nothing
        const post = [[0, 0, 0, 5], [0, 5, 0, 10]], stay = [0, 10, 4, 0]
        expect(count([...post, stay], [0, 0, 1])).toBe(0)
        expect(count([...post, stay], [0, 1, 2])).toBe(1)       // bends at the joint
        // posts that run through two storeys lean as one: the lower brace holds the upper storey too
        const posts = [[0, 0, 0, 10], [0, 10, 0, 20], [10, 0, 10, 10], [10, 10, 10, 20]], rest = [[0, 10, 10, 10], [0, 20, 10, 20]]
        expect(count([...posts, ...rest], [0, 0, 1, 1, 2, 3])).toBe(1)
        expect(count([...posts, ...rest, [0, 0, 10, 10]], [0, 0, 1, 1, 2, 3, 4])).toBe(0)
    })
    it('a curve in pieces is one member, a line with a sharp corner has a hinge there', () =>
    {
        const arc = Array.from({ length: 12 }, (_, i) => [i, i + 1].flatMap(k => [-10 * Math.cos(k * Math.PI / 12), 10 * Math.sin(k * Math.PI / 12)]))
        expect(count(arc, arc.map(() => 0))).toBe(0)
        expect(count(arc)).toBe(10)                             // twelve bars on hinges: 11 joints less one
        expect(count(PORTAL, [0, 0, 0])).toBe(1)
    })
    it('two lines nailed where they pass each other go together', () =>
    {
        // the plate lies on the posts: links between their ends
        const lines = input([[0, 0, 0, 10], [10, 0, 10, 10], [0, 11, 10, 11], [0, 10, 0, 11], [10, 10, 10, 11]])
        const links = (...of:Array<number>) => ({ ...lines, lineSources: Int32Array.of(0, 1, 2, -1, -1), lineLinks: Uint8Array.from(of) })
        expect(motions(make(links(0, 0, 0, 1, 1)))).toHaveLength(1)
        expect(motions(make(links(0, 0, 0, 0, 0)))).toHaveLength(3)     // as bars they swing by themselves
    })
    it('a drawn face is a plate that stiffens, a bay found between lines is not', () =>
    {
        const bay = { corners: Uint32Array.of(0, 1, 3, 5), loopSizes: Uint32Array.of(4) }
        expect(motions(make({ ...input(PORTAL), ...bay, faceSources: Int32Array.of(50) }))).toHaveLength(0)
        expect(motions(make({ ...input(PORTAL), ...bay }))).toHaveLength(1)
    })
    it('what stands loose moves in three ways, apart from the rest', () =>
    {
        const found = motions(make(input([...PORTAL, [0, 0, 10, 10], [30, 5, 34, 8]])))
        expect(found).toHaveLength(3)
        found.forEach(m => expect(m.vertices.every(v => v.x > 20)).toBe(true))
    })
    it('two walls that lean by themselves are two motions, in the order of their places', () =>
    {
        const found = motions(make(input([...PORTAL, ...PORTAL.map(([a, b, c, d]) => [a + 50, b, c + 50, d])])))
        expect(found.map(m => m.vertices.map(v => v.x))).toEqual([[0, 10], [50, 60]])
    })
    it('works in any plane, and says so when there is none', () =>
    {
        const turned = (x:number, z:number) => [x * 0.6 + 3, x * 0.8 - 7, z]
        const t = make({ ...lineInput(Float64Array.from(PORTAL.flatMap(([a, b, c, d]) => [...turned(a, b), ...turned(c, d)]))), lineSources: Int32Array.of(0, 1, 2) })
        const [lean] = motions(t), way = lean.direction(lean.vertices[0])
        expect(way[0]).toBeCloseTo(0.6, 9); expect(way[1]).toBeCloseTo(0.8, 9); expect(way[2]).toBeCloseTo(0, 9)

        const space = make(lineInput(frame(2, 2, 1))), portal = make(input(PORTAL))
        expect(() => motions(space)).toThrow(/struct module/)
        expect(() => motions(make(input([[0, 0, 0, 10]])))).toThrow(/on one line/)
        expect(() => motions(make(input([...PORTAL, [5, 10, 5, 0]])))).toThrow(/splitAtJunctions/)
        expect(() => portal.motions([])).toThrow(/that are held/)
        expect(() => portal.motions(space.vertices()[0])).toThrow(/of this topology/)
        expect(() => motions(portal)[0].direction(space.vertices()[0])).toThrow(/same topology/)
    })

    it('finds every motion of random frames: as many as a full elimination leaves, and none changes a length', () =>
    {
        const found = Array.from({ length: 150 }, (_, seed) =>
        {
            const next = random(seed + 1), n = 4 + Math.floor(next() * 9), at = Array.from({ length: n }, (_, i) => [i * 3 + next(), i < 2 ? 0 : 1 + 9 * next()])
            const pairs = at.flatMap((_, a) => at.slice(a + 1).map((_, i) => [a, a + 1 + i])).filter(() => next() < 0.45)
            const t = make(input(pairs.map(([a, b]) => [...at[a], ...at[b]])))
            if (!t.vertices(v => v.z < 1e-6).length || t.edges().length < 2) { return -1 }
            const all = motions(t), loose = t.vertices(v => v.z > 1e-6)
            // no edge gets longer
            all.forEach(m => t.edges().forEach(e =>
            {
                const [p, q] = [m.direction(e.start), m.direction(e.end)]
                expect(Math.abs([0, 1, 2].reduce((sum, k) => sum + (q[k] - p[k]) * (e.end.point[k] - e.start.point[k]), 0)) / e.length).toBeLessThan(1e-8)
            }))
            // they do not depend on each other, and there are no more
            const rank = (rows:Array<Array<number>>) =>
            {
                let left = rows, count = 0
                for (;;)
                {
                    const [r, c] = left.reduce<Array<number>>((most, row, i) => row.reduce((m, x, k) => Math.abs(x) > Math.abs(left[m[0]]?.[m[1]] ?? 1e-9) ? [i, k] : m, most), [-1, -1])
                    if (r < 0) { return count }
                    const pivot = left[r]
                    left = left.filter((_, i) => i !== r).map(row => row.map((x, k) => k === c ? 0 : x - row[c] / pivot[c] * pivot[k]))
                    count++
                }
            }
            const bars = t.edges().map(e => loose.flatMap(v => v === e.start || v === e.end ? [0, 2].map(k => (v === e.start ? -1 : 1) * (e.end.point[k] - e.start.point[k]) / e.length) : [0, 0]))
            expect(all).toHaveLength(2 * loose.length - rank(bars))
            expect(rank(all.map(m => loose.flatMap(v => m.direction(v))))).toBe(all.length)
            return all.length
        })
        // some of each kind
        expect(found.filter(x => x === 0).length).toBeGreaterThan(10)
        expect(found.filter(x => x > 1).length).toBeGreaterThan(10)
    })
    it('is quick and sure for a tall wall of many bays', () =>
    {
        const bays = 60, floors = 60, at = (i:number, k:number) => [4 * i, 3 * k]
        const wall = Array.from({ length: floors }, (_, k) => k).flatMap(k => Array.from({ length: bays + 1 }, (_, i) => i)
            .flatMap(i => [[...at(i, k), ...at(i, k + 1)], ...(i < bays ? [[...at(i, k + 1), ...at(i + 1, k + 1)]] : [])]))
        const brace = (floor:number) => [...at(floor % bays, floor), ...at(floor % bays + 1, floor + 1)]
        const start = performance.now()
        expect(count([...wall, ...Array.from({ length: floors }, (_, k) => brace(k))])).toBe(0)
        const [lean, ...more] = motions(make(input([...wall, ...Array.from({ length: floors }, (_, k) => k).filter(k => k !== 20).map(brace)])))
        expect(more).toEqual([])
        expect(Math.min(...lean.vertices.map(v => v.z))).toBeCloseTo(63, 9)       // everything above the floor without one
        expect(lean.vertices).toHaveLength(40 * 61)
        expect(performance.now() - start).toBeLessThan(5000)
    })
})
