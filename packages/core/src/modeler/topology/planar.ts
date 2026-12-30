/**
 * planar.ts — lines that meet but do not know it, and the regions lines enclose.
 *
 *   findMeetings()  where lines end on, or cross, each other
 *   findNear()      where lines pass each other without meeting
 *   splitLines()    the same lines, cut there
 *   traceRegions()  the enclosed regions of a flat drawing, rooms from wall lines, and the outline
 *                   around them
 *
 * Plain `for` loops on typed arrays on purpose, see weld.ts.
 */

import type { TopologyArrays } from './build'
import { gridOver } from './grid'

export interface Meetings
{
    /** Line, and how far along it as a fraction, two numbers per meeting: ends of other lines on it */
    junctions: number[]
    /** Per junction the end that lies there: line x 2, + 1 for its second end */
    enders: number[]
    /** The same for crossings. Both lines have one */
    crossings: number[]
}

/** Every two lines that come within `reach` of each other, and some more. A grid keeps every line
 *  to its neighbours. Two lines that share more than one cell are given more than once. */
function eachPair(coords: Float64Array, reach: number, visit: (i: number, j: number) => void, cell = reach * 100): void
{
    const n = coords.length / 6
    if (n < 2) { return }
    const grid = gridOver(coords, n, cell), [U, V, W] = grid.axes, side = grid.side
    const eachCell = (i: number, visit: (slot: number) => void) =>
    {
        const p = 6 * i, back = coords[p + U] > coords[p + 3 + U], a = back ? p + 3 : p, b = back ? p : p + 3
        const au = coords[a + U], av = coords[a + V], aw = coords[a + W], bu = coords[b + U], bv = coords[b + V], bw = coords[b + W]
        const steep = bu - au <= reach, slopeV = steep ? 0 : (bv - av) / (bu - au), slopeW = steep ? 0 : (bw - aw) / (bu - au)
        const c0 = grid.cell(0, au - reach), c1 = grid.cell(0, bu + reach)
        for (let c = c0; c <= c1; c++)
        {
            // the part of the line in this column, that much wider
            const from = Math.max(au, grid.low[U] + c * side - reach) - au, to = Math.min(bu, grid.low[U] + (c + 1) * side + reach) - au
            const v0 = steep ? Math.min(av, bv) : av + Math.min(from * slopeV, to * slopeV), v1 = steep ? Math.max(av, bv) : av + Math.max(from * slopeV, to * slopeV)
            const w0 = steep ? Math.min(aw, bw) : aw + Math.min(from * slopeW, to * slopeW), w1 = steep ? Math.max(aw, bw) : aw + Math.max(from * slopeW, to * slopeW)
            const r0 = grid.cell(1, v0 - reach), r1 = grid.cell(1, v1 + reach), l0 = grid.cell(2, w0 - reach), l1 = grid.cell(2, w1 + reach)
            for (let r = r0; r <= r1; r++) for (let l = l0; l <= l1; l++) { visit(grid.slot(c, r, l)) }
        }
    }
    const start = new Uint32Array(grid.slots + 1), upTo = new Uint32Array(n)
    let slots = new Uint32Array(n * 4), count = 0
    for (let i = 0; i < n; i++)
    {
        eachCell(i, slot =>
        {
            if (count === slots.length) { const more = new Uint32Array(count * 2); more.set(slots); slots = more }
            slots[count++] = slot
            start[slot + 1]++
        })
        upTo[i] = count
    }
    for (let c = 0; c < grid.slots; c++) { start[c + 1] += start[c] }
    const items = new Uint32Array(count), fill = start.slice(0, grid.slots)
    for (let i = 0, k = 0; i < n; i++) { for (; k < upTo[i]; k++) { items[fill[slots[k]]++] = i } }
    // most lines in a cell do not come near each other: their boxes tell for a tenth of the work
    const box = new Float64Array(n * 6), apart = reach * 1.001
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++)
    {
        const a = coords[6 * i + k], b = coords[6 * i + 3 + k]
        box[6 * i + k] = (a < b ? a : b) - apart
        box[6 * i + 3 + k] = a < b ? b : a
    }
    for (let c = 0; c < grid.slots; c++)
    {
        const end = start[c + 1]
        for (let u = start[c]; u < end; u++)
        {
            const p = 6 * items[u]
            const x0 = box[p], y0 = box[p + 1], z0 = box[p + 2], x1 = box[p + 3], y1 = box[p + 4], z1 = box[p + 5]
            for (let v = u + 1; v < end; v++)
            {
                const q = 6 * items[v]
                if (box[q] > x1 || box[q + 3] < x0 || box[q + 1] > y1 || box[q + 4] < y0 || box[q + 2] > z1 || box[q + 5] < z0) { continue }
                // one line can be in a slot twice, where cells share it
                if (p !== q) { visit(items[u], items[v]) }
            }
        }
    }
}

