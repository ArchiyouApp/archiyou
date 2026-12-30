/**
 * read.ts — shapes in, a Topology out.
 *
 * A kernel's reader (fromMesh.ts, fromBrep.ts) puts what a shape is made of in a Reading: faces as
 * loops, lines, loose points. What happens to it from there is the same for both: a tolerance,
 * lines split where they meet, rooms traced.
 */

import { buildTopology, type CurveInfo, type FaceInfo, type TopologyArrays, type TopologyInput } from './build'
import { mergeFlat } from './merge'
import { findMeetings, planeOf, splitLines, traceRegions } from './planar'
import { Topology, type Point3, type ShapeMakers, type TopologyIssue } from './Topology'

export interface TopologyOptions
{
    /** Points closer than this are one, in model units. Left out: a hundred-thousandth of the size of
     *  the model when there are lines in it, which are drawn by hand, and less for faces only */
    tolerance?: number
    /** Split a line where another one ends on it. Off by default: then check() reports them */
    splitAtJunctions?: boolean
    /** Split lines where they cross */
    splitAtCrossings?: boolean
    /** For flat drawings of lines only: split them wherever they meet, and make a face of every
     *  region they enclose */
    rooms?: boolean
    /** Mesh kernel: take triangles in one plane as one face. On by default */
    merge?: boolean
}

const OPTIONS = ['tolerance', 'splitAtJunctions', 'splitAtCrossings', 'rooms', 'merge']

/** One corner of a loop: where it starts, and when its edge is curved the middle and the curve */
export interface LoopCorner
{
    at: Point3
    middle?: Point3
    curve?: CurveInfo
}

/** What the shapes are made of, collected by a kernel's reader */
export class Reading
{
    readonly sources: any[] = []
    readonly skipped: string[] = []
    coords: number[] = []
    corners: number[] = []
    loopSizes: number[] = []
    faceLoops: number[] = []
    cornerMiddles: number[] = []
    cornerCurves: number[] = []
    faces: Array<FaceInfo | undefined> = []
    faceSources: number[] = []
    /** Faces whose neighbours may have a corner in the middle of an edge, as booleans of meshes leave */
    faceLoose: boolean[] = []
    lines: number[] = []
    lineMiddles: number[] = []
    lineCurves: number[] = []
    lineSources: number[] = []
    curves: CurveInfo[] = []
    /** Points that were given as such */
    vertices: number[] = []

    /** @param pieces whether curved lines have to come as straight pieces, to be split */
    constructor(readonly pieces: boolean, readonly merge: boolean) {}

    source(shape: any): number { return this.sources.push(shape) - 1 }

    point(p: ArrayLike<number>): number { return this.coords.push(p[0], p[1], p[2]) / 3 - 1 }

    vertex(p: ArrayLike<number>): void { this.vertices.push(this.point(p)) }

    line(from: ArrayLike<number>, to: ArrayLike<number>, source: number, middle?: ArrayLike<number>, curve?: CurveInfo): void
    {
        this.lines.push(this.point(from), this.point(to))
        this.lineMiddles.push(middle ? this.point(middle) : -1)
        this.lineCurves.push(curve ? this.curves.push(curve) - 1 : -1)
        this.lineSources.push(source)
    }

    /** Loops as corners, the outside first and the holes the other way round */
    face(loops: LoopCorner[][], source: number, info?: FaceInfo, loose = false): void
    {
        loops.forEach(loop =>
        {
            loop.forEach(({ at, middle, curve }) =>
            {
                this.corners.push(this.point(at))
                this.cornerMiddles.push(middle ? this.point(middle) : -1)
                this.cornerCurves.push(curve ? this.curves.push(curve) - 1 : -1)
            })
            this.loopSizes.push(loop.length)
        })
        this.faceLoops.push(loops.length)
        this.faces.push(info)
        this.faceSources.push(source)
        this.faceLoose.push(loose)
    }

    input(): TopologyInput
    {
        const curved = this.curves.length > 0
        return {
            coords: Float64Array.from(this.coords),
            corners: Uint32Array.from(this.corners), loopSizes: Uint32Array.from(this.loopSizes), faceLoops: Uint32Array.from(this.faceLoops),
            faces: this.faces.some(Boolean) ? this.faces : [], faceSources: Int32Array.from(this.faceSources),
            lines: Uint32Array.from(this.lines), lineSources: Int32Array.from(this.lineSources),
            ...(curved ? {
                cornerMiddles: Int32Array.from(this.cornerMiddles), cornerCurves: Int32Array.from(this.cornerCurves),
                lineMiddles: Int32Array.from(this.lineMiddles), lineCurves: Int32Array.from(this.lineCurves), curves: this.curves,
            } : {}),
        }
    }
}

