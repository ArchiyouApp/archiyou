/**
 * Topology.ts — what `shape.topology()` gives: vertices, edges and faces that know each other.
 *
 *   t = dome.topology()
 *   t.edges(e => e.angle > 5).tag('ridge')
 *   t.graph('faces').path(a, b)
 *
 * The data is in flat arrays (build.ts). What a script holds are light handles on them, made once
 * and kept, so the same edge is always the same object. It is a snapshot: the shape can move on
 * or be cut afterwards, the topology stays as the shape was.
 */

import { buildTopology, type CurveInfo, type FaceInfo, type TopologyArrays, type TopologyInput } from './build'
import { edgeAngles, edgeLengths, faceMeasures, nextCorner, previousCorner, type FaceMeasures } from './measure'
import { LinkGraph } from './graph'
import { findLandings, type Landings } from './landing'
import { findMeetings } from './planar'

export type Point3 = [number, number, number]

export interface TopologyIssue
{
    /** 'open-junction', 'open-crossing', 'overlap', 'non-manifold', 'winding', 'not-flat', or of the reading: 'skipped' */
    code: string
    message: string
    /** The elements it is about */
    elements: Array<TopologyElement>
}

/** How a kernel makes a shape of an element again */
export interface ShapeMakers
{
    vertex: (point: Point3) => any
    line: (from: Point3, to: Point3) => any
    face: (outer: Point3[], holes: Point3[][]) => any
    collection: (shapes: any[]) => any
}

export interface TopologyData
{
    input: TopologyInput
    tolerance: number
    /** The shapes that elements refer to as their source */
    sources: any[]
    make: ShapeMakers
    /** What the shapes belong to, so that new ones can be added to its scene */
    modeler?: any
    /** What was noticed while reading the shapes */
    notes?: TopologyIssue[]
}

type Kind = 'vertex' | 'edge' | 'face'
type Pick<T> = ((element: T, index: number) => unknown) | string

const point = (a: Float64Array, i: number): Point3 => [a[3 * i], a[3 * i + 1], a[3 * i + 2]]

//// SETS ////

/** Some elements of a topology: an array, with a few things to do to all of them at once */
export class TopologySet<T extends TopologyElement> extends Array<T>
{
    /** map() gives a plain array: what comes out are no elements any more */
    static override get [Symbol.species]() { return Array }

    override filter(keep: (element: T, index: number, all: T[]) => unknown): TopologySet<T>
    {
        return setOf(super.filter(keep as any) as T[])
    }

    /** Give them all a name, to find them by later: `t.edges('ridge')` */
    tag(name: string): this
    {
        this.forEach(element => element.tag(name))
        return this
    }

    /** All of them as new shapes, in one collection */
    shapes(): any
    {
        if (!this.length) { throw new Error('topology: there are no elements here to make shapes of') }
        return this[0].topology.shapesOf(this)
    }
}

function setOf<T extends TopologyElement>(elements: Iterable<T>): TopologySet<T>
{
    const set = new TopologySet<T>()
    for (const element of elements) { set.push(element) }
    return set
}

//// ELEMENTS ////

export abstract class TopologyElement
{
    abstract readonly kind: Kind
    constructor(readonly topology: Topology, readonly index: number) {}

    /** 'V1', 'E1', 'F1', …: by its place in the model, so the same after every run that gives the
     *  same model, and in both kernels */
    get id(): string { return `${this.kind[0].toUpperCase()}${this.index + 1}` }

    /** Give it a name. An element can have several */
    tag(name: string): this
    {
        this.topology._tag(this.kind, name, this.index)
        return this
    }

    /** The names it has */
    tags(): string[] { return this.topology._tagsOf(this.kind, this.index) }

    /** This element as a new shape */
    abstract shape(): any

    toString(): string { return this.id }
}

export class TopologyVertex extends TopologyElement
{
    readonly kind = 'vertex'

    get point(): Point3 { return point(this.topology._.xyz, this.index) }
    get x(): number { return this.topology._.xyz[3 * this.index] }
    get y(): number { return this.topology._.xyz[3 * this.index + 1] }
    get z(): number { return this.topology._.xyz[3 * this.index + 2] }

    /** How many edges come together here */
    get valence(): number { return this.topology._.vertexEdgeStart[this.index + 1] - this.topology._.vertexEdgeStart[this.index] }

