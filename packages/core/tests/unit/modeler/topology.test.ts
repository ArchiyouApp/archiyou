/**
 *  The topology on arrays (modeler/topology/), without a kernel: models of which the counts,
 *  angles and weak points are known. What the kernels hand in: kernels/topology.test.ts
 */

import { describe, it, expect } from 'vitest'

import { buildTopology, type TopologyInput } from '../../../src/modeler/topology/build'
import { LinkGraph } from '../../../src/modeler/topology/graph'
import { findMeetings, findNear, planeOf, splitLines, traceRegions } from '../../../src/modeler/topology/planar'
import { Topology } from '../../../src/modeler/topology/Topology'
import { weldPoints } from '../../../src/modeler/topology/weld'
import { faceInput, floorplan, frame, geodesic, hangar, hangarCounts, lineInput, random, shuffled } from '../../fixtures/topology'

const NOTHING = { vertex: () => null, line: () => null, face: () => null, solid: () => null, collection: () => null }
const make = (input: TopologyInput, tolerance = 0.01) => new Topology({ input, tolerance, sources: [], make: NOTHING })
const total = (list: Iterable<number>) => [...list].reduce((sum, n) => sum + n, 0)

describe('welding', () =>
{
    it('takes points within the tolerance together, on either side of a grid line too', () =>
    {
        // 0.8 is a border of the grid, which has cells of eight tolerances
        expect(weldPoints(Float64Array.of(0.75, 0, 0, 0.83, 0, 0), 0.1).count).toBe(1)
        expect(weldPoints(Float64Array.of(0.75, 0, 0, 0.87, 0, 0), 0.1).count).toBe(2)
        expect(weldPoints(Float64Array.of(-0.03, -0.03, 0, 0.03, 0.03, 0), 0.1).count).toBe(1)
    })
})

describe('a geodesic sphere', () =>
{
    it.each([1, 2, 3, 8])('of frequency %i has the counts and valences of one', frequency =>
    {
        const t = make(geodesic(frequency)), n2 = frequency * frequency
        expect([t._.vertexCount, t._.edgeCount, t._.faceCount]).toEqual([10 * n2 + 2, 30 * n2, 20 * n2])
        expect(t.closed()).toBe(true)
        expect(t.manifold()).toBe(true)
        expect(t.check()).toEqual([])
        expect(t.boundary()).toEqual([])
        expect(t.vertices(v => v.valence === 5)).toHaveLength(12)
        expect(t.vertices(v => v.valence !== 5 && v.valence !== 6)).toHaveLength(0)
    })

    it('has the bevels of the dome books: half the angle between the faces', () =>
    {
        make(geodesic(1)).edges().forEach(e => expect(e.angle / 2).toBeCloseTo(20.905, 3))
        const bevels = make(geodesic(3)).edges().map(e => e.angle / 2)
        expect(Math.min(...bevels)).toBeCloseTo(5.679, 3)
        expect(Math.max(...bevels)).toBeCloseTo(7.229, 3)
    })

    it('has the same numbers in whatever order it is listed', () =>
    {
        const a = make(geodesic(4)), b = make(shuffled(geodesic(4), 7))
        const drawn = (t: Topology) => ({
            vertices: t.vertices().map(v => v.point.map(x => x.toFixed(6)).join()),
            edges: t.edges().map(e => e.vertices().map(v => v.id).join()),
            faces: t.faces().map(f => f.vertices().map(v => v.id).join()),
        })
        expect(drawn(b)).toEqual(drawn(a))
    })

    it('cut to a dome has one open side, and its dual is hexagons and pentagons', () =>
    {
        const dome = make(geodesic(3, 3000, (_x, _y, z) => z > 100))
        expect(dome.closed()).toBe(false)
        expect(dome.boundary()).toHaveLength(1)
        expect(dome.boundary()[0].length).toBe(dome.edges(e => e.boundary).length)
        const dual = make(geodesic(3)).dual()
        expect(dual.points).toHaveLength(180)
        expect(dual.faces.filter(f => f.length === 5)).toHaveLength(12)
        expect(dual.faces.filter(f => f.length === 6)).toHaveLength(80)
        // as faces again it is closed and wound alike, so every corner was gone round the same way
        const again = make(faceInput(Float64Array.from(dual.faces.flat().flatMap(i => dual.points[i])), Uint32Array.from(dual.faces, f => f.length)))
        expect(again.closed()).toBe(true)
        expect(again.check().filter(issue => issue.code !== 'not-flat')).toEqual([])
        expect(again.edges(e => !(e.angle > 0))).toHaveLength(0)
    })
})

describe('elements', () =>
{
    const t = make(geodesic(2))

    it('are the same object each time', () =>
    {
        const edge = t.edges()[5]
        expect(edge.start.edges().includes(edge)).toBe(true)
        expect(edge.faces()[0].edges().includes(edge)).toBe(true)
        expect(edge.id).toBe('E6')
    })

    it('know their neighbours', () =>
    {
        const face = t.faces()[0], edge = face.edges()[0]
        expect(face.neighbours()).toHaveLength(3)
        expect(edge.other(edge.start)).toBe(edge.end)
        expect(edge.neighbours()).toHaveLength(edge.start.valence + edge.end.valence - 2)
        expect(edge.start.faces()).toHaveLength(edge.start.valence)
        expect(edge.start.neighbours()).toHaveLength(edge.start.valence)
    })

    it('can be tagged, filtered and mapped', () =>
    {
        const long = Math.max(...t.edges().map(e => e.length))
        const set = t.edges(e => e.length > long - 1).tag('long')
        expect(set.length).toBeGreaterThan(0)
        expect(t.edges('long')).toEqual(set)
        expect(t.edges('short')).toHaveLength(0)
        expect(set[0].tags()).toEqual(['long'])
        expect(typeof set.filter(e => e.index > 0).tag).toBe('function')
        expect(Array.isArray(set.map(e => e.id))).toBe(true)
        expect((set.map(e => e.id) as any).tag).toBeUndefined()
        expect(t.edges().slice(2, 4)).toHaveLength(2)
    })
})