/** Where lines meet other than end to end. In 3D: lines that pass each other at a distance do not
 *  meet. */
export function findMeetings(coords: Float64Array, tolerance: number, want: { junctions?: boolean, crossings?: boolean }): Meetings
{
    const out: Meetings = { junctions: [], enders: [], crossings: [] }
    const reach = tolerance * tolerance
    // the length of every line, squared, and the tolerance along it in the same measure: where a place
    // is on a line is then told without a root or a division, for the millions that are not on it
    const n = coords.length / 6, squared = new Float64Array(n), margins = new Float64Array(n)
    for (let i = 0, p = 0; i < n; i++, p += 6)
    {
        const dx = coords[p + 3] - coords[p], dy = coords[p + 4] - coords[p + 1], dz = coords[p + 5] - coords[p + 2]
        squared[i] = dx * dx + dy * dy + dz * dz
        margins[i] = tolerance * Math.sqrt(squared[i])
    }
    /** The end of a line at `q` (an index in coords) on line i, not at its own ends */
    const endOn = (q: number, i: number): void =>
    {
        const p = 6 * i
        const dx = coords[p + 3] - coords[p], dy = coords[p + 4] - coords[p + 1], dz = coords[p + 5] - coords[p + 2]
        const ex = coords[q] - coords[p], ey = coords[q + 1] - coords[p + 1], ez = coords[q + 2] - coords[p + 2]
        const l2 = squared[i], along = ex * dx + ey * dy + ez * dz
        if (!(along > margins[i] && along < l2 - margins[i])) { return }
        const t = along / l2
        const x = ex - t * dx, y = ey - t * dy, z = ez - t * dz
        if (x * x + y * y + z * z <= reach) { out.junctions.push(i, t); out.enders.push(q / 3) }
    }
    const same = (p: number, q: number) => coords[p] === coords[q] && coords[p + 1] === coords[q + 1] && coords[p + 2] === coords[q + 2]
    const crossing = (i: number, j: number): void =>
    {
        const p = 6 * i, q = 6 * j
        if (same(p, q) || same(p, q + 3) || same(p + 3, q) || same(p + 3, q + 3)) { return }  // they meet in an end
        const dx = coords[p + 3] - coords[p], dy = coords[p + 4] - coords[p + 1], dz = coords[p + 5] - coords[p + 2]
        const ex = coords[q + 3] - coords[q], ey = coords[q + 4] - coords[q + 1], ez = coords[q + 5] - coords[q + 2]
        const wx = coords[p] - coords[q], wy = coords[p + 1] - coords[q + 1], wz = coords[p + 2] - coords[q + 2]
        const a = squared[i], b = dx * ex + dy * ey + dz * ez, c = squared[j]
        const d = dx * wx + dy * wy + dz * wz, e = ex * wx + ey * wy + ez * wz, det = a * c - b * b
        if (det <= 1e-14 * a * c) { return }  // parallel: what they share shows as ends on each other
        const s = (b * e - c * d) / det, t = (a * e - b * d) / det
        const ms = tolerance / Math.sqrt(a), mt = tolerance / Math.sqrt(c)
        if (!(s > ms && s < 1 - ms && t > mt && t < 1 - mt)) { return }
        const x = wx + s * dx - t * ex, y = wy + s * dy - t * ey, z = wz + s * dz - t * ez
        if (x * x + y * y + z * z <= reach) { out.crossings.push(i, s, j, t) }
    }
    eachPair(coords, tolerance, (i, j) =>
    {
        if (want.junctions) { endOn(6 * j, i); endOn(6 * j + 3, i); endOn(6 * i, j); endOn(6 * i + 3, j) }
        if (want.crossings) { crossing(i, j) }
    })
    return out
}

