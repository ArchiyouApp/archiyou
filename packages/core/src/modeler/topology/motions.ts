/**
 * motions.ts — the ways a flat frame can move without anything in it getting longer or shorter.
 *
 * Every joint is a hinge. What holds the frame together are equations between the small movements of
 * its vertices: an edge keeps its length, a line that runs on past a joint does not bend there, a
 * plate keeps its form, and the two ends of a link go together. What they leave free are its motions.
 * Counting triangles does not tell: a frame can have some and still lean, or none and be stiff.
 *
 * Plain `for` loops on typed arrays on purpose, see weld.ts.
 */

import type { TopologyArrays } from './build'

/** Pieces of one drawn line that turn less than this are a curve or a straight line that runs on; at
 *  a sharper corner, like that of a rectangle, there is a hinge */
const BEND = Math.cos(20 * Math.PI / 180)
/** An equation with less than this left says nothing new. Points are not drawn more exactly */
const NOTHING_NEW = 1e-6

/** One equation: what it asks of the movement of some vertices, along u and v, adds up to nothing */
interface Equation { vertices: number[], factors: number[] }

/** Every independent motion: x, y, z per vertex, the one that goes farthest goes 1.
 *  @param held 1 for the vertices that stay where they are */
export function findMotions(t: TopologyArrays, plane: { u: number[], v: number[] }, held: Uint8Array): Float64Array[]
{
    const { u, v } = plane, { vertexCount, xyz } = t
    const flat = new Float64Array(2 * vertexCount)
    for (let i = 0; i < vertexCount; i++)
    {
        for (let k = 0; k < 3; k++) { flat[2 * i] += xyz[3 * i + k] * u[k]; flat[2 * i + 1] += xyz[3 * i + k] * v[k] }
    }
    const equations = equationsOf(t, flat)
    const place = placesOf(vertexCount, equations, held)     // vertex -> its first unknown, or -1
    const size = 2 * place.reduce((count, p) => count + (p >= 0 ? 1 : 0), 0)
    const reduced = reduce(equations, place, size)

    const out: Float64Array[] = []
    for (let free = 0; free < size; free++)
    {
        if (reduced[free]) { continue }
        // this one moves, the other free ones do not, and what that does to the rest follows
        const moved = new Float64Array(size)
        moved[free] = 1
        for (let j = free - 1; j >= 0; j--)
        {
            const row = reduced[j]
            if (!row) { continue }
            let sum = 0
            for (let k = 1; k < row.length && j + k <= free; k++) { sum += row[k] * moved[j + k] }
            moved[j] = -sum / row[0]
        }
        out.push(inSpace(moved, place, u, v))
    }
    const first = (motion: Float64Array) => motion.findIndex(x => x !== 0)
    return out.sort((a, b) => first(a) - first(b))
}

function equationsOf(t: TopologyArrays, flat: Float64Array): Equation[]
{
    const { edgeCount, edgeVertices, edgeLink, vertexEdgeStart, vertexEdges, vertexCount, faceCount, faceSource } = t
    const out: Equation[] = []
    /** From one vertex to another: the direction, and how far */
    const between = (a: number, b: number): [number, number, number] =>
    {
        const x = flat[2 * b] - flat[2 * a], y = flat[2 * b + 1] - flat[2 * a + 1], length = Math.hypot(x, y) || 1
        return [x / length, y / length, length]
    }
    for (let e = 0; e < edgeCount; e++)
    {
        const a = edgeVertices[2 * e], b = edgeVertices[2 * e + 1], [x, y] = between(a, b)
        if (a === b) { continue }
        if (edgeLink[e])
        {
            // two beams that pass each other are nailed there: both ends go the same way
            out.push({ vertices: [a, b], factors: [1, 0, -1, 0] }, { vertices: [a, b], factors: [0, 1, 0, -1] })
        }
        else { out.push({ vertices: [a, b], factors: [-x, -y, x, y] }) }
    }
    for (let at = 0; at < vertexCount; at++)
    {
        for (let i = vertexEdgeStart[at]; i < vertexEdgeStart[at + 1]; i++)
        {
            for (let k = i + 1; k < vertexEdgeStart[at + 1]; k++)
            {
                if (!onOneLine(t, vertexEdges[i], vertexEdges[k])) { continue }
                const from = otherEnd(t, vertexEdges[i], at), to = otherEnd(t, vertexEdges[k], at)
                const [ax, ay, a] = between(from, at), [bx, by, b] = between(at, to)
                if (from === at || to === at || ax * bx + ay * by < BEND) { continue }
                // both pieces turn as much
                const p = Math.min(a, b) / a, q = Math.min(a, b) / b
                out.push({ vertices: [from, at, to], factors: [ay * p, -ax * p, -ay * p - by * q, ax * p + bx * q, by * q, -bx * q] })
            }
        }
    }
    // a face that was drawn is a plate. One that was found between lines is not
    for (let f = 0; f < faceCount; f++)
    {
        if (faceSource[f] < 0) { continue }
        const corners = [...new Set(t.cornerVertex.subarray(t.loopStart[t.faceLoopStart[f]], t.loopStart[t.faceLoopStart[f + 1]]))]
        const first = corners[0], far = corners.reduce((most, c) => between(first, c)[2] > between(first, most)[2] ? c : most, first)
        const [x, y, long] = between(first, far)
        corners.filter(c => c !== first && c !== far).forEach(c =>
        {
            // where it is, turned along with the line between those two
            const [cx, cy, length] = between(first, c), dx = cx * length / long, dy = cy * length / long
            out.push({ vertices: [first, far, c], factors: [-1 - dy * y, dy * x, dy * y, -dy * x, 1, 0] })
            out.push({ vertices: [first, far, c], factors: [dx * y, -1 - dx * x, -dx * y, dx * x, 0, 1] })
        })
        if (first !== far) { out.push({ vertices: [first, far], factors: [-x, -y, x, y] }) }
    }
    return out
}