describe('what check() finds', () =>
{
    const square = [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0], up = [0, 0, 0, 10, 0, 0, 10, 0, 10, 0, 0, 10], down = [0, 0, 0, 10, 0, 0, 10, 0, -10, 0, 0, -10]
    const codes = (t: Topology) => t.check().map(issue => issue.code)
    const faces = (...loops: number[][]) => make(faceInput(Float64Array.from(loops.flat()), Uint32Array.from(loops, l => l.length / 3)))

    it('three faces on one edge', () =>
    {
        const t = faces(square, up, down)
        expect(codes(t)).toContain('non-manifold')
        expect(t.manifold()).toBe(false)
        expect(t.check().find(i => i.code === 'non-manifold')!.elements).toHaveLength(1)
    })
    it('faces that are not wound alike', () =>
    {
        expect(codes(faces(square, up))).toEqual(['winding'])
        expect(faces(square, up).edges(e => e.faces().length === 2)[0].angle).toBeNaN()
    })
    it('a face that is not flat, and by how much', () =>
    {
        const t = faces([0, 0, 0, 10, 0, 0, 10, 10, 2, 0, 10, 0])
        expect(codes(t)).toEqual(['not-flat'])
        expect(t.faces()[0].planarity).toBeGreaterThan(0.4)
    })
    it('lines that touch or cross without being joined', () =>
    {
        expect(codes(make(lineInput(Float64Array.of(0, 0, 0, 10, 0, 0, 5, 0, 0, 5, 5, 0))))).toEqual(['open-junction'])
        expect(codes(make(lineInput(Float64Array.of(0, 0, 0, 10, 0, 0, 5, -5, 0, 5, 5, 0))))).toEqual(['open-crossing'])
        // over each other, not across
        expect(codes(make(lineInput(Float64Array.of(0, 0, 0, 10, 0, 0, 5, -5, 1, 5, 5, 1))))).toEqual([])
    })
})

describe('a frame as a graph', () =>
{
    const nx = 3, ny = 2, nz = 2, mast = 5
    const t = make(lineInput(frame(nx, ny, nz, mast))), g = t.graph()

    it('is one piece, that hangs on its mast and its feet without a brace', () =>
    {
        expect(g.components()).toHaveLength(1)
        expect(g.bridges()).toHaveLength(mast + (nx + 1) * ny + 1)
        expect(g.cycles()).toHaveLength(t._.edgeCount - t._.vertexCount + 1)
        g.cycles().forEach(ring => ring.flatMap(e => e.vertices()).forEach(v => expect(ring.filter(e => e.vertices().includes(v))).toHaveLength(2)))
    })

    it('has bridges and cut vertices that really are', () =>
    {
        const pieces = (skipEdge: number, skipVertex: number) =>
        {
            const links = t.edges().filter(e => e.index !== skipEdge && !e.vertices().some(v => v.index === skipVertex)).flatMap(e => e.vertices().map(v => v.index))
            return new LinkGraph(t._.vertexCount, Uint32Array.from(links)).components().count - (skipVertex >= 0 ? 1 : 0)
        }
        const bridges = new Set(g.bridges()), cuts = new Set(g.cutVertices())
        t.edges().forEach(e => expect(pieces(e.index, -1) > 1).toBe(bridges.has(e)))
        t.vertices().forEach(v => expect(pieces(-1, v.index) > 1).toBe(cuts.has(v)))
    })

    it('finds the shortest way, and goes around what is closed', () =>
    {
        const at = (x: number, y: number, z: number) => t.vertices(v => Math.hypot(v.x - x, v.y - y, v.z - z) < 1)[0]
        const top = at(0, 0, 6000), foot = at(0, 0, 0)
        const way = g.path(top, foot)!
        expect(way.length).toBeCloseTo(6000)
        expect(way.nodes.map(v => v.z)).toEqual([6000, 3000, 0])
        expect(way.edges).toHaveLength(2)
        expect(g.path(top, foot, e => way.edges.includes(e) ? Infinity : e.length)!.length).toBeGreaterThan(6000)
        expect(g.path(top, foot, () => Infinity)).toBeNull()
        expect(g.path(top, top)).toMatchObject({ length: 0 })
        expect(() => g.path(top, foot, () => -1)).toThrow(/0 or more/)
    })

    it('goes through it step by step', () =>
    {
        const start = t.vertices()[0]
        expect(g.reach(start, 0)).toEqual([start])
        expect(g.reach(start, 1)).toHaveLength(1 + start.valence)
        expect(g.reach(start)).toHaveLength(t._.vertexCount)
        const depths: number[] = []
        g.walk(start, (v, depth, edge) => { depths.push(depth); expect(edge === null).toBe(v === start); return depth < 2 })
        expect(Math.max(...depths)).toBe(2)
    })

    it('takes no element of another topology or kind', () =>
    {
        expect(() => g.path(t.edges()[0] as any, t.vertices()[0])).toThrow(/graph of vertices/)
        expect(() => g.reach(make(geodesic(1)).vertices()[0])).toThrow(/same topology/)
        expect(() => t.graph('edges' as any)).toThrow(/'vertices' or 'faces'/)
    })

    it('knows two links between the same nodes from one', () =>
    {
        expect(new LinkGraph(2, Uint32Array.of(0, 1)).weakPoints().bridges).toEqual([0])
        expect(new LinkGraph(2, Uint32Array.of(0, 1, 0, 1)).weakPoints().bridges).toEqual([])
        expect(new LinkGraph(2, Uint32Array.of(0, 1, 0, 1)).cycles()).toHaveLength(1)
    })
})

