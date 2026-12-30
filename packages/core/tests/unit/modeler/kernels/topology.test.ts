/**
 *  topology() on both kernels: the same model hangs together the same way, whichever made it.
 *  The counting and tracing itself is tested without a kernel in ../topology.test.ts
 */

import { describe, it, expect, beforeAll, beforeEach } from 'vitest'

import { Modeler } from '../../../../src/modeler/Modeler'
import type { Topology } from '../../../../src/modeler/topology/Topology'

type Kernel = 'mesh' | 'brep'
const modelers: Partial<Record<Kernel, any>> = {}

const euler = (t: Topology) => t._.vertexCount - t._.edgeCount + t._.faceCount - (t._.loopCount - t._.faceCount)
const count = (t: Topology) => [t.vertices().length, t.edges().length, t.faces().length]
const angles = (t: Topology) => t.edges().map(e => Math.round(e.angle)).sort((a, b) => a - b)
/** Everything there is to say about a model with straight edges, by the names of its elements */
const drawn = (t: Topology) => ({
    vertices: t.vertices().map(v => `${v.id} ${v.point.map(x => (Math.round(x * 1e4) / 1e4 + 0).toFixed(4)).join()}`),
    edges: t.edges().map(e => `${e.id} ${e.vertices().map(v => v.id).join()} ${e.length.toFixed(3)} ${e.angle.toFixed(2)}`),
    faces: t.faces().map(f => `${f.id} ${f.vertices().map(v => v.id).join()} ${f.holes().length} ${f.area.toFixed(2)}`),
})

beforeAll(async () =>
{
    modelers.mesh = new Modeler('mesh')
    modelers.brep = new Modeler('brep')
    await modelers.mesh.load()
    await modelers.brep.load()
}, 180_000)

const SHAPES: Record<string, (m: any) => any> = {
    'a box': m => m.box(100, 200, 300),
    'an L of a box less a box': m => m.box(200, 200, 100).subtract(m.box(100, 100, 200).move(50, 50, 0)),
    'a box with a smaller one on its side': m => m.box(100).union(m.box(50).move(75, 0, 0)),
    'a box with a square hole through it': m => m.box(200, 200, 50).subtract(m.box(50, 50, 200)),
    'a plate with four square holes': m => [[-100, -50], [100, -50], [-100, 50], [100, 50]].reduce((plate, [x, y]) => plate.subtract(m.box(40, 40, 100).move(x, y, 0)), m.box(400, 200, 10)),
    'two boxes side by side': m => m.collection(m.box(100), m.box(100).move(100, 0, 0)),
    'a rectangle': m => m.plane(100, 50),
    'the outline of a rectangle': m => m.rect(100, 50),
    'a frame of lines': m => m.collection(m.line([0, 0, 0], [0, 0, 300]), m.line([0, 0, 300], [400, 0, 300]), m.line([400, 0, 0], [400, 0, 300])),
}

describe('both kernels', () =>
{
    it.each(Object.keys(SHAPES))('name every vertex, edge and face the same of %s', name =>
    {
        expect(drawn(SHAPES[name](modelers.brep).topology())).toEqual(drawn(SHAPES[name](modelers.mesh).topology()))
    })
})