const otherEnd = (t: TopologyArrays, e: number, at: number): number => t.edgeVertices[2 * e] === at ? t.edgeVertices[2 * e + 1] : t.edgeVertices[2 * e]

/** Whether two edges are pieces of the same drawn line */
function onOneLine(t: TopologyArrays, a: number, b: number): boolean
{
    const { edgeSourceStart, edgeSources, edgeLines } = t
    for (let i = 0; i < edgeLines[a]; i++)
    {
        const source = edgeSources[edgeSourceStart[a] + i]
        for (let k = 0; source >= 0 && k < edgeLines[b]; k++) { if (edgeSources[edgeSourceStart[b] + k] === source) { return true } }
    }
    return false
}

/** Number the unknowns so that what is in one equation is near each other: from one side of the frame
 *  to the other (Cuthill-McKee). It keeps the rows short. What no equation asks about has none */
function placesOf(vertexCount: number, equations: Equation[], held: Uint8Array): Int32Array
{
    const near: Array<Set<number> | undefined> = new Array(vertexCount)
    equations.forEach(({ vertices }) => vertices.forEach(a => vertices.forEach(b => { if (!held[a] && !held[b]) { (near[a] ??= new Set()).add(b) } })))
    const place = new Int32Array(vertexCount).fill(-1), degree = (i: number) => near[i]!.size
    const seeds = Array.from(near.keys()).filter(i => near[i]).sort((a, b) => degree(a) - degree(b) || a - b)
    let count = 0
    seeds.forEach(seed =>
    {
        if (place[seed] >= 0) { return }
        const queue = [seed]
        place[seed] = 2 * count++
        for (let head = 0; head < queue.length; head++)
        {
            for (const other of [...near[queue[head]]!].sort((a, b) => degree(a) - degree(b) || a - b))
            {
                if (place[other] < 0) { place[other] = 2 * count++; queue.push(other) }
            }
        }
    })
    return place
}

/** The equations as rows that each begin at an unknown of their own (QR by Givens rotations). That
 *  keeps the lengths as they are, so what is left of an equation says how much it adds. Row i begins
 *  at unknown i; there is none for an unknown that is free */
function reduce(equations: Equation[], place: Int32Array, size: number): Array<Float64Array | undefined>
{
    const reduced: Array<Float64Array | undefined> = new Array(size), work = new Float64Array(size)
    const unknowns = ({ vertices }: Equation) => vertices.map(vertex => place[vertex]).filter(p => p >= 0)
    const rows = equations.map(equation => ({ equation, from: Math.min(...unknowns(equation)) })).filter(({ from }) => from < Infinity).sort((a, b) => a.from - b.from)
    for (const { equation, from } of rows)
    {
        let end = Math.max(...unknowns(equation)) + 2
        equation.vertices.forEach((vertex, i) =>
        {
            if (place[vertex] < 0) { return }
            work[place[vertex]] += equation.factors[2 * i]; work[place[vertex] + 1] += equation.factors[2 * i + 1]
        })
        for (let j = from; j < end; j++)
        {
            const left = work[j]
            work[j] = 0
            let row = reduced[j]
            if (!row)
            {
                if (Math.abs(left) < NOTHING_NEW) { continue }
                row = work.slice(j, end)
                row[0] = left
                reduced[j] = row
                work.fill(0, j, end)
                break
            }
            if (!left) { continue }
            if (row.length < end - j)
            {
                const longer = new Float64Array(end - j)
                longer.set(row)
                row = reduced[j] = longer
            }
            end = Math.max(end, j + row.length)
            const h = Math.hypot(row[0], left), c = row[0] / h, s = left / h
            row[0] = h
            for (let k = 1; k < row.length; k++)
            {
                const a = row[k], b = work[j + k]
                row[k] = c * a + s * b
                work[j + k] = c * b - s * a
            }
        }
    }
    return reduced
}

/** Back to x, y, z per vertex, the farthest going 1, and the first of those to the positive side */
function inSpace(moved: Float64Array, place: Int32Array, u: number[], v: number[]): Float64Array
{
    const out = new Float64Array(3 * place.length)
    const far = place.reduce((most, p) => p < 0 ? most : Math.max(most, Math.hypot(moved[p], moved[p + 1])), 0)
    for (let i = 0; i < place.length; i++)
    {
        if (place[i] < 0) { continue }
        const a = moved[place[i]] / far, b = moved[place[i] + 1] / far
        if (Math.hypot(a, b) < NOTHING_NEW) { continue }
        for (let k = 0; k < 3; k++) { const x = a * u[k] + b * v[k]; out[3 * i + k] = Math.abs(x) < 1e-12 ? 0 : x }
    }
    const farthest = place.findIndex((_, i) => Math.hypot(out[3 * i], out[3 * i + 1], out[3 * i + 2]) > 1 - 1e-6)
    const side = [0, 1, 2].map(k => out[3 * farthest + k]).find(x => Math.abs(x) > 1e-6)!
    return side < 0 ? out.map(x => x === 0 ? 0 : -x) : out
}