describe('rooms from lines', () =>
{
    /** All steps, as topology({ rooms: true }) takes them */
    const rooms = (coords: Float64Array, tolerance = 0.5) =>
    {
        const { junctions, crossings } = findMeetings(coords, tolerance, { junctions: true, crossings: true })
        const t = buildTopology(lineInput(splitLines(coords, junctions.concat(crossings), tolerance).coords), tolerance)
        return make({ coords: t.xyz, ...traceRegions(t, planeOf(t.xyz, tolerance)!), lines: t.edgeVertices }, tolerance)
    }
    const box = (x: number, y: number, w: number, d = w) => [[x, y, x + w, y], [x + w, y, x + w, y + d], [x + w, y + d, x, y + d], [x, y + d, x, y]]
    const lines = (...list: number[][]) => Float64Array.from(list.flatMap(([a, b, c, d]) => [a, b, 0, c, d, 0]))
    const areas = (t: Topology) => t.faces().map(f => Math.round(f.area)).sort((a, b) => a - b)

    it.each([[1, 0], [2, 0], [50, 0], [50, 33.3], [400, 12.7]])('finds all %i rooms of a plan at %f degrees', (count, degrees) =>
    {
        const t = rooms(floorplan(count, 3, degrees))
        expect(t.faces()).toHaveLength(count)
        expect(total(t.faces().map(f => f.area)) / (count * 4000 * 4000)).toBeCloseTo(1, 6)
        expect(t.faces(f => f.normal[2] < 0.999)).toHaveLength(0)
        expect(t.boundary()).toHaveLength(1)
        expect(t.check()).toEqual([])
    })

    it('knows a room in a room as a hole', () =>
    {
        const t = rooms(lines(...box(0, 0, 100), ...box(40, 40, 20)))
        expect(areas(t)).toEqual([400, 9600])
        expect(t.faces(f => f.area > 1000)[0].holes()).toHaveLength(1)
        expect(t.graph('faces').components()).toHaveLength(1)
    })
    it('puts an island in the smallest room around it', () =>
    {
        expect(areas(rooms(lines(...box(0, 0, 100), ...box(20, 20, 60), ...box(40, 40, 20))))).toEqual([400, 3200, 6400])
    })
    it('takes walls that lie over each other as one', () =>
    {
        // the wall between the two rooms drawn twice, the second one longer
        const t = rooms(lines(...box(0, 0, 100), ...box(100, 20, 50)))
        expect(areas(t)).toEqual([2500, 10000])
        expect(t.edges(e => e.faces().length === 2)).toHaveLength(1)
    })
    it('leaves out walls that end nowhere, but keeps them as edges', () =>
    {
        const t = rooms(lines(...box(0, 0, 100), [50, 0, 50, 40], [100, 100, 130, 130]))
        expect(areas(t)).toEqual([10000])
        expect(t.edges(e => e.loose)).toHaveLength(2)
    })
    it('takes crossing walls apart', () =>
    {
        expect(areas(rooms(lines(...box(0, 0, 100), [50, 0, 50, 100], [0, 30, 100, 30])))).toEqual([1500, 1500, 3500, 3500])
    })
    it('works on a wall as well as on a floor', () =>
    {
        const standing = lines(...box(0, 0, 100), [50, 0, 50, 100]).map((_, i, all) => i % 3 === 1 ? 7 : i % 3 === 2 ? all[i - 1] : all[i])
        expect(areas(rooms(Float64Array.from(standing)))).toEqual([5000, 5000])
    })
    it('finds every meeting that comparing all lines with all lines finds', () =>
    {
        const rnd = random(5)
        // a fine tolerance: a crossing that close to an end is a junction
        const coords = Float64Array.from({ length: 6 * 300 }, (_, i) => i % 3 === 2 ? 0 : rnd() * 1000)
        const found = findMeetings(coords, 1e-7, { crossings: true }).crossings
        const pairs = new Set(Array.from({ length: found.length / 4 }, (_, i) => `${Math.min(found[4 * i], found[4 * i + 2])}-${Math.max(found[4 * i], found[4 * i + 2])}`))
        const side = (a: number, b: number, c: number) => (coords[b] - coords[a]) * (coords[c + 1] - coords[a + 1]) - (coords[b + 1] - coords[a + 1]) * (coords[c] - coords[a])
        const expected = Array.from({ length: 300 }, (_, i) => Array.from({ length: i }, (_, j) => [j, i])).flat().filter(([j, i]) =>
            side(6 * i, 6 * i + 3, 6 * j) * side(6 * i, 6 * i + 3, 6 * j + 3) < 0 && side(6 * j, 6 * j + 3, 6 * i) * side(6 * j, 6 * j + 3, 6 * i + 3) < 0)
        expect(pairs.size).toBe(expected.length)
        expected.forEach(([j, i]) => expect(pairs.has(`${j}-${i}`)).toBe(true))
    })
})