export interface TopologyKernel
{
    /** Put one shape in the reading. False when it is of another kernel, or of a kind it can not read */
    read: (shape: any, into: Reading) => boolean
    make: ShapeMakers
}

/** Mesh always, brep once it is loaded */
const kernels: TopologyKernel[] = []
export function addTopologyKernel(kernel: TopologyKernel): void { kernels.push(kernel) }

/** The topology of shapes together. Asks every shape itself of which kernel it is: a collection of the
 *  one can hold shapes of the other.
 *  @param collection what holds them, if anything */
export function topologyOf(shapes: any[], options: TopologyOptions = {}, collection?: any): Topology
{
    checkOptions(options)
    const { rooms = false, merge = true } = options
    const splitAtJunctions = rooms || !!options.splitAtJunctions, splitAtCrossings = rooms || !!options.splitAtCrossings
    const reading = new Reading(splitAtJunctions || splitAtCrossings, merge)
    const readBy = shapes.map(shape =>
    {
        const kernel = kernels.find(k => k.read(shape, reading))
        if (!kernel) { reading.skipped.push(String(shape?.type ?? typeof shape)) }
        return kernel
    })
    if (rooms && reading.faceLoops.length)
    {
        throw new Error('topology({ rooms: true }): this is for lines only, like the centre lines of walls, and there are faces here')
    }

    let input = reading.input()
    const tolerance = options.tolerance ?? defaultTolerance(input.coords, reading.lines.length > 0)
    if (splitAtJunctions || splitAtCrossings) { input = withLinesSplit(input, tolerance, splitAtJunctions, splitAtCrossings) }
    let arrays = buildTopology(input, tolerance)
    if (rooms) { [input, arrays] = withRooms(input, arrays, tolerance) }
    else if (reading.faceLoose.some(Boolean))
    {
        const joined = withCornersJoined(input, arrays, reading.faceLoose, tolerance)
        if (joined) { input = joined; arrays = buildTopology(input, tolerance) }
        // not when curved faces are in it as well: those are of a kernel that needs no merging
        const merged = merge && !input.faces!.length ? mergeFlat(input, arrays, reading.faceLoose, reading.vertices.map(p => arrays.vertexOf[p]), tolerance) : null
        if (merged) { input = merged; arrays = buildTopology(input, tolerance) }
    }

    const notes: TopologyIssue[] = reading.skipped.length
        ? [{ code: 'skipped', message: `${reading.skipped.length} shape(s) are not in the topology, of a kind it can not read: ${[...new Set(reading.skipped)].join(', ')}`, elements: [] }] : []
    const modeler = [collection, ...shapes].find(shape => shape?._modeler)?._modeler ?? null
    return new Topology({ input, tolerance, sources: reading.sources, make: (readBy.find(Boolean) ?? kernels[0]).make, modeler, notes }, arrays)
}

function checkOptions(options: TopologyOptions): void
{
    if (typeof options !== 'object' || options === null || Array.isArray(options)) { throw new Error(`topology(): give its options as { ${OPTIONS.join(', ')} }`) }
    const unknown = Object.keys(options).filter(name => !OPTIONS.includes(name))
    if (unknown.length) { throw new Error(`topology(): there is no option '${unknown[0]}'. It has: ${OPTIONS.join(', ')}`) }
    const { tolerance } = options
    if (tolerance !== undefined && !(Number.isFinite(tolerance) && tolerance > 0)) { throw new Error(`topology(): the tolerance has to be more than 0, not ${tolerance}`) }
}

/** Lines are drawn, and meet as well as they were drawn. Faces come from a kernel, and small ones
 *  must not collapse: they get a finer one */
function defaultTolerance(coords: Float64Array, lines: boolean): number
{
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < coords.length; i++)
    {
        const axis = i % 3
        if (coords[i] < low[axis]) { low[axis] = coords[i] }
        if (coords[i] > high[axis]) { high[axis] = coords[i] }
    }
    const size = coords.length ? Math.hypot(high[0] - low[0], high[1] - low[1], high[2] - low[2]) : 0
    return Math.max(size * (lines ? 1e-5 : 1e-7), 1e-9) || 1e-6
}