describe.each(['mesh', 'brep'] as const)('topology() on %s', kernel =>
{
    let m: any
    beforeEach(() => { m = modelers[kernel]; m.reset() })

    it('has topo() as its short name, on shapes and collections', () =>
    {
        expect(count(m.box(10).topo())).toEqual([8, 12, 6])
        expect(count(m.collection(m.box(10)).topo())).toEqual([8, 12, 6])
    })

    it('knows a box: closed, square, and every face next to four others', () =>
    {
        const t = m.box(100, 200, 300).topology()
        expect(t.closed()).toBe(true)
        expect(new Set(angles(t))).toEqual(new Set([90]))
        t.faces().forEach((f: any) => expect(f.neighbours()).toHaveLength(4))
        expect(t.check()).toEqual([])
    })

    it('says which corners are inside corners', () =>
    {
        const t = SHAPES['an L of a box less a box'](m).topology()
        expect(t.edges((e: any) => e.angle < 0)).toHaveLength(1)
        expect(t.edges((e: any) => e.angle < 0)[0].convex).toBe(false)
    })

    it('has the holes of a face, and counts the ones through', () =>
    {
        const t = SHAPES['a plate with four square holes'](m).topology()
        expect(euler(t)).toBe(2 - 2 * 4)
        expect(t.faces((f: any) => f.holes().length === 4)).toHaveLength(2)
        expect(t.faces((f: any) => f.holes().length === 4)[0].area).toBeCloseTo(400 * 200 - 4 * 40 * 40, 1)
        expect(t.faces()).toHaveLength(6 + 16)
    })

    it('knows a round hole: square to the plate, all the way round', () =>
    {
        const t = m.box(200, 200, 10).subtract(m.cylinder(30, 100).move(0, 0, -50)).topology()
        expect(euler(t)).toBe(0)
        const rims = t.faces((f: any) => f.holes().length === 1)
        expect(rims).toHaveLength(2)
        const rim = new Set<any>(rims[0].edges().filter((e: any) => Math.hypot(e.middle[0], e.middle[1]) < 40))
        rim.forEach(e => expect(e.angle).toBeCloseTo(90, 1))
        const round = [...rim].reduce((sum, e) => sum + e.length, 0)
        expect(Math.abs(round / (2 * Math.PI * 30) - 1)).toBeLessThan(kernel === 'brep' ? 1e-6 : 0.01)
    })

    it('reports solids that share an edge, and has them in one graph', () =>
    {
        const t = SHAPES['two boxes side by side'](m).topology()
        expect(t.manifold()).toBe(false)
        expect(t.check().map((i: any) => i.code)).toEqual(['non-manifold'])
        expect(t.graph().components()).toHaveLength(1)
        expect(m.collection(m.box(10), m.box(10).move(50, 0, 0)).topology().graph('faces').components()).toHaveLength(2)
    })

    it('gives back what an element came from', () =>
    {
        const a = m.line([0, 0, 0], [100, 0, 0]), b = m.line([100, 0, 0], [100, 100, 0]), box = m.box(20).move(500, 0, 0)
        const t = m.collection(a, b, box).topology()
        expect(t.edges((e: any) => e.source === a)).toHaveLength(1)
        expect(t.edges((e: any) => e.source === b)[0].direction).toEqual([0, 1, 0])
        expect(t.faces().every((f: any) => f.source === box)).toBe(true)
        expect(t.edges((e: any) => e.loose)).toHaveLength(2)
    })

    it('makes shapes of its elements, of this kernel and not in the scene', () =>
    {
        const t = SHAPES['a box with a square hole through it'](m).topology(), before = m.all().length
        const face = t.faces((f: any) => f.holes().length)[0].shape()
        // by reading it again: area() of a mesh Polygon does not take its holes off
        expect(face.topology().faces()[0].area).toBeCloseTo(200 * 200 - 50 * 50, 1)
        expect(face.topology().faces()[0].holes()).toHaveLength(1)
        const edges = t.edges().shapes()
        expect(edges.length).toBe(24)
        expect(edges.toArray()[0].type).toBe(kernel === 'mesh' ? 'Curve' : 'Edge')
        expect(edges.toArray().reduce((sum: number, e: any) => sum + e.length(), 0)).toBeCloseTo(8 * 200 + 8 * 50 + 8 * 50, 2)
        expect(t.vertices()[0].shape().type).toBe('Vertex')
        expect(m.all().length).toBe(before)
        ;[edges.toArray()[0], face, t.vertices()[0].shape()].forEach(shape => shape.addToScene())
        expect(m.all().length).toBe(before + 3)
        const arc = m.collection(m.arc([0, 0, 0], [50, 50, 0], [100, 0, 0])).topology().edges()[0].shape()
        arc.addToScene()
        expect(m.all().toArray()).toContain(arc)
        expect(() => t.edges('nothing').shapes()).toThrow(/no elements/)
    })

    it('is a snapshot: moving the shape does not move it', () =>
    {
        const box = m.box(100), t = box.topology()
        box.move(1000, 0, 0)
        expect(t.vertices()[0].point).toEqual([-50, -50, -50])
        expect(t.faces()[0].shape().center().toArray()[0]).toBeCloseTo(0)
        expect(box.topology().vertices()[0].x).toBeCloseTo(950)
    })

    it('takes a curved line as one edge, and two with the same ends as two', () =>
    {
        const t = m.collection(m.arc([0, 0, 0], [50, 50, 0], [100, 0, 0]), m.arc([0, 0, 0], [50, -50, 0], [100, 0, 0]), m.line([0, 0, 0], [100, 0, 0])).topology()
        expect(count(t)).toEqual([2, 3, 0])
        const arcs = t.edges((e: any) => e.curved)
        expect(arcs).toHaveLength(2)
        arcs.forEach((e: any) => expect(e.length).toBeCloseTo(50 * Math.PI, 2))
        expect(arcs.map((e: any) => Math.round(e.middle[1])).sort()).toEqual([-50, 50])
        expect(arcs[0].shape().length()).toBeCloseTo(50 * Math.PI, 2)
        expect(t.graph().bridges()).toHaveLength(0)
    })

    it('splits lines only when asked', () =>
    {
        const walls = () => m.collection(m.line([0, 0, 0], [100, 0, 0]), m.line([50, 0, 0], [50, 80, 0]), m.line([20, 40, 0], [80, 40, 0]))
        expect(count(walls().topology())).toEqual([6, 3, 0])
        expect(walls().topology().check().map((i: any) => i.code)).toEqual(['open-junction', 'open-crossing'])
        expect(count(walls().topology({ splitAtJunctions: true }))).toEqual([6, 4, 0])
        const t = walls().topology({ splitAtJunctions: true, splitAtCrossings: true })
        expect(count(t)).toEqual([7, 6, 0])
        expect(t.check()).toEqual([])
    })

    it('finds rooms, also behind a round wall', () =>
    {
        const t = m.collection(m.rect(400, 200), m.line([0, -100, 0], [0, 100, 0]), m.arc([-200, 100, 0], [-300, 0, 0], [-200, -100, 0])).topology({ rooms: true })
        const areas = t.faces().map((f: any) => f.area).sort((a: number, b: number) => a - b)
        expect(areas).toHaveLength(3)
        expect(Math.abs(areas[0] / (Math.PI * 100 * 100 / 2) - 1)).toBeLessThan(0.02)
        expect(areas[1]).toBeCloseTo(40_000, 3)
        expect(areas[2]).toBeCloseTo(40_000, 3)
        expect(t.faces()[0].source).toBeNull()
        expect(t.edges((e: any) => !e.source)).toHaveLength(0)
        expect(t.faces()[0].shape().area()).toBeCloseTo(t.faces()[0].area, 2)
    })

    it('says what it can not do', () =>
    {
        expect(() => m.box(10).topology({ rooms: true })).toThrow(/lines only/)
        expect(() => m.collection(m.line([0, 0, 0], [10, 0, 0]), m.line([0, 0, 0], [0, 10, 0]), m.line([0, 0, 0], [0, 0, 10])).topology({ rooms: true })).toThrow(/not in one plane/)
        expect(() => m.box(10).topology({ splitAtJunction: true })).toThrow(/no option 'splitAtJunction'/)
        expect(() => m.box(10).topology({ tolerance: 0 })).toThrow(/more than 0/)
    })

    it('welds by the tolerance given', () =>
    {
        const open = () => m.collection(m.line([0, 0, 0], [100, 0, 0]), m.line([100.5, 0, 0], [200, 0, 0]))
        expect(open().topology().vertices()).toHaveLength(4)
        expect(open().topology({ tolerance: 1 }).vertices()).toHaveLength(3)
    })
})