describe('lines that pass each other', () =>
{
    const near = (within: number, ...lines: number[][]) => findNear(Float64Array.from(lines.flat()), 0.01, within)
    const along = [0, 0, 0, 10, 0, 0]

    it('are near where they are closest, each at its own point', () =>
    {
        expect(near(10, along, [5, -5, 9, 5, 5, 9])).toEqual([0, 0.5, 1, 0.5])
        expect(near(5, along, [5, -5, 9, 5, 5, 9])).toEqual([])
    })
    it('are not near when they meet, wherever else they come close', () =>
    {
        expect(near(10, along, [5, -5, 0, 5, 5, 0])).toEqual([])
        expect(near(10, along, [3, 0, 0, 3, 8, 0])).toEqual([])
        expect(near(10, along, [10, 0, 0, 10.5, 8, 0])).toEqual([])
    })
    it('take an end that is closest as the end itself', () =>
    {
        expect(near(3, along, [3, 0, 2, 3, 8, 2])).toEqual([0, 0.3, 1, 0])
        expect(near(3, along, [10.5, 0, 0, 20, 0, 0])).toEqual([0, 1, 1, 0])
        expect(near(3, along, [10.5, 2, 0, 20, 9, 0])).toEqual([0, 1, 1, 0])
    })
    it('alongside each other are near at every end that lies beside the other', () =>
    {
        expect(near(3, along, [2, 1, 0, 6, 1, 0])).toEqual([0, 0.2, 1, 0, 0, 0.6, 1, 1])
        expect(near(3, along, [5, 1, 0, 15, 1, 0])).toEqual([0, 0.5, 1, 0, 0, 1, 1, 0.5])
        expect(near(3, along, [0, 1, 0, 10, 1, 0])).toEqual([0, 0, 1, 0, 0, 1, 1, 1])
        // on top of each other they meet
        expect(near(3, along, [5, 0, 0, 15, 0, 0])).toEqual([])
    })
    it('are found among many as they are two by two', () =>
    {
        const next = random(11), n = 300
        const coords = Float64Array.from({ length: n * 6 }, (_, i) => next() * (i % 3 === 2 ? 10 : 200))
        const key = (m: number[]) => `${m[0]} ${m[1].toFixed(9)} ${m[2]} ${m[3].toFixed(9)}`
        const groups = (list: number[]) => Array.from({ length: list.length / 4 }, (_, i) => list.slice(4 * i, 4 * i + 4))
        const all = groups(findNear(coords, 0.01, 4)).map(key).sort()
        const pairs: string[] = []
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++)
        {
            const two = Float64Array.of(...coords.subarray(6 * i, 6 * i + 6), ...coords.subarray(6 * j, 6 * j + 6))
            groups(findNear(two, 0.01, 4)).forEach(m => pairs.push(key([m[0] ? j : i, m[1], m[2] ? j : i, m[3]])))
        }
        // whichever of the two comes first in a pair
        const either = (list: string[]) => list.map(k => { const [a, s, b, t] = k.split(' '); return +a < +b ? k : `${b} ${t} ${a} ${s}` }).sort()
        expect(all.length).toBeGreaterThan(20)
        expect(either(all)).toEqual(either(pairs))
    })
})

describe('links, and edges of more than one shape', () =>
{
    const SHAPES = ['a', 'b', 'c']
    const of = (input: TopologyInput) => new Topology({ input, tolerance: 0.01, sources: SHAPES, make: NOTHING })
    const lines = (list: number[][], sources: number[], links?: number[]) =>
        of({ ...lineInput(Float64Array.from(list.flat())), lineSources: Int32Array.from(sources), lineLinks: links && Uint8Array.from(links) })

    it('a link is an edge without a source, as long as the two are apart', () =>
    {
        const t = lines([[0, 0, 0, 10, 0, 0], [10, 0, 3, 10, 9, 3], [10, 0, 0, 10, 0, 3]], [0, 1, -1], [0, 0, 1])
        const link = t.edges(e => e.link)
        expect(link).toHaveLength(1)
        expect([link[0].length, link[0].source, link[0].sources, link[0].loose]).toEqual([3, null, [], true])
        expect(t.graph().components()).toHaveLength(1)
        expect(t.check()).toEqual([])
    })
    it('where a line was drawn there is no link', () =>
    {
        const t = lines([[0, 0, 0, 10, 0, 0], [0, 0, 0, 10, 0, 0], [0, 0, 0, 10, 0, 0]], [-1, 0, -1], [1, 0, 1])
        expect(t.edges()).toHaveLength(1)
        expect([t.edges()[0].link, t.edges()[0].source]).toEqual([false, 'a'])
    })
    it('components() can follow some edges only: what is joined by links', () =>
    {
        const t = lines([[0, 0, 0, 10, 0, 0], [10, 0, 3, 10, 9, 3], [10, 0, 0, 10, 0, 3], [10, 9, 3, 20, 9, 3]], [0, 1, -1, 2], [0, 0, 1, 0])
        const joined = t.graph().components(e => e.link).map(vs => vs.length)
        expect(joined.sort()).toEqual([1, 1, 1, 2])
        expect(t.graph().components(e => !e.link)).toHaveLength(2)
    })
    it('lines on top of each other give an edge of both, and check() says so', () =>
    {
        // as they are after splitting: a from 0 to 5, b from 2.5 to 9
        const t = lines([[0, 0, 0, 2.5, 0, 0], [2.5, 0, 0, 5, 0, 0], [2.5, 0, 0, 5, 0, 0], [5, 0, 0, 9, 0, 0], [2.5, 0, 0, 5, 0, 0]], [0, 0, 1, 1, 1])
        expect(t.edges().map(e => e.sources)).toEqual([['a'], ['a', 'b'], ['b']])
        expect(t.edges().map(e => e.source)).toEqual(['a', 'a', 'b'])
        const issues = t.check()
        expect(issues.map(i => i.code)).toEqual(['overlap'])
        expect(issues[0].elements.map(e => e.id)).toEqual(['E2'])
    })
    it('an edge of a line and of faces has the line first, and is no overlap', () =>
    {
        const square = [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0], up = [10, 0, 0, 0, 0, 0, 0, 0, 10, 10, 0, 10]
        const t = of({
            ...faceInput(Float64Array.from([...square, ...up, 0, 0, 0, 10, 0, 0]), Uint32Array.of(4, 4)),
            faceSources: Int32Array.of(0, 1), lines: Uint32Array.of(8, 9), lineSources: Int32Array.of(2),
        })
        const shared = t.edges(e => e.faces().length === 2)[0]
        expect(shared.sources).toEqual(['c', 'a', 'b'])
        expect(t.edges(e => e.sources.length === 1)).toHaveLength(6)
        expect(t.check()).toEqual([])
    })
})