    edges(): TopologySet<TopologyEdge>
    {
        const { vertexEdges, vertexEdgeStart } = this.topology._
        return this.topology._edges(vertexEdges.subarray(vertexEdgeStart[this.index], vertexEdgeStart[this.index + 1]))
    }

    faces(): TopologySet<TopologyFace>
    {
        return this.topology._faces(new Set(this.edges().flatMap(e => e.faces().map(f => f.index))))
    }

    /** The vertices one edge away */
    neighbours(): TopologySet<TopologyVertex>
    {
        return this.topology._vertices(new Set(this.edges().map(e => e.other(this).index).filter(i => i !== this.index)))
    }

    shape(): any { return this.topology._shape(make => make.vertex(this.point)) }
}

export class TopologyEdge extends TopologyElement
{
    readonly kind = 'edge'

    get start(): TopologyVertex { return this.topology._vertex(this.topology._.edgeVertices[2 * this.index]) }
    get end(): TopologyVertex { return this.topology._vertex(this.topology._.edgeVertices[2 * this.index + 1]) }
    get length(): number { return this.topology._lengths()[this.index] }
    get curved(): boolean { return this.topology._.edgeMiddle[this.index] >= 0 }

    /** The point halfway along it */
    get middle(): Point3
    {
        const { edgeMiddle, middles } = this.topology._
        if (this.curved) { return point(middles, edgeMiddle[this.index]) }
        const a = this.start.point, b = this.end.point
        return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
    }

    /** From start to end, one long. Zero for a full circle */
    get direction(): Point3
    {
        const a = this.start.point, b = this.end.point
        const d: Point3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], size = Math.hypot(...d) || 1
        return [d[0] / size, d[1] / size, d[2] / size]
    }

    /** The turn between its two faces in degrees: 0 when they are in one plane, positive on an
     *  outside corner (90 on a box), negative on an inside corner. NaN when it has not two faces */
    get angle(): number { return this.topology._angles()[this.index] }
    get convex(): boolean { return this.angle > 0 }

    /** Whether it has a face on one side only */
    get boundary(): boolean { return this._cornerCount() === 1 }

    /** Whether it has no face at all, like a beam in a frame */
    get loose(): boolean { return this._cornerCount() === 0 }

    /** Whether it was not drawn, but put between two lines that pass each other: see the option
     *  `joinWithin`. It has no source and its length is how far the two are apart */
    get link(): boolean { return this.topology._.edgeLink[this.index] === 1 }

    /** The shape it came from: the line that was drawn, or else that of its (first) face */
    get source(): any { return this.topology._source(this.topology._.edgeSource[this.index]) }

    /** Every shape it is of: the lines that were drawn there, then the shapes of its faces. More than
     *  one line where lines lie on top of each other */
    get sources(): any[]
    {
        const { edgeSources, edgeSourceStart } = this.topology._
        return Array.from(edgeSources.subarray(edgeSourceStart[this.index], edgeSourceStart[this.index + 1]), i => this.topology._source(i))
    }

    vertices(): TopologySet<TopologyVertex> { return this.topology._vertices(new Set([this.start.index, this.end.index])) }

    faces(): TopologySet<TopologyFace>
    {
        const { edgeCorners, edgeCornerStart, cornerFace } = this.topology._
        return this.topology._faces(new Set(Array.from(edgeCorners.subarray(edgeCornerStart[this.index], edgeCornerStart[this.index + 1]), c => cornerFace[c])))
    }

    /** The faces it lies in without being a side of them: the side a shelf stands against, the floor
     *  under a wall, the plate under a beam. Flat faces with straight sides, and a stretch of the
     *  edge has to be inside the face, off its sides */
    landsOn(): TopologySet<TopologyFace>
    {
        const { edgeStart, edgeFaces } = this.topology._landings()
        return this.topology._faces(edgeFaces.subarray(edgeStart[this.index], edgeStart[this.index + 1]))
    }

    /** Its other end */
    other(vertex: TopologyVertex): TopologyVertex { return vertex.index === this.start.index ? this.end : this.start }

    /** The edges that share an end with it */
    neighbours(): TopologySet<TopologyEdge>
    {
        return this.topology._edges(new Set(this.vertices().flatMap(v => v.edges().map(e => e.index)).filter(i => i !== this.index)))
    }

    shape(): any
    {
        const { edgeCurve } = this.topology._
        return this.topology._shape(make => this.curved ? this.topology._curves[edgeCurve[this.index]].make() : make.line(this.start.point, this.end.point))
    }

    private _cornerCount(): number { return this.topology._.edgeCornerStart[this.index + 1] - this.topology._.edgeCornerStart[this.index] }
}