function withLinesSplit(input: TopologyInput, tolerance: number, junctions: boolean, crossings: boolean): TopologyInput
{
    const lines = input.lines!, sources = input.lineSources!
    // a line shorter than the tolerance is a point, and nothing can be said along it
    const real = Array.from({ length: lines.length / 2 }, (_, i) => i).filter(i =>
        [0, 1, 2].reduce((sum, k) => sum + (input.coords[3 * lines[2 * i] + k] - input.coords[3 * lines[2 * i + 1] + k]) ** 2, 0) > tolerance * tolerance)
    const coords = new Float64Array(real.length * 6)
    real.forEach((i, at) => [0, 1, 2].forEach(k =>
    {
        coords[6 * at + k] = input.coords[3 * lines[2 * i] + k]
        coords[6 * at + 3 + k] = input.coords[3 * lines[2 * i + 1] + k]
    }))
    const found = findMeetings(coords, tolerance, { junctions, crossings })
    const split = splitLines(coords, found.junctions.concat(found.crossings), tolerance)
    const first = input.coords.length / 3
    const all = new Float64Array(input.coords.length + split.coords.length)
    all.set(input.coords)
    all.set(split.coords, input.coords.length)
    return {
        ...input,
        coords: all,
        lines: Uint32Array.from({ length: split.of.length * 2 }, (_, i) => first + i),
        lineSources: Int32Array.from(split.of, i => sources[real[i]]),
        // they are all straight by now
        lineMiddles: undefined, lineCurves: undefined,
    }
}

function withRooms(input: TopologyInput, arrays: TopologyArrays, tolerance: number): [TopologyInput, TopologyArrays]
{
    const plane = planeOf(arrays.xyz, tolerance)
    if (!plane) { return [input, arrays] }  // nothing there, or all on one line: no rooms
    if (plane.off > tolerance * 10)
    {
        throw new Error(`topology({ rooms: true }): the lines are not in one plane, they are up to ${plane.off.toPrecision(3)} away from it. Rooms are found in flat drawings only`)
    }
    const regions = traceRegions(arrays, plane)
    const withFaces: TopologyInput = { coords: arrays.xyz, ...regions, lines: arrays.edgeVertices, lineSources: arrays.edgeSource }
    return [withFaces, buildTopology(withFaces, tolerance)]
}

/** Booleans of meshes leave corners halfway a neighbour's edge. Put them in that neighbour's loop
 *  too, so the two share their edges. Null when there are none. */
function withCornersJoined(input: TopologyInput, t: TopologyArrays, loose: boolean[], tolerance: number): TopologyInput | null
{
    const open: number[] = []
    for (let c = 0; c < t.cornerVertex.length; c++)
    {
        const e = t.cornerEdge[c]
        if (t.edgeCornerStart[e + 1] - t.edgeCornerStart[e] === 1 && t.edgeMiddle[e] < 0 && loose[t.faceGiven[t.cornerFace[c]]]) { open.push(c) }
    }
    if (open.length < 3) { return null }
    const coords = new Float64Array(open.length * 6), ends = new Uint32Array(open.length * 2)
    open.forEach((c, i) =>
    {
        const a = t.cornerVertex[c], e = t.cornerEdge[c], b = t.edgeVertices[2 * e] === a ? t.edgeVertices[2 * e + 1] : t.edgeVertices[2 * e]
        ends[2 * i] = a; ends[2 * i + 1] = b
        coords.set(t.xyz.subarray(3 * a, 3 * a + 3), 6 * i)
        coords.set(t.xyz.subarray(3 * b, 3 * b + 3), 6 * i + 3)
    })
    const { junctions, enders } = findMeetings(coords, tolerance, { junctions: true })
    if (!enders.length) { return null }

    const pointOf = new Map<number, number>()
    t.vertexOf.forEach((v, point) => { if (!pointOf.has(v)) { pointOf.set(v, point) } })
    const extra = new Map<number, Map<number, number>>()  // corner as given -> vertex -> how far along
    const source = (c: number) => t.faceSource[t.cornerFace[c]]
    enders.forEach((end, m) =>
    {
        const c = open[junctions[2 * m]]
        if (source(c) !== source(open[end >> 1])) { return }  // of another shape: not ours to join
        const given = t.cornerGiven[c]
        if (!extra.has(given)) { extra.set(given, new Map()) }
        extra.get(given)!.set(ends[end], junctions[2 * m + 1])
    })
    if (!extra.size) { return null }

    const corners: number[] = [], middles: number[] = [], curves: number[] = [], sizes: number[] = []
    let read = 0
    input.loopSizes!.forEach(size =>
    {
        const before = corners.length
        for (let c = read; c < read + size; c++)
        {
            corners.push(input.corners![c]); middles.push(input.cornerMiddles?.[c] ?? -1); curves.push(input.cornerCurves?.[c] ?? -1)
            const between = extra.get(c)
            if (!between) { continue }
            ;[...between].sort((a, b) => a[1] - b[1]).forEach(([v]) => { corners.push(pointOf.get(v)!); middles.push(-1); curves.push(-1) })
        }
        read += size
        sizes.push(corners.length - before)
    })
    return {
        ...input, corners: Uint32Array.from(corners), loopSizes: Uint32Array.from(sizes),
        ...(input.cornerMiddles ? { cornerMiddles: Int32Array.from(middles), cornerCurves: Int32Array.from(curves) } : {}),
    }
}