describe('edges that land on a face', () =>
{
    const SHAPES = ['floor', 'wall', 'beam']
    /** A floor of 10 by 10, with a hole of 2 by 2 in its middle if asked, and a wall standing on y = 5
     *  (or as given) from x = a to b */
    const model = (a: number, b: number, options: { hole?: boolean, y?: number, z?: number, beam?: number[] } = {}) =>
    {
        const z = options.z ?? 0, y = options.y ?? 5
        const floor = [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0], hole = [4, 4, 0, 4, 6, 0, 6, 6, 0, 6, 4, 0]
        const wall = [a, y, z, b, y, z, b, y, z + 5, a, y, z + 5]
        const coords = [...floor, ...(options.hole ? hole : []), ...wall, ...(options.beam ?? [])]
        const count = coords.length / 3 - (options.beam ? 2 : 0)
        return new Topology({
            input: {
                coords: Float64Array.from(coords), corners: Uint32Array.from({ length: count }, (_, i) => i),
                loopSizes: Uint32Array.from(options.hole ? [4, 4, 4] : [4, 4]), faceLoops: Uint32Array.from(options.hole ? [2, 1] : [1, 1]),
                faceSources: Int32Array.of(0, 1),
                ...(options.beam ? { lines: Uint32Array.of(count, count + 1), lineSources: Int32Array.of(2) } : {}),
            },
            tolerance: 0.01, sources: SHAPES, make: NOTHING,
        })
    }
    const landed = (t: Topology) => t.edges(e => e.landsOn().length > 0).map(e => `${e.faces().map(f => f.source).join() || e.source} on ${e.landsOn().map(f => f.source).join()}`)

    it('a wall on a floor: its foot lands, the floor is not cut', () =>
    {
        const t = model(2, 8)
        expect(landed(t)).toEqual(['wall on floor'])
        const foot = t.edges(e => e.landsOn().length > 0)[0]
        expect([foot.length, foot.faces().length, foot.boundary]).toEqual([6, 1, true])
        expect(t.faces(f => f.source === 'floor')[0].landings().map(e => e.id)).toEqual([foot.id])
        expect(t.faces(f => f.source === 'wall')[0].landings()).toHaveLength(0)
        expect(t.faces(f => f.source === 'floor')[0].vertices()).toHaveLength(4)
    })
    it('joins the two in the graph of faces, by the edge that lands', () =>
    {
        const t = model(2, 8), [a, b] = t.faces()
        expect(a.neighbours()).toHaveLength(0)
        expect(t.graph('faces').components()).toHaveLength(1)
        expect(t.graph('faces').path(a, b)!.edges.map(e => e.landsOn().length)).toEqual([1])
    })
    it('from side to side, and partly over the side, lands as well', () =>
    {
        expect(landed(model(0, 10))).toEqual(['wall on floor'])
        expect(landed(model(5, 15))).toEqual(['wall on floor'])
    })
    it('on the side of the floor, beside it or above it does not', () =>
    {
        expect(landed(model(2, 8, { y: 0 }))).toEqual([])
        expect(landed(model(0, 10, { y: 10 }))).toEqual([])
        expect(landed(model(10, 15))).toEqual([])
        expect(landed(model(11, 15))).toEqual([])
        expect(landed(model(2, 8, { z: 1 }))).toEqual([])
        expect(landed(model(2, 8, { z: 0.005 }))).toEqual(['wall on floor'])
    })
    it('over a hole does not, across a hole it does', () =>
    {
        expect(landed(model(4.5, 5.5, { hole: true }))).toEqual([])
        expect(landed(model(4, 6, { hole: true }))).toEqual([])
        expect(landed(model(2, 8, { hole: true }))).toEqual(['wall on floor'])
        expect(landed(model(5, 8, { hole: true }))).toEqual(['wall on floor'])
    })
    it('a line on a face lands, a line along its side does not', () =>
    {
        expect(landed(model(11, 15, { beam: [1, 1, 0, 9, 3, 0] }))).toEqual(['beam on floor'])
        expect(landed(model(11, 15, { beam: [0, 0, 0, 10, 0, 0] }))).toEqual([])
        expect(landed(model(11, 15, { beam: [1, 0, 0, 9, 0, 0] }))).toEqual([])
        // through the floor, not on it
        expect(landed(model(11, 15, { beam: [5, 5, -1, 6, 6, 1] }))).toEqual([])
    })
    it('nothing lands in a closed mesh', () =>
    {
        const t = make(geodesic(4))
        expect(t.edges(e => e.landsOn().length > 0)).toHaveLength(0)
        expect(t.graph('faces').components()).toHaveLength(1)
    })
})