export class TopologyFace extends TopologyElement
{
    readonly kind = 'face'

    get normal(): Point3 { return point(this.topology._measures().normals, this.index) }
    get area(): number { return this.topology._measures().areas[this.index] }
    get center(): Point3 { return point(this.topology._measures().centers, this.index) }

    /** How far it is from flat: the distance its corners lie on either side of a plane. NaN for a
     *  curved surface */
    get planarity(): number { return this.topology._measures().planarity[this.index] }

    /** The shape it came from. Null for a region that was found between lines */
    get source(): any { return this.topology._source(this.topology._.faceSource[this.index]) }

    /** The corners of its outside, in order around the normal */
    vertices(): TopologySet<TopologyVertex> { return this._loop(this.topology._.faceLoopStart[this.index]) }

    /** The corners of every hole in it */
    holes(): Array<TopologySet<TopologyVertex>>
    {
        const { faceLoopStart } = this.topology._, first = faceLoopStart[this.index]
        return Array.from({ length: faceLoopStart[this.index + 1] - first - 1 }, (_, i) => this._loop(first + 1 + i))
    }

    /** Its edges in order, those of its holes after those of its outside */
    edges(): TopologySet<TopologyEdge>
    {
        return this.topology._edges(new Set(this._corners().map(c => this.topology._.cornerEdge[c])))
    }

    /** The faces it shares an edge with */
    neighbours(): TopologySet<TopologyFace>
    {
        return this.topology._faces(new Set(this.edges().flatMap(e => e.faces().map(f => f.index)).filter(i => i !== this.index)))
    }

    /** The edges of others that lie in it: see TopologyEdge.landsOn() */
    landings(): TopologySet<TopologyEdge>
    {
        const { faceStart, faceEdges } = this.topology._landings()
        return this.topology._edges(faceEdges.subarray(faceStart[this.index], faceStart[this.index + 1]))
    }

    shape(): any
    {
        const known = this.topology._known[this.topology._.faceGiven[this.index]]
        const points = (loop: TopologySet<TopologyVertex>): Point3[] => loop.map(v => v.point)
        return this.topology._shape(make => known ? known.make() : make.face(points(this.vertices()), this.holes().map(points)))
    }

    private _corners(): number[]
    {
        const { loopStart, faceLoopStart } = this.topology._
        const from = loopStart[faceLoopStart[this.index]], to = loopStart[faceLoopStart[this.index + 1]]
        return Array.from({ length: to - from }, (_, i) => from + i)
    }

    private _loop(l: number): TopologySet<TopologyVertex>
    {
        const { loopStart, cornerVertex } = this.topology._
        return this.topology._vertices(cornerVertex.subarray(loopStart[l], loopStart[l + 1]))
    }
}

//// THE TOPOLOGY ////

export class Topology
{
    /** The arrays, for code that goes through very many elements */
    readonly _: TopologyArrays
    readonly tolerance: number
    /** @internal */ readonly _curves: CurveInfo[]
    /** @internal */ readonly _known: Array<FaceInfo | undefined>
    private readonly _make: ShapeMakers
    private readonly _modeler: any
    private readonly _sources: any[]
    private readonly _notes: TopologyIssue[]
    private readonly _firstCorner: Uint32Array
    private readonly _handles = { vertex: [] as TopologyVertex[], edge: [] as TopologyEdge[], face: [] as TopologyFace[] }
    private readonly _tags = { vertex: new Map<string, Set<number>>(), edge: new Map<string, Set<number>>(), face: new Map<string, Set<number>>() }
    private _faceMeasures?: FaceMeasures
    private _edgeLengths?: Float64Array
    private _edgeAngles?: Float64Array
    private _landed?: Landings