/** Where lines pass each other closer than `within` without meeting: per pair the two points that
 *  are nearest to each other, as line and fraction (line, fraction, line, fraction). Lines that run
 *  alongside each other get them where an end of one lies beside the other. A fraction closer to an
 *  end than the tolerance is that end: 0 or 1. */
export function findNear(coords: Float64Array, tolerance: number, within: number): number[]
{
    const out: number[] = [], seen = new Set<string>()
    const near = within * within, met = tolerance * tolerance
    const clamp = (x: number) => x < 0 ? 0 : x > 1 ? 1 : x
    const gap = (i: number, s: number, j: number, t: number): number =>
    {
        const p = 6 * i, q = 6 * j
        const x = coords[p] + s * (coords[p + 3] - coords[p]) - coords[q] - t * (coords[q + 3] - coords[q])
        const y = coords[p + 1] + s * (coords[p + 4] - coords[p + 1]) - coords[q + 1] - t * (coords[q + 4] - coords[q + 1])
        const z = coords[p + 2] + s * (coords[p + 5] - coords[p + 2]) - coords[q + 2] - t * (coords[q + 5] - coords[q + 2])
        return x * x + y * y + z * z
    }
    const length = (i: number) => Math.hypot(coords[6 * i + 3] - coords[6 * i], coords[6 * i + 4] - coords[6 * i + 1], coords[6 * i + 5] - coords[6 * i + 2])
    const snap = (i: number, s: number): number =>
    {
        const margin = tolerance / length(i)
        return s <= margin ? 0 : s >= 1 - margin ? 1 : s
    }
    const add = (i: number, s: number, j: number, t: number): void =>
    {
        s = snap(i, s); t = snap(j, t)
        const d = gap(i, s, j, t)
        if (!(d > met && d <= near)) { return }
        const key = `${i} ${s} ${j} ${t}`
        if (!seen.has(key)) { seen.add(key); out.push(i, s, j, t) }
    }
    eachPair(coords, within, (i, j) =>
    {
        const p = 6 * i, q = 6 * j
        const dx = coords[p + 3] - coords[p], dy = coords[p + 4] - coords[p + 1], dz = coords[p + 5] - coords[p + 2]
        const ex = coords[q + 3] - coords[q], ey = coords[q + 4] - coords[q + 1], ez = coords[q + 5] - coords[q + 2]
        const wx = coords[p] - coords[q], wy = coords[p + 1] - coords[q + 1], wz = coords[p + 2] - coords[q + 2]
        const a = dx * dx + dy * dy + dz * dz, b = dx * ex + dy * ey + dz * ez, c = ex * ex + ey * ey + ez * ez
        const d = dx * wx + dy * wy + dz * wz, e = ex * wx + ey * wy + ez * wz, det = a * c - b * b
        if (!(a > met && c > met)) { return }
        if (det > 1e-14 * a * c)
        {
            // the nearest points of the two lines, kept on the lines themselves
            let s = clamp((b * e - c * d) / det), t = (b * s + e) / c
            if (t < 0) { t = 0; s = clamp(-d / a) }
            else if (t > 1) { t = 1; s = clamp((b - d) / a) }
            add(i, s, j, t)
            return
        }
        // alongside each other: every end that lies beside the other line
        const beside = [(-d) / a, (b - d) / a, e / c, (b + e) / c]
        const inside = beside.map(x => x >= 0 && x <= 1)
        if (inside[0] || inside[1] || inside[2] || inside[3])
        {
            if (wx * wx + wy * wy + wz * wz - d * d / a <= met) { return }  // on top of each other
            if (inside[0]) { add(i, beside[0], j, 0) }
            if (inside[1]) { add(i, beside[1], j, 1) }
            if (inside[2]) { add(i, 0, j, beside[2]) }
            if (inside[3]) { add(i, 1, j, beside[3]) }
            return
        }
        // one after the other: the two ends that are nearest
        const ends = [[0, 0], [0, 1], [1, 0], [1, 1]].sort((m, n) => gap(i, m[0], j, m[1]) - gap(i, n[0], j, n[1]))[0]
        add(i, ends[0], j, ends[1])
    }, within * 2)
    return out
}