/** Held against the slow and simple way to do the same, on small graphs of all kinds */
describe('algorithms on random graphs', () =>
{
    interface Small { n: number, ends: number[], lengths: Float64Array, links: LinkGraph }
    const SMALL: Small[] = Array.from({ length: 60 }, (_, seed) =>
    {
        const next = random(seed + 1), n = 3 + Math.floor(next() * 5), count = Math.floor(next() * 12)
        const ends = Array.from({ length: count }, () => { const a = Math.floor(next() * n); return [a, (a + 1 + Math.floor(next() * (n - 1))) % n] }).flat()
        return { n, ends, lengths: Float64Array.from({ length: count }, () => 1 + Math.floor(next() * 9)), links: new LinkGraph(n, Uint32Array.from(ends)) }
    })
    const across = (g: Small, l: number, v: number) => g.ends[2 * l] === v ? g.ends[2 * l + 1] : g.ends[2 * l]
    const linksOf = (g: Small, v: number) => Array.from(g.lengths.keys()).filter(l => g.ends[2 * l] === v || g.ends[2 * l + 1] === v)
    const pieces = (g: Small, skip: number = 0) =>
    {
        const kept = Array.from(g.lengths.keys()).filter(l => !(skip >> l & 1))
        return new LinkGraph(g.n, Uint32Array.from(kept.flatMap(l => [g.ends[2 * l], g.ends[2 * l + 1]]))).components()
    }
    const bits = (links: number[]) => links.reduce((sum, l) => sum ^ (1 << l), 0)
    /** Every set of links that is one ring, as bits, by trying all sets */
    const allRings = (g: Small) => Array.from({ length: (1 << g.lengths.length) - 1 }, (_, i) => i + 1).filter(set =>
    {
        const links = Array.from(g.lengths.keys()).filter(l => set >> l & 1), at = new Set(links.flatMap(l => [g.ends[2 * l], g.ends[2 * l + 1]]))
        if (links.length !== at.size || ![...at].every(v => linksOf(g, v).filter(l => links.includes(l)).length === 2)) { return false }
        const { of } = pieces(g, ~set)
        return new Set([...at].map(v => of[v])).size === 1
    })
    const size = (set: number) => set.toString(2).replace(/0/g, '').length
    /** The first of each that is not a sum of those before it */
    const independent = (sets: number[]) =>
    {
        const rows: number[] = []
        return sets.filter(set =>
        {
            const left = rows.reduce((x, row) => (x ^ row) < x ? x ^ row : x, set)
            if (left) { rows.push(left); rows.sort((a, b) => b - a) }
            return left !== 0
        })
    }

    it('rings() gives real rings, as many as there are and no shorter set', () =>
    {
        const found = SMALL.map(g =>
        {
            const rings = g.links.rings(), all = allRings(g), known = new Set(all)
            rings.forEach(ring => expect(known.has(bits(ring))).toBe(true))
            // in order around: each link shares a node with the next
            rings.forEach(ring => ring.forEach((l, i) => expect([0, 1].some(k => [0, 1].some(j => g.ends[2 * l + k] === g.ends[2 * ring[(i + 1) % ring.length] + j]))).toBe(true)))
            expect(independent(rings.map(bits))).toHaveLength(rings.length)
            expect(rings).toHaveLength(g.links.cycles().length)
            const best = independent([...all].sort((a, b) => size(a) - size(b)))
            expect(rings.map(ring => ring.length)).toEqual(best.map(size))
            return rings.length
        })
        expect(Math.max(...found)).toBeGreaterThan(4)
    })
    it('rings() counts every piece of a link that is in pieces, wherever its nodes are in the order', () =>
    {
        SMALL.forEach((g, seed) =>
        {
            // every link in 1 to 4 pieces, and all nodes numbered anew
            const next = random(seed + 100), pieces = Array.from(g.lengths, () => 1 + Math.floor(next() * 4))
            const nodeCount = g.n + total(pieces.map(p => p - 1)), place = Array.from({ length: nodeCount }, (_, i) => i).map(i => [next(), i]).sort((a, b) => a[0] - b[0]).map(([, i]) => i)
            let added = g.n
            const whole = pieces.map((p, l) => [g.ends[2 * l], ...Array.from({ length: p - 1 }, () => added++), g.ends[2 * l + 1]])
            const of = pieces.flatMap((p, l) => Array.from({ length: p }, () => l))  // piece -> the link it is of
            const ends = whole.flatMap(nodes => nodes.slice(1).flatMap((node, i) => [place[nodes[i]], place[node]]))
            const rings = new LinkGraph(nodeCount, Uint32Array.from(ends)).rings()

            const known = new Set(allRings(g)), weight = (set: number) => total(pieces.filter((_, l) => set >> l & 1))
            const best = independent([...known].sort((a, b) => weight(a) - weight(b)))
            expect(rings.map(ring => ring.length)).toEqual(best.map(weight))
            const sets = rings.map(ring => bits([...new Set(ring.map(l => of[l]))]))
            sets.forEach((set, i) => { expect(known.has(set)).toBe(true); expect(weight(set)).toBe(rings[i].length) })
            expect(independent(sets)).toHaveLength(rings.length)
            // in order around: every node is where one piece ends and the next begins
            rings.filter(ring => ring.length > 2).forEach(ring => ring.forEach((l, i) =>
            {
                const after = ring[(i + 1) % ring.length]
                expect([ends[2 * l], ends[2 * l + 1]].some(node => node === ends[2 * after] || node === ends[2 * after + 1])).toBe(true)
            }))
        })
    })
    it('distances() are those of trying every link over and over', () =>
    {
        SMALL.filter(g => g.lengths.length).forEach(g =>
        {
            const starts = [0, g.n - 1], far = Array.from({ length: g.n }, (_, v) => starts.includes(v) ? 0 : Infinity)
            for (let i = 0; i < g.n; i++) { g.lengths.forEach((d, l) => { const [a, b] = [g.ends[2 * l], g.ends[2 * l + 1]]; far[a] = Math.min(far[a], far[b] + d); far[b] = Math.min(far[b], far[a] + d) }) }
            const { distance, via } = g.links.distances(starts, g.lengths)
            expect([...distance]).toEqual(far)
            far.forEach((d, v) => { if (d < Infinity) { expect(total(g.links.trace(v, via).links.map(l => g.lengths[l]))).toBe(d) } })
        })
    })
    it('tree() is the lightest set of links that connects as much', () =>
    {
        SMALL.forEach(g =>
        {
            const weight = (set: number) => total([...g.lengths].filter((_, l) => set >> l & 1)), whole = pieces(g).count
            const best = Math.min(...Array.from({ length: 1 << g.lengths.length }, (_, set) => set).filter(set => pieces(g, ~set).count === whole).map(weight))
            const tree = bits(g.links.tree(g.lengths))
            expect(pieces(g, ~tree).count).toBe(whole)
            expect(weight(tree)).toBe(best)
        })
    })
    it('separatePaths() are as many as links have to go to cut the two apart', () =>
    {
        const counts = SMALL.map(g =>
        {
            const from = [0], to = [g.n - 1, 1]
            const joined = (skip: number) => { const { of } = pieces(g, skip); return to.some(v => of[v] === of[0]) }
            const least = Math.min(...Array.from({ length: 1 << g.lengths.length }, (_, set) => set).filter(set => !joined(set)).map(size))
            const ways = g.links.separatePaths(from, to)
            expect(ways).toHaveLength(least)
            expect(new Set(ways.flatMap(w => w.links)).size).toBe(ways.flatMap(w => w.links).length)
            ways.forEach(w =>
            {
                expect(w.nodes[0]).toBe(0)
                expect(to).toContain(w.nodes[w.nodes.length - 1])
                expect(new Set(w.nodes).size).toBe(w.nodes.length)
                w.links.forEach((l, i) => expect(across(g, l, w.nodes[i])).toBe(w.nodes[i + 1]))
            })
            return ways.length
        })
        expect(Math.max(...counts)).toBeGreaterThan(2)
    })
    it('bottleneck() is one of the smallest sets that cut the two apart, the one nearest to the start', () =>
    {
        SMALL.forEach(g =>
        {
            const from = [0], to = [g.n - 1, 1], reached = (skip: number) => { const { of } = pieces(g, skip); return Array.from({ length: g.n }, (_, v) => v).filter(v => of[v] === of[0]) }
            const cuts = Array.from({ length: 1 << g.lengths.length }, (_, set) => set).filter(set => !reached(set).some(v => to.includes(v)))
            const least = Math.min(...cuts.map(size)), smallest = cuts.filter(set => size(set) === least), cut = bits(g.links.bottleneck(from, to))
            expect(smallest).toContain(cut)
            // what is left with the start is part of what any other smallest set leaves
            smallest.forEach(set => expect(reached(set)).toEqual(expect.arrayContaining(reached(cut))))
        })
    })
    it('carry() is what all ways together bring along', () =>
    {
        SMALL.filter(g => g.lengths.length).forEach((g, seed) =>
        {
            const next = random(seed + 200), loads = Float64Array.from({ length: g.n }, () => Math.floor(next() * 10) - 2), { distance, via } = g.links.distances([0, g.n - 1], g.lengths)
            const nodes = new Array(g.n).fill(0), links = new Array(g.lengths.length).fill(0)
            loads.forEach((load, v) =>
            {
                if (distance[v] === Infinity) { return }
                const way = g.links.trace(v, via)
                way.nodes.forEach(i => { nodes[i] += load })
                way.links.forEach(l => { links[l] += load })
            })
            const carried = g.links.carry(loads, distance, via)
            expect([...carried.nodes]).toEqual(nodes)
            expect([...carried.links]).toEqual(links)
        })
    })
    it('a ring of very many links is found too, and a link from a node to itself', () =>
    {
        const n = 500, around = new LinkGraph(n, Uint32Array.from({ length: 2 * n }, (_, i) => ((i + 1) >> 1) % n))
        expect(around.rings().map(r => r.length)).toEqual([n])
        expect(around.rings(100)).toEqual([])
        expect(new LinkGraph(2, Uint32Array.of(0, 0, 0, 1, 0, 1)).rings()).toEqual([[0], [1, 2]])
    })
})