    constructor(data: TopologyData, arrays?: TopologyArrays)
    {
        this._ = arrays ?? buildTopology(data.input, data.tolerance)
        this.tolerance = data.tolerance
        this._curves = data.input.curves ?? []
        this._known = data.input.faces ?? []
        this._make = data.make
        this._modeler = data.modeler ?? null
        this._sources = data.sources
        this._notes = data.notes ?? []
        // the first corner of every face as it was given, to find what the kernel said of an edge
        const sizes = data.input.loopSizes ?? new Uint32Array(0), loops = data.input.faceLoops
        const count = this._known.length ? loops?.length ?? sizes.length : 0
        this._firstCorner = new Uint32Array(count)
        let corner = 0, loop = 0
        for (let f = 0; f < count; f++)
        {
            this._firstCorner[f] = corner
            for (let l = 0; l < (loops?.[f] ?? 1); l++) { corner += sizes[loop++] }
        }
    }

    //// Elements

    /** All vertices, or those that pass a test or have a tag */
    vertices(pick?: Pick<TopologyVertex>): TopologySet<TopologyVertex> { return this._pick('vertex', this._.vertexCount, i => this._vertex(i), pick) }

    /** All edges, or those that pass a test or have a tag: `t.edges(e => e.angle > 5)` */
    edges(pick?: Pick<TopologyEdge>): TopologySet<TopologyEdge> { return this._pick('edge', this._.edgeCount, i => this._edge(i), pick) }

    /** All faces, or those that pass a test or have a tag */
    faces(pick?: Pick<TopologyFace>): TopologySet<TopologyFace> { return this._pick('face', this._.faceCount, i => this._face(i), pick) }

    //// The whole

    /** Whether it encloses a volume: every edge has a face on both sides */
    closed(): boolean
    {
        const { faceCount, edgeCount, edgeCornerStart } = this._
        for (let e = 0; e < edgeCount; e++) { if (edgeCornerStart[e + 1] - edgeCornerStart[e] !== 2) { return false } }
        return faceCount > 0
    }

    /** Whether no edge has more than two faces */
    manifold(): boolean
    {
        const { edgeCount, edgeCornerStart } = this._
        for (let e = 0; e < edgeCount; e++) { if (edgeCornerStart[e + 1] - edgeCornerStart[e] > 2) { return false } }
        return true
    }

    /** The open sides, each as edges in order: one round for a sheet, one more for every hole
     *  through it */
    boundary(): Array<TopologySet<TopologyEdge>>
    {
        const { cornerEdge, cornerVertex, edgeCornerStart } = this._
        const open = Array.from(cornerEdge.keys()).filter(c => edgeCornerStart[cornerEdge[c] + 1] - edgeCornerStart[cornerEdge[c]] === 1)
        const from = new Map<number, number[]>()
        open.forEach(c => from.set(cornerVertex[c], [...(from.get(cornerVertex[c]) ?? []), c]))
        const used = new Set<number>()
        return open.flatMap(first =>
        {
            if (used.has(first)) { return [] }
            const round: number[] = []
            let c: number | undefined = first
            while (c !== undefined)
            {
                used.add(c)
                round.push(cornerEdge[c])
                c = from.get(cornerVertex[nextCorner(this._, c)])?.find(n => !used.has(n))
            }
            return [this._edges(round)]
        })
    }