/** Lines cut at the meetings given (line and fraction, as findMeetings() has them), with for every
 *  piece the line it is of. A meeting found more than once cuts once. */
export function splitLines(coords: Float64Array, meetings: number[], tolerance: number): { coords: Float64Array, of: Uint32Array }
{
    const n = coords.length / 6
    const count = new Uint32Array(n + 1)
    for (let m = 0; m < meetings.length; m += 2) { count[meetings[m] + 1]++ }
    for (let i = 0; i < n; i++) { count[i + 1] += count[i] }
    const at = new Float64Array(meetings.length / 2), fill = count.slice(0, n)
    for (let m = 0; m < meetings.length; m += 2) { at[fill[meetings[m]]++] = meetings[m + 1] }
    const out: number[] = [], of: number[] = []
    for (let i = 0; i < n; i++)
    {
        const p = 6 * i
        const dx = coords[p + 3] - coords[p], dy = coords[p + 4] - coords[p + 1], dz = coords[p + 5] - coords[p + 2]
        const margin = tolerance / Math.hypot(dx, dy, dz)
        const cuts = at.subarray(count[i], count[i + 1]).sort()
        let last = 0
        for (let k = 0; k <= cuts.length; k++)
        {
            const t = k < cuts.length ? cuts[k] : 1
            if (k < cuts.length && t - last <= margin) { continue }
            out.push(coords[p] + last * dx, coords[p + 1] + last * dy, coords[p + 2] + last * dz)
            if (t === 1) { out.push(coords[p + 3], coords[p + 4], coords[p + 5]) }
            else { out.push(coords[p] + t * dx, coords[p + 1] + t * dy, coords[p + 2] + t * dz) }
            of.push(i)
            last = t
        }
    }
    return { coords: Float64Array.from(out), of: Uint32Array.from(of) }
}

/** The plane through the vertices, or null when they are all on one line. Its normal points up, or
 *  else to the positive side; `off` is how far the furthest vertex is from it */
export function planeOf(xyz: Float64Array, tolerance: number): { u: number[], v: number[], normal: number[], off: number } | null
{
    const count = xyz.length / 3
    if (count < 3) { return null }
    const from = (i: number) => [xyz[3 * i] - xyz[0], xyz[3 * i + 1] - xyz[1], xyz[3 * i + 2] - xyz[2]]
    const size = (a: number[]) => Math.hypot(a[0], a[1], a[2])
    const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
    let far = 0
    for (let i = 1; i < count; i++) { if (size(from(i)) > size(from(far))) { far = i } }
    const long = size(from(far))
    if (!long) { return null }
    let u = from(far).map(x => x / long), normal = [0, 0, 0], widest = 0
    for (let i = 1; i < count; i++)
    {
        const c = cross(u, from(i)), s = size(c)
        if (s > widest) { widest = s; normal = c.map(x => x / s) }
    }
    if (widest <= tolerance) { return null }
    const main = [2, 1, 0].find(axis => Math.abs(normal[axis]) > 1e-9)!
    if (normal[main] < 0) { normal = normal.map(x => -x) }
    let off = 0
    for (let i = 0; i < count; i++)
    {
        const d = from(i)
        off = Math.max(off, Math.abs(d[0] * normal[0] + d[1] * normal[1] + d[2] * normal[2]))
    }
    return { u, v: cross(normal, u), normal, off }
}