describe('the outline of a frame', () =>
{
    const lines = (...list: number[][]) => make(lineInput(Float64Array.from(list.flatMap(([a, b, c, d]) => [a, b, 0, c, d, 0]))))
    const square = (x: number, y: number, w: number) => [[x, y, x + w, y], [x + w, y, x + w, y + w], [x + w, y + w, x, y + w], [x, y + w, x, y]]
    const corners = (t: Topology, pick?: any) => t.outline(pick).map(ring => ring.corners().map(v => `${v.x},${v.y}`))

    it('goes around it counter-clockwise, along the diagonals and what divides it', () =>
    {
        const t = lines(...square(0, 0, 10), [0, 0, 10, 10], [10, 0, 20, 0], [20, 0, 10, 10])
        expect(corners(t)).toHaveLength(1)
        const ring = corners(t)[0], first = ring.indexOf('0,0')
        expect([...ring.slice(first), ...ring.slice(0, first)]).toEqual(['0,0', '10,0', '20,0', '10,10', '0,10'])
    })
    it('leaves out what sticks out, and what is inside', () =>
    {
        const t = lines(...square(0, 0, 10), [10, 10, 15, 15], [0, 0, 5, 5], ...square(4, 6, 2))
        expect(corners(t).map(ring => ring.length)).toEqual([4])
        expect(lines([0, 0, 10, 0], [10, 0, 10, 10]).outline()).toEqual([])
        expect(lines([0, 0, 10, 0]).outline()).toEqual([])
    })
    it('gives each piece its own, also when a line joins them or they share a corner', () =>
    {
        expect(corners(lines(...square(0, 0, 10), ...square(20, 0, 10))).map(r => r.length)).toEqual([4, 4])
        expect(corners(lines(...square(0, 0, 10), ...square(20, 0, 10), [10, 0, 20, 0])).map(r => r.length)).toEqual([4, 4])
        // three in a row on two lines, the middle one begun first or not
        expect(corners(lines(...square(0, 0, 10), ...square(20, 0, 10), ...square(40, 0, 10), [10, 0, 20, 0], [30, 10, 40, 10])).map(r => r.length)).toEqual([4, 4, 4])
        expect(corners(lines(...square(0, 0, 10), ...square(10, 10, 10))).map(r => r.length)).toEqual([8])
    })
    it('is the open side of the rooms in a floor plan', () =>
    {
        const coords = floorplan(60, 5, 20), { junctions, crossings } = findMeetings(coords, 0.5, { junctions: true, crossings: true })
        const t = buildTopology(lineInput(splitLines(coords, junctions.concat(crossings), 0.5).coords), 0.5)
        const rooms = make({ coords: t.xyz, ...traceRegions(t, planeOf(t.xyz, 0.5)!), lines: t.edgeVertices }, 0.5)
        const ids = (ring: Iterable<any>) => [...ring].map(e => e.id).sort()
        expect(rooms.outline().map(ids)).toEqual(rooms.boundary().map(ids))
    })
    it('says why there is none', () =>
    {
        expect(() => lines(...square(0, 0, 10), [5, -5, 5, 5]).outline()).toThrow(/splitAtJunctions/)
        const cube = make(lineInput(frame(1, 1, 1, 0)))
        expect(() => cube.outline()).toThrow(/not in one plane/)
        // but a side of it has one: column, beam and brace. The other column is a dead end
        expect(cube.outline(e => e.start.y === 0 && e.end.y === 0).map(ring => ring.length)).toEqual([3])
    })
    it('corners() is for edges that follow each other', () =>
    {
        const t = lines(...square(0, 0, 10), [10, 10, 20, 10])
        expect(() => t.edges().corners()).toThrow(/follow each other/)
        expect(() => (t.vertices() as any).corners()).toThrow(/of edges/)
        const way = t.graph().path(t.vertices()[0], t.vertices(v => v.x === 20)[0])!
        expect(way.edges.corners()).toEqual(way.nodes)
        expect(t.edges(e => e.end.x === 20).corners()).toHaveLength(2)
    })
})