    /** What may be wrong with it: lines that touch but are not joined, edges with more than two
     *  faces, neighbours that are wound differently, faces that are not flat. Empty when all is well */
    check(): TopologyIssue[]
    {
        const { edgeCount, edgeVertices, edgeCornerStart, edgeCorners, cornerVertex, edgeMiddle, xyz } = this._
        const corners = (e: number) => edgeCornerStart[e + 1] - edgeCornerStart[e]
        const all = Array.from({ length: edgeCount }, (_, e) => e)
        const issue = (code: string, elements: TopologySet<any>, message: string): TopologyIssue[] => elements.length ? [{ code, message, elements }] : []

        const open = all.filter(e => corners(e) < 2 && edgeMiddle[e] < 0)
        const coords = new Float64Array(open.length * 6)
        open.forEach((e, i) =>
        {
            coords.set(xyz.subarray(3 * edgeVertices[2 * e], 3 * edgeVertices[2 * e] + 3), 6 * i)
            coords.set(xyz.subarray(3 * edgeVertices[2 * e + 1], 3 * edgeVertices[2 * e + 1] + 3), 6 * i + 3)
        })
        const { junctions, crossings } = findMeetings(coords, this.tolerance, { junctions: true, crossings: true })
        const met = (list: number[]) => this._edges(new Set(list.filter((_, i) => i % 2 === 0).map(i => open[i])))
        const touched = met(junctions), crossed = met(crossings)
        const many = this._edges(all.filter(e => corners(e) > 2))
        const double = this._edges(all.filter(e => this._.edgeLines[e] > 1))
        const wound = this._edges(all.filter(e => corners(e) === 2 && edgeMiddle[e] < 0 && cornerVertex[edgeCorners[edgeCornerStart[e]]] === cornerVertex[edgeCorners[edgeCornerStart[e] + 1]]))
        const bent = this.faces(f => f.planarity > this.tolerance)
        return [
            ...this._notes,
            ...issue('open-junction', touched, `${touched.length} edge(s) have the end of another on them without being joined there. To join them: topology({ splitAtJunctions: true })`),
            ...issue('overlap', double, `${double.length} edge(s) are of more than one line: lines that lie on top of each other there. See their sources`),
            ...issue('open-crossing', crossed, `${crossed.length} edges cross another without being joined there. For lines: topology({ splitAtCrossings: true })`),
            ...issue('non-manifold', many, `${many.length} edge(s) have more than two faces`),
            ...issue('winding', wound, `${wound.length} edge(s) are between faces that are not wound the same way: the outside of one is the inside of the other`),
            ...issue('not-flat', bent, `${bent.length} face(s) are not flat, by up to ${bent.reduce((most, f) => Math.max(most, f.planarity), 0).toPrecision(3)}`),
        ]
    }

    /** The other way around: a point for every face and a face for every vertex that has faces all
     *  around it. Triangles become the hexagons and pentagons of a football. The faces are flat only
     *  when `at` puts the points right: by default they are the centres of the faces. */
    dual(at: (face: TopologyFace) => Point3 = f => f.center): { points: Point3[], faces: number[][] }
    {
        const { cornerVertex, cornerFace, twin } = this._
        const first = new Map<number, number>()
        for (let c = 0; c < cornerVertex.length; c++) { if (!first.has(cornerVertex[c])) { first.set(cornerVertex[c], c) } }
        const rounds = [...first.keys()].sort((a, b) => a - b).map(v =>
        {
            const round: number[] = []
            let c = first.get(v)!
            do
            {
                round.push(cornerFace[c])
                c = twin[previousCorner(this._, c)]
                if (c >= 0 && cornerVertex[c] !== v) { return [] }  // wound differently there
            }
            while (c >= 0 && c !== first.get(v) && round.length <= cornerVertex.length)
            return c < 0 ? [] : round
        })
        return { points: this.faces().map(at), faces: rounds.filter(r => r.length > 2) }
    }

    /** The topology as a graph: its vertices joined by edges, or its faces joined by the edges
     *  they share and by the edges of one that land on the other */
    graph(of: 'vertices'): TopologyGraph<TopologyVertex>
    graph(of: 'faces'): TopologyGraph<TopologyFace>
    graph(): TopologyGraph<TopologyVertex>
    graph(of: 'vertices' | 'faces' = 'vertices'): TopologyGraph<any>
    {
        if (of !== 'vertices' && of !== 'faces') { throw new Error(`topology.graph(): a graph is of 'vertices' or 'faces', not of '${of}'`) }
        const { edgeCount, edgeVertices, edgeCornerStart, edgeCorners, cornerFace, vertexCount, faceCount } = this._
        const ends: number[] = [], edges: number[] = []
        for (let e = 0; e < edgeCount; e++)
        {
            if (of === 'vertices')
            {
                if (edgeVertices[2 * e] !== edgeVertices[2 * e + 1]) { ends.push(edgeVertices[2 * e], edgeVertices[2 * e + 1]); edges.push(e) }
                continue
            }
            for (let i = edgeCornerStart[e]; i < edgeCornerStart[e + 1]; i++) for (let k = i + 1; k < edgeCornerStart[e + 1]; k++)
            {
                const f = cornerFace[edgeCorners[i]], g = cornerFace[edgeCorners[k]]
                if (f !== g) { ends.push(f, g); edges.push(e) }
            }
        }
        if (of === 'faces')
        {
            const { edgeStart, edgeFaces } = this._landings()
            for (let e = 0; e < edgeCount; e++)
            {
                for (let i = edgeStart[e]; i < edgeStart[e + 1]; i++) for (let k = edgeCornerStart[e]; k < edgeCornerStart[e + 1]; k++)
                {
                    ends.push(cornerFace[edgeCorners[k]], edgeFaces[i]); edges.push(e)
                }
            }
        }
        const links = new LinkGraph(of === 'vertices' ? vertexCount : faceCount, Uint32Array.from(ends))
        return new TopologyGraph(this, of, links, Uint32Array.from(edges))
    }