export interface Regions
{
    /** Vertices, loop after loop: counter-clockwise outsides, clockwise holes */
    corners: Uint32Array
    loopSizes: Uint32Array
    faceLoops: Uint32Array
    /** Around every piece that is not inside a region of another: its edges in order, the way
     *  round that the regions are */
    outlines: number[][]
}

/** Every region the edges enclose. Around each vertex the edges are put in order by angle, and a
 *  region is walked by leaving each vertex along the edge next to the one that led there. Dead ends
 *  bound nothing and are left out. What stands loose inside a region is a hole in it.
 *  @param among per edge whether it takes part. Left out: all do */
export function traceRegions(t: TopologyArrays, plane: { u: number[], v: number[] }, among?: Uint8Array): Regions
{
    const { vertexCount, edgeCount, edgeVertices, vertexEdgeStart, vertexEdges, xyz } = t
    const X = new Float64Array(vertexCount), Y = new Float64Array(vertexCount)
    for (let i = 0; i < vertexCount; i++)
    {
        X[i] = xyz[3 * i] * plane.u[0] + xyz[3 * i + 1] * plane.u[1] + xyz[3 * i + 2] * plane.u[2]
        Y[i] = xyz[3 * i] * plane.v[0] + xyz[3 * i + 1] * plane.v[1] + xyz[3 * i + 2] * plane.v[2]
    }
    const across = (e: number, v: number) => edgeVertices[2 * e] === v ? edgeVertices[2 * e + 1] : edgeVertices[2 * e]

    // dead ends: take off edges that end nowhere until none is left
    const gone = new Uint8Array(edgeCount), degree = new Uint32Array(vertexCount), loose: number[] = []
    if (among) { for (let e = 0; e < edgeCount; e++) { gone[e] = among[e] ? 0 : 1 } }
    for (let v = 0; v < vertexCount; v++)
    {
        for (let i = vertexEdgeStart[v]; i < vertexEdgeStart[v + 1]; i++) { degree[v] += 1 - gone[vertexEdges[i]] }
        if (degree[v] === 1) { loose.push(v) }
    }
    while (loose.length)
    {
        const v = loose.pop()!
        for (let i = vertexEdgeStart[v]; i < vertexEdgeStart[v + 1]; i++)
        {
            const e = vertexEdges[i]
            if (gone[e]) { continue }
            gone[e] = 1
            const w = across(e, v)
            degree[v]--
            if (--degree[w] === 1) { loose.push(w) }
        }
    }

    // half-edge 2e runs from the edge's first vertex to its second, 2e + 1 back
    const around = new Uint32Array(vertexEdges.length), place = new Uint32Array(edgeCount * 2), size = new Uint32Array(vertexCount)
    for (let v = 0; v < vertexCount; v++)
    {
        const begin = vertexEdgeStart[v], here: Array<[number, number]> = []
        for (let i = begin; i < vertexEdgeStart[v + 1]; i++)
        {
            const e = vertexEdges[i]
            if (gone[e]) { continue }
            const w = across(e, v)
            here.push([Math.atan2(Y[w] - Y[v], X[w] - X[v]), 2 * e + (edgeVertices[2 * e] === v ? 0 : 1)])
        }
        here.sort((a, b) => a[0] - b[0])
        for (let k = 0; k < here.length; k++) { around[begin + k] = here[k][1]; place[here[k][1]] = k }
        size[v] = here.length
    }

    const seen = new Uint8Array(edgeCount * 2)
    const insides: number[][] = [], outsides: number[][] = [], areas: number[] = [], sides: number[][] = []
    for (let first = 0; first < edgeCount * 2; first++)
    {
        if (seen[first] || gone[first >> 1]) { continue }
        const ring: number[] = [], halves: number[] = []
        let area = 0, h = first
        do
        {
            seen[h] = 1
            const e = h >> 1, from = edgeVertices[2 * e + (h & 1)], to = edgeVertices[2 * e + 1 - (h & 1)]
            ring.push(from); halves.push(h)
            area += (X[from] - X[ring[0]]) * (Y[to] - Y[ring[0]]) - (X[to] - X[ring[0]]) * (Y[from] - Y[ring[0]])
            h = around[vertexEdgeStart[to] + (place[h ^ 1] + size[to] - 1) % size[to]]
        }
        while (h !== first)
        if (area > 0) { insides.push(ring); areas.push(area) } else { outsides.push(ring); sides.push(halves) }
    }

    // the outline of a piece that stands loose in a region of another piece is a hole there
    const holes: number[][][] = insides.map(() => []), within = new Uint8Array(outsides.length)
    if (outsides.length > 1)
    {
        const piece = new Int32Array(vertexCount).fill(-1)
        for (let v = 0, count = 0; v < vertexCount; v++)
        {
            if (piece[v] >= 0 || !size[v]) { continue }
            const queue = [v]
            piece[v] = count
            while (queue.length)
            {
                const a = queue.pop()!
                for (let k = 0; k < size[a]; k++)
                {
                    const b = across(around[vertexEdgeStart[a] + k] >> 1, a)
                    if (piece[b] < 0) { piece[b] = count; queue.push(b) }
                }
            }
            count++
        }
        const boxes = insides.map(ring => ring.reduce((b, v) =>
            [Math.min(b[0], X[v]), Math.min(b[1], Y[v]), Math.max(b[2], X[v]), Math.max(b[3], Y[v])], [Infinity, Infinity, -Infinity, -Infinity]))
        const inside = (ring: number[], x: number, y: number) => ring.reduce((is, a, i) =>
        {
            const b = ring[(i + 1) % ring.length]
            return (Y[a] > y) !== (Y[b] > y) && x < X[a] + (y - Y[a]) / (Y[b] - Y[a]) * (X[b] - X[a]) ? !is : is
        }, false)
        outsides.forEach((ring, o) =>
        {
            const x = X[ring[0]], y = Y[ring[0]], own = piece[ring[0]]
            let best = -1
            for (let f = 0; f < insides.length; f++)
            {
                const b = boxes[f]
                if (x < b[0] || y < b[1] || x > b[2] || y > b[3] || piece[insides[f][0]] === own) { continue }
                if ((best < 0 || areas[f] < areas[best]) && inside(insides[f], x, y)) { best = f }
            }
            if (best >= 0) { holes[best].push(ring); within[o] = 1 }
        })
    }

    const loops = insides.flatMap((ring, f) => [ring, ...holes[f]])
    return {
        corners: Uint32Array.from(loops.flat()),
        loopSizes: Uint32Array.from(loops, ring => ring.length),
        faceLoops: Uint32Array.from(holes, h => 1 + h.length),
        outlines: sides.filter((_, o) => !within[o]).flatMap(withoutBridges),
    }
}

/** A walk around the outside as rings. An edge it goes along both ways, like the line between two
 *  rooms that stand apart, has no inside: what lies between the two times is a ring of its own. */
function withoutBridges(halves: number[]): number[][]
{
    const back = new Set(halves), rings: number[][] = [], open: number[][] = [[]], bridges: number[] = []
    for (const h of halves)
    {
        if (!back.has(h ^ 1)) { open[open.length - 1].push(h >> 1); continue }
        if (bridges.length && bridges[bridges.length - 1] === (h ^ 1)) { bridges.pop(); rings.push(open.pop()!) }
        else { bridges.push(h); open.push([]) }
    }
    // begun in the middle of one: its two halves are one ring
    return [open.flat(), ...rings].filter(ring => ring.length).map(ring => ring.reverse())
}