describe('a hangar of braced arches', () =>
{
    const RIBS = 11, PANELS = 32, BRACED = 5
    const lines = hangar(RIBS, PANELS, BRACED), tolerance = 0.5
    const found = findMeetings(lines, tolerance, { junctions: true, crossings: true })
    const t = make(lineInput(splitLines(lines, found.junctions.concat(found.crossings), tolerance).coords), tolerance), g = t.graph()
    const counts = hangarCounts(RIBS, PANELS, BRACED)
    const feet = t.vertices(v => v.z < 1), top = t.vertices().reduce((high, v) => v.z > high.z + 1 ? v : high)

    it('has the joints and members that were drawn, and is sound', () =>
    {
        expect([t._.vertexCount, t._.edgeCount]).toEqual([counts.joints, counts.members])
        expect(t.check()).toEqual([])
        expect(g.components()).toHaveLength(1)
        expect(g.bridges()).toHaveLength(0)
        expect(g.cutVertices()).toHaveLength(0)
        expect(feet).toHaveLength(RIBS * 4)
    })
    it('has triangles in its arches and four at every crossing, and rings of four between the arches', () =>
    {
        const rings = g.rings(), sizes = rings.map(r => r.length), braced = counts.crossings / PANELS
        expect(rings).toHaveLength(counts.members - counts.joints + 1)
        expect(sizes.filter(s => s === 3)).toHaveLength(RIBS * 2 * PANELS + counts.crossings * 4)
        expect(sizes.filter(s => s === 4)).toHaveLength((RIBS - 1 - braced) * PANELS)
        expect(sizes.filter(s => s > 4)).toHaveLength(0)
    })
    it('has the two chords and the feet of an arch as its outline', () =>
    {
        const outlines = t.outline(e => Math.abs(e.start.y - 6096) < 1 && Math.abs(e.end.y - 6096) < 1)
        expect(outlines.map(o => o.length)).toEqual([2 * PANELS + 2])
        expect(new Set(outlines[0].corners()).size).toBe(2 * (PANELS + 1))
    })
    it('brings the load of the top down four ways, the shortest along the inner chord', () =>
    {
        const down = g.distances(feet), way = down.path(top)!
        expect(way.length).toBeCloseTo(down.to(top), 6)
        expect(way.length).toBeCloseTo(Math.min(...feet.map(f => g.path(top, f)?.length ?? Infinity)), 6)
        expect(down.unreached()).toHaveLength(0)
        expect(t.vertices(v => down.to(v) > down.to(down.farthest()))).toHaveLength(0)
        const ways = g.separatePaths(top, feet)
        expect(ways).toHaveLength(top.valence)
        // take a member out of every way but one: there is still one, and out of all: none
        const without = (skip: Set<any>) => g.path(top, feet[0], e => skip.has(e) ? Infinity : e.length)
        expect(without(new Set(ways.slice(1).map(w => w.edges[0])))).not.toBeNull()
        expect(without(new Set(ways.map(w => w.edges[0])))).toBeNull()
    })
    it('carries every joint to the ground, and is weakest where its arches are cut through', () =>
    {
        const down = g.distances(feet), loads = down.loads(), total = (list: any[], of: (x: any) => number) => list.reduce((sum, x) => sum + of(x), 0)
        expect(total(feet, v => loads.at(v))).toBe(counts.joints)
        const through = new Map<any, number>()
        t.vertices().forEach(v => down.path(v)!.edges.forEach(e => through.set(e, (through.get(e) ?? 0) + 1)))
        t.edges().forEach(e => expect(loads.through(e)).toBe(through.get(e) ?? 0))
        expect(loads.through(loads.busiest()!)).toBe(Math.max(...through.values()))
        // only the top loaded: what its own way carries
        const one = down.loads(v => v === top ? 5 : 0)
        expect(t.edges(e => one.through(e) === 5)).toHaveLength(down.path(top)!.edges.length)

        const high = t.vertices(v => v.z > 30000), neck = g.bottleneck(high, feet), gone = new Set<any>(neck)
        expect(neck).toHaveLength(g.separatePaths(high, feet).length)
        expect(g.distances(feet, e => gone.has(e) ? Infinity : e.length).unreached()).toEqual(expect.arrayContaining([...high]))
        // from the other side as many, lower down
        const low = g.bottleneck(feet, high)
        expect(low).toHaveLength(neck.length)
        expect(Math.max(...low.map(e => e.end.z))).toBeLessThanOrEqual(Math.max(...neck.map(e => e.end.z)))
    })
    it('says what is wrong with what it is given', () =>
    {
        expect(() => g.bottleneck(top, [top, feet[0]])).toThrow(/both from and to/)
        expect(() => g.distances(feet).loads(() => NaN)).toThrow(/not a number/)
        expect(() => g.distances(feet).loads().through(top as any)).toThrow(/use at\(\)/)
        expect(g.distances(feet).loads(() => 0).busiest()).toBeNull()
    })
})