    toString(): string
    {
        const { vertexCount, edgeCount, faceCount } = this._
        return `<Topology ${vertexCount} vertices, ${edgeCount} edges, ${faceCount} faces>`
    }

    //// For the elements

    /** @internal */ _vertex(i: number): TopologyVertex { return this._handles.vertex[i] ??= new TopologyVertex(this, i) }
    /** @internal */ _edge(i: number): TopologyEdge { return this._handles.edge[i] ??= new TopologyEdge(this, i) }
    /** @internal */ _face(i: number): TopologyFace { return this._handles.face[i] ??= new TopologyFace(this, i) }
    /** @internal */ _vertices(of: Iterable<number>): TopologySet<TopologyVertex> { return setOf(Array.from(of, i => this._vertex(i))) }
    /** @internal */ _edges(of: Iterable<number>): TopologySet<TopologyEdge> { return setOf(Array.from(of, i => this._edge(i))) }
    /** @internal */ _faces(of: Iterable<number>): TopologySet<TopologyFace> { return setOf(Array.from(of, i => this._face(i))) }
    /** @internal */ _lengths(): Float64Array { return this._edgeLengths ??= edgeLengths(this._, this._curves) }
    /** @internal */ _measures(): FaceMeasures { return this._faceMeasures ??= faceMeasures(this._, this._known) }
    /** @internal */ _angles(): Float64Array
    {
        const { cornerGiven, cornerFace, faceGiven } = this._
        return this._edgeAngles ??= edgeAngles(this._, this._measures(), this._known, c => cornerGiven[c] - this._firstCorner[faceGiven[cornerFace[c]]])
    }
    /** @internal */ _landings(): Landings { return this._landed ??= findLandings(this._, this._measures(), this.tolerance) }
    /** @internal */ _source(i: number): any { return i < 0 ? null : this._sources[i] }
    /** @internal */ _tag(kind: Kind, name: string, index: number): void
    {
        const tags = this._tags[kind]
        if (!tags.has(name)) { tags.set(name, new Set()) }
        tags.get(name)!.add(index)
    }
    /** @internal */ _tagsOf(kind: Kind, index: number): string[]
    {
        return [...this._tags[kind]].filter(([, tagged]) => tagged.has(index)).map(([name]) => name)
    }

    /** New shapes of elements, in a collection of the kernel the topology came from */
    shapesOf(elements: Iterable<TopologyElement>): any
    {
        return this._shape(make => make.collection(Array.from(elements, e => e.shape())))
    }

    /** @internal Every shape that is made of an element is made here: it belongs to the modeler, but is
     *  not in its scene until a script adds it */
    _shape(make: (makers: ShapeMakers) => any): any
    {
        const shape = make(this._make)
        shape._modeler = this._modeler
        return shape
    }

    private _pick<T extends TopologyElement>(kind: Kind, count: number, get: (i: number) => T, pick?: Pick<T>): TopologySet<T>
    {
        if (typeof pick === 'string') { return setOf<T>([...(this._tags[kind].get(pick) ?? [])].sort((a, b) => a - b).map(i => get(i))) }
        const set = new TopologySet<T>()
        for (let i = 0; i < count; i++)
        {
            const element = get(i)
            if (!pick || pick(element, i)) { set.push(element) }
        }
        return set
    }
}

//// THE GRAPH ////

export interface TopologyPath<T extends TopologyElement>
{
    /** What it goes through, both ends included */
    nodes: TopologySet<T>
    /** The edges it goes along, or across from face to face */
    edges: TopologySet<TopologyEdge>
    length: number
}

