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