describe.each(['mesh', 'brep'] as const)('what meets without sharing, on %s', kernel =>
{
    let m: any
    beforeEach(() => { m = modelers[kernel]; m.reset() })
    const name = (shape: any) => shape?.name?.() ?? null
    const frame = () => m.collection(
        m.line([0, 0, 0], [0, 0, 3000]).name('post'),
        m.line([0, 0, 3000], [4000, 0, 3000]).name('plate'),
        m.line([4000, 0, 0], [4000, 0, 3000]).name('post2'),
        m.line([1000, -500, 3090], [1000, 2000, 3090]).name('rafter'),   // lies on the plate: axes 90 apart
        m.line([3000, 0, 3090], [3000, 2000, 3090]).name('rafter2'),     // ends over the plate
    )

    it('beams that lie on each other do not meet by themselves', () =>
    {
        const t = frame().topology({ splitAtJunctions: true, splitAtCrossings: true })
        expect(t.graph().components()).toHaveLength(3)
        expect(t.edges((e: any) => e.link)).toHaveLength(0)
    })

    it('joinWithin joins them by links, where they are nearest', () =>
    {
        const t = frame().topology({ joinWithin: 100 })
        const links = t.edges((e: any) => e.link)
        expect(links.map((e: any) => [e.start.point, e.end.point, e.length, e.source])).toEqual([
            [[1000, 0, 3000], [1000, 0, 3090], 90, null],
            [[3000, 0, 3000], [3000, 0, 3090], 90, null],
        ])
        expect(t.graph().components()).toHaveLength(1)
        // every line keeps its own direction: the plate is still level and straight
        t.edges((e: any) => name(e.source) === 'plate').forEach((e: any) => expect(e.direction).toEqual([1, 0, 0]))
        expect(t.edges((e: any) => name(e.source) === 'plate')).toHaveLength(3)
        expect(t.edges((e: any) => name(e.source) === 'rafter').map((e: any) => e.length)).toEqual([500, 2000])
        expect(t.edges((e: any) => name(e.source) === 'rafter2')).toHaveLength(1)
    })

    it('what is joined by links is one joint: who goes through and who ends there', () =>
    {
        const t = frame().topology({ joinWithin: 100 })
        const joints = t.graph().components((e: any) => e.link).filter((vs: any) => vs.length > 1).map((vs: any) =>
        {
            const pieces = vs.flatMap((v: any) => v.edges()).filter((e: any) => !e.link).map((e: any) => name(e.source))
            const through = [...new Set(pieces.filter((n: string, i: number) => pieces.indexOf(n) !== i))].sort()
            return { through, ends: [...new Set(pieces)].filter((n: any) => !through.includes(n)) }
        })
        expect(joints).toEqual([{ through: ['plate', 'rafter'], ends: [] }, { through: ['plate'], ends: ['rafter2'] }])
    })

    it('joinWithin has to be a distance, and more than the tolerance', () =>
    {
        expect(() => frame().topology({ joinWithin: 0 })).toThrow(/joinWithin is a distance/)
        expect(() => frame().topology({ joinWithin: 1, tolerance: 2 })).toThrow(/more than the tolerance/)
        // closer than 90 nothing is joined
        expect(frame().topology({ joinWithin: 80 }).edges((e: any) => e.link)).toHaveLength(0)
    })

    it('closes a gap in a drawing of walls: a room more', () =>
    {
        const walls = () => m.collection(m.rect(8000, 4000), m.line([0, -2000, 0], [0, 1950, 0]))
        expect(walls().topology({ rooms: true }).faces()).toHaveLength(1)
        const t = walls().topology({ rooms: true, joinWithin: 100 })
        expect(t.faces().map((f: any) => Math.round(f.area))).toEqual([16e6, 16e6])
        expect(t.edges((e: any) => e.link).map((e: any) => Math.round(e.length))).toEqual([50])
    })

    it('lines on top of each other: the edge is of both', () =>
    {
        const t = m.collection(m.line([0, 0, 0], [500, 0, 0]).name('a'), m.line([250, 0, 0], [900, 0, 0]).name('b')).topology({ splitAtJunctions: true })
        expect(t.edges().map((e: any) => e.sources.map(name))).toEqual([['a'], ['a', 'b'], ['b']])
        expect(t.check().map((i: any) => i.code)).toEqual(['overlap'])
    })

    const plates = () => m.collection(
        m.planeBetween([0, 0, 0], [1000, 600, 0]).name('floor'),
        m.planeBetween([0, 0, 0], [0, 600, 500]).name('side'),           // edge to edge with the floor
        m.planeBetween([0, 0, 250], [1000, 600, 250]).name('shelf'),     // its edge against the side
        m.planeBetween([500, 0, 0], [500, 600, 250]).name('mid'),        // on the floor, under the shelf
        m.planeBetween([200, 600, 0], [800, 600, 500]).name('back'),     // on the edge of the floor, shorter than it
    )
    const joined = (t: any) => Object.fromEntries(t.faces().map((f: any) => [name(f.source), t.graph('faces').reach(f, 1).slice(1).map((g: any) => name(g.source)).sort()]))
    const landings = (t: any) => t.edges((e: any) => e.landsOn().length).map((e: any) => `${e.faces().map((f: any) => name(f.source))} on ${e.landsOn().map((f: any) => name(f.source))} ${Math.round(e.length)}`).sort()

    it('an edge against a face lands on it, also for a part', () =>
    {
        const t = plates().topology()
        expect(landings(t)).toEqual(['mid on back 250', 'mid on floor 600', 'mid on shelf 600', 'shelf on back 1000', 'shelf on side 600'])
        expect(t.faces().map((f: any) => f.vertices().length)).toEqual([4, 4, 4, 4, 4])
        expect(joined(t)).toEqual({ floor: ['mid', 'side'], side: ['floor', 'shelf'], mid: ['back', 'floor', 'shelf'], back: ['mid', 'shelf'], shelf: ['back', 'mid', 'side'] })
        expect(t.check().map((i: any) => i.code)).toEqual(['open-junction', 'open-crossing'])
    })

    it('splitAtJunctions gives faces of different length their shared edges', () =>
    {
        const t = plates().topology({ splitAtJunctions: true })
        const shared = t.edges((e: any) => e.faces().length === 2).map((e: any) => `${e.sources.map(name)} ${Math.round(e.length)} ${Math.round(e.angle)}`)
        expect(shared).toEqual(['floor,side 600 -90', 'floor,back 300 -90', 'floor,back 300 -90'])
        expect(joined(t).floor).toEqual(['back', 'mid', 'side'])
        expect(t.check().map((i: any) => i.code)).toEqual(['open-crossing'])
        // no face is cut and none has moved
        expect(t.faces().map((f: any) => [name(f.source), Math.round(f.area)])).toEqual([['floor', 600000], ['side', 300000], ['mid', 150000], ['back', 300000], ['shelf', 600000]])
    })

    it('with splitAtCrossings as well nothing is left to report, and a landing is the stretch inside', () =>
    {
        const t = plates().topology({ splitAtJunctions: true, splitAtCrossings: true })
        expect(t.check()).toEqual([])
        expect(landings(t)).toEqual(['mid on back 250', 'mid on floor 600', 'mid on shelf 600', 'shelf on back 300', 'shelf on back 300', 'shelf on side 600'])
    })

    it('a box on a bigger box: its foot lands, and the two are one in the graph of faces', () =>
    {
        const two = () => m.collection(m.box(1000, 1000, 100), m.box(200, 200, 300).move(100, 0, 200))
        const t = two().topology()
        expect(t.edges((e: any) => e.landsOn().length)).toHaveLength(4)
        expect(t.graph('faces').components()).toHaveLength(1)
        expect(t.faces((f: any) => f.landings().length).map((f: any) => [Math.round(f.area), f.normal.map(Math.round)])).toEqual([[1e6, [0, 0, 1]]])
        // apart they are two
        const apart = m.collection(m.box(1000, 1000, 100), m.box(200, 200, 300).move(100, 0, 201)).topology()
        expect(apart.graph('faces').components()).toHaveLength(2)
    })

    it('a line that ends on the side of a face is in its outline after splitAtJunctions', () =>
    {
        const model = () => m.collection(m.planeBetween([0, 0, 0], [1000, 600, 0]).name('floor'), m.line([400, 0, 0], [400, 0, 800]).name('post'))
        expect(model().topology().graph().components()).toHaveLength(2)
        const t = model().topology({ splitAtJunctions: true })
        expect(t.graph().components()).toHaveLength(1)
        expect(t.faces()[0].vertices()).toHaveLength(5)
        expect(t.vertices((v: any) => v.valence === 3).map((v: any) => v.point)).toEqual([[400, 0, 0]])
    })
})