export class TopologyGraph<T extends TopologyElement>
{
    constructor(readonly topology: Topology, readonly of: 'vertices' | 'faces', private readonly links: LinkGraph, private readonly edgeOf: Uint32Array) {}

    /** The connected pieces, the one with the first element first. With `follow`: the pieces that
     *  hang together by the edges it says yes to, like `e => e.link` for what is joined by links */
    components(follow?: (edge: TopologyEdge) => unknown): Array<TopologySet<T>>
    {
        const kept = follow ? Array.from({ length: this.links.linkCount }, (_, l) => l).filter(l => follow(this.topology._edge(this.edgeOf[l]))) : null
        const links = kept ? new LinkGraph(this.links.nodeCount, Uint32Array.from(kept.flatMap(l => [this.links.ends[2 * l], this.links.ends[2 * l + 1]]))) : this.links
        const { of, count } = links.components()
        const pieces: number[][] = Array.from({ length: count }, () => [])
        of.forEach((piece, node) => pieces[piece].push(node))
        return pieces.map(nodes => this._nodes(nodes))
    }

    /** The shortest way from one to another, or null when there is none. By the length of the edges,
     *  between faces by the distance of their centres, or by what `length` says of each edge:
     *  Infinity closes one. */
    path(from: T, to: T, length?: (edge: TopologyEdge) => number): TopologyPath<T> | null
    {
        const { centers } = this.of === 'faces' ? this.topology._measures() : { centers: this.topology._.xyz }
        const lengths = Float64Array.from({ length: this.links.linkCount }, (_, l) =>
        {
            if (length) { return length(this.topology._edge(this.edgeOf[l])) }
            if (this.of === 'vertices') { return this.topology._lengths()[this.edgeOf[l]] }
            const a = 3 * this.links.ends[2 * l], b = 3 * this.links.ends[2 * l + 1]
            return Math.hypot(centers[a] - centers[b], centers[a + 1] - centers[b + 1], centers[a + 2] - centers[b + 2])
        })
        if (lengths.some(l => !(l >= 0))) { throw new Error('topology.graph().path(): the length of an edge has to be 0 or more') }
        const found = this.links.path(this._index(from), this._index(to), lengths)
        return found && { nodes: this._nodes(found.nodes), edges: this._edges(found.links), length: found.length }
    }

    /** Everything at most so many steps away, nearest first, itself included */
    reach(from: T, steps: number = Infinity): TopologySet<T>
    {
        const nodes: number[] = []
        this.links.walk(this._index(from), (node, depth) => { nodes.push(node); return depth < steps })
        return this._nodes(nodes)
    }

    /** Go through it breadth first. `visit` gets everything once, with how many steps away it is and
     *  the edge it was reached by. Return false to go no further from there. */
    walk(from: T, visit: (element: T, depth: number, edge: TopologyEdge | null) => boolean | void): void
    {
        this.links.walk(this._index(from), (node, depth, link) => visit(this._node(node), depth, link < 0 ? null : this.topology._edge(this.edgeOf[link])))
    }

    /** Edges it hangs together by: without one of them it falls apart */
    bridges(): TopologySet<TopologyEdge> { return this._edges(this.links.weakPoints().bridges) }

    /** Vertices (or faces) it hangs together by: without one of them it falls apart */
    cutVertices(): TopologySet<T> { return this._nodes(this.links.weakPoints().cuts) }

    /** Rings of edges that all other rings can be made of. In a frame: how many times it is
     *  connected more than needed. Not always the shortest rings: for regions use `rooms`. */
    cycles(): Array<TopologySet<TopologyEdge>> { return this.links.cycles().map(ring => this._edges(ring)) }

    private _node(i: number): T { return (this.of === 'vertices' ? this.topology._vertex(i) : this.topology._face(i)) as TopologyElement as T }
    private _nodes(of: number[]): TopologySet<T> { return setOf<T>(of.map(i => this._node(i))) }
    private _edges(links: number[]): TopologySet<TopologyEdge> { return this.topology._edges(links.map(l => this.edgeOf[l])) }
    private _index(element: T): number
    {
        if (element?.topology !== this.topology || element.kind !== (this.of === 'vertices' ? 'vertex' : 'face'))
        {
            throw new Error(`topology.graph(): this is a graph of ${this.of}, give it one of them, of the same topology`)
        }
        return element.index
    }
}