describe('the mesh kernel', () =>
{
    it('gives its own facets with merge: false', () =>
    {
        const m = modelers.mesh
        const plate = m.box(200, 200, 50).subtract(m.box(50, 50, 200))
        const t = plate.topology({ merge: false })
        expect(t.faces().length).toBeGreaterThan(10)
        expect(t.closed()).toBe(true)
        expect(plate.topology().faces()).toHaveLength(10)
    })

    it('keeps the facets of a round shape apart, however fine', () =>
    {
        const m = modelers.mesh
        const t = m.sphere(50).topology()
        expect(t.edges((e: any) => e.angle < 0.1)).toHaveLength(0)
        expect(euler(t)).toBe(2)
    })
})

describe('the brep kernel', () =>
{
    it('keeps what it said of every edge when a corner is put in a round face', () =>
    {
        const m = modelers.brep
        m.reset()
        const cylinder = m.cylinder(50, 200)
        const seam = cylinder.topology().edges((e: any) => !e.curved)[0], at = seam.middle
        // a line that ends halfway the seam
        const t = m.collection(cylinder, m.line(at, [at[0] * 3, at[1] * 3, at[2]])).topology({ splitAtJunctions: true })
        expect(count(t)).toEqual([4, 5, 3])
        expect(t.edges((e: any) => e.curved).map((e: any) => Math.round(e.angle))).toEqual([90, 90])
        const pieces = t.edges((e: any) => !e.curved && e.faces().length === 1)
        expect(pieces.map((e: any) => [Math.round(e.length), Math.round(e.angle)])).toEqual([[100, 0], [100, 0]])
        expect(t.graph().components()).toHaveLength(1)
        expect(t.check()).toEqual([])
    })

    it('has the round faces and edges themselves', () =>
    {
        const m = modelers.brep
        const cylinder = m.cylinder(50, 100).topology()
        expect(count(cylinder)).toEqual([2, 3, 3])
        const side = cylinder.faces((f: any) => Number.isNaN(f.planarity))
        expect(side).toHaveLength(1)
        expect(side[0].area).toBeCloseTo(2 * Math.PI * 50 * 100, 2)
        expect(cylinder.edges((e: any) => e.curved).map((e: any) => Math.round(e.angle))).toEqual([90, 90])
        // the seam has the round face on both sides
        const seam = cylinder.edges((e: any) => !e.curved)[0]
        expect(seam.faces()).toHaveLength(1)
        expect(seam.boundary).toBe(false)
        expect(seam.angle).toBeCloseTo(0)
        expect(cylinder.closed()).toBe(true)
    })

    it('goes smoothly over a fillet', () =>
    {
        const t = modelers.brep.box(100).fillet(10).topology()
        expect(euler(t)).toBe(2)
        t.edges().forEach((e: any) => expect(Math.abs(e.angle)).toBeLessThan(0.01))
        expect(t.check()).toEqual([])
    })
})
