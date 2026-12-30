/**
 * landing.ts — edges that lie in a face that is not theirs: a shelf against a side, a wall on a
 * floor, a beam on a plate.
 *
 * Such an edge is no side of that face, and the face is not cut by it: the two only know of each
 * other. Flat faces with straight sides only.
 *
 * Plain `for` loops on typed arrays on purpose, see weld.ts.
 */

import type { TopologyArrays } from './build'
import { gridOver } from './grid'
import type { FaceMeasures } from './measure'

export interface Landings
{
    /** Per edge the faces it lies in */
    edgeStart: Uint32Array
    edgeFaces: Uint32Array
    /** Per face the edges that lie in it */
    faceStart: Uint32Array
    faceEdges: Uint32Array
}

/** Every straight edge of which a stretch lies inside a flat face, in its plane and off its sides.
 *  A grid over the two widest directions keeps every edge to the faces near it. */
export function findLandings(t: TopologyArrays, measures: FaceMeasures, tolerance: number): Landings
{
    const { edgeCount, faceCount, xyz, edgeVertices, edgeMiddle, faceLoopStart, loopStart, cornerVertex, cornerEdge } = t
    const pairs: number[] = []
    const done = (): Landings =>
    {
        const perEdge = new Uint32Array(edgeCount + 1), perFace = new Uint32Array(faceCount + 1)
        for (let i = 0; i < pairs.length; i += 2) { perEdge[pairs[i] + 1]++; perFace[pairs[i + 1] + 1]++ }
        for (let e = 0; e < edgeCount; e++) { perEdge[e + 1] += perEdge[e] }
        for (let f = 0; f < faceCount; f++) { perFace[f + 1] += perFace[f] }
        const edgeFaces = new Uint32Array(pairs.length / 2), faceEdges = new Uint32Array(pairs.length / 2)
        const fillE = perEdge.slice(0, edgeCount), fillF = perFace.slice(0, faceCount)
        for (let i = 0; i < pairs.length; i += 2) { edgeFaces[fillE[pairs[i]]++] = pairs[i + 1]; faceEdges[fillF[pairs[i + 1]]++] = pairs[i] }
        // the faces of an edge in their own order, whatever cell they were found in
        for (let e = 0; e < edgeCount; e++) { if (perEdge[e + 1] - perEdge[e] > 1) { edgeFaces.subarray(perEdge[e], perEdge[e + 1]).sort() } }
        return { edgeStart: perEdge, edgeFaces, faceStart: perFace, faceEdges }
    }
    if (!faceCount || !edgeCount) { return done() }

    // faces to land on: flat, with straight sides
    const lands = new Uint8Array(faceCount)
    let any = false
    for (let f = 0; f < faceCount; f++)
    {
        let straight = measures.planarity[f] <= tolerance && measures.areas[f] > 0
        for (let c = loopStart[faceLoopStart[f]]; straight && c < loopStart[faceLoopStart[f + 1]]; c++) { straight = edgeMiddle[cornerEdge[c]] < 0 }
        lands[f] = straight ? 1 : 0
        any ||= straight
    }
    if (!any) { return done() }

    // the faces by the cells they are in. One that is in very many is looked at for every edge
    const flat = Array.from(lands.keys()).filter(f => lands[f])
    const grid = gridOver(xyz, flat.length, tolerance * 100)
    const box = new Float64Array(6)
    const boxOfFace = (f: number) =>
    {
        box.fill(Infinity, 0, 3); box.fill(-Infinity, 3)
        for (let c = loopStart[faceLoopStart[f]]; c < loopStart[faceLoopStart[f] + 1]; c++)
        {
            const v = 3 * cornerVertex[c]
            for (let k = 0; k < 3; k++)
            {
                const x = xyz[v + grid.axes[k]]
                if (x < box[k]) { box[k] = x }
                if (x > box[3 + k]) { box[3 + k] = x }
            }
        }
    }
    const range = new Int32Array(6)
    /** The cells of the box, a tolerance wider, and how many they are */
    const cellsOfBox = (): number =>
    {
        for (let k = 0; k < 3; k++) { range[k] = grid.cell(k, box[k] - tolerance); range[3 + k] = grid.cell(k, box[3 + k] + tolerance) }
        return (range[3] - range[0] + 1) * (range[4] - range[1] + 1) * (range[5] - range[2] + 1)
    }
    const eachCell = (visit: (slot: number) => void) =>
    {
        for (let u = range[0]; u <= range[3]; u++) for (let v = range[1]; v <= range[4]; v++) for (let w = range[2]; w <= range[5]; w++) { visit(grid.slot(u, v, w)) }
    }
    const MANY = 512
    const wide: number[] = [], start = new Uint32Array(grid.slots + 1)
    flat.forEach(f => { boxOfFace(f); if (cellsOfBox() > MANY) { wide.push(f) } else { eachCell(slot => { start[slot + 1]++ }) } })
    for (let c = 0; c < grid.slots; c++) { start[c + 1] += start[c] }
    const items = new Uint32Array(start[grid.slots]), fill = start.slice(0, grid.slots)
    flat.forEach(f => { boxOfFace(f); if (cellsOfBox() <= MANY) { eachCell(slot => { items[fill[slot]++] = f }) } })

    const { normals, centers } = measures
    const tried = new Int32Array(faceCount).fill(-1), stops: number[] = []
    /** Whether a stretch of the edge from a to b lies inside face f */
    const inside = (a: number, b: number, f: number): boolean =>
    {
        // the plane as two directions, the widest two of the three
        const n = 3 * f, drop = Math.abs(normals[n]) > Math.abs(normals[n + 1])
            ? (Math.abs(normals[n]) > Math.abs(normals[n + 2]) ? 0 : 2) : (Math.abs(normals[n + 1]) > Math.abs(normals[n + 2]) ? 1 : 2)
        const X = (drop + 1) % 3, Y = (drop + 2) % 3
        const ax = xyz[3 * a + X], ay = xyz[3 * a + Y], dx = xyz[3 * b + X] - ax, dy = xyz[3 * b + Y] - ay
        const long = Math.hypot(xyz[3 * b] - xyz[3 * a], xyz[3 * b + 1] - xyz[3 * a + 1], xyz[3 * b + 2] - xyz[3 * a + 2])
        // seen along the normal lengths get shorter, by no more than a factor of the square root of 3
        const near = tolerance, flat = Math.hypot(dx, dy)
        if (!(flat > near)) { return false }
        const from = loopStart[faceLoopStart[f]], to = loopStart[faceLoopStart[f + 1]]
        stops.length = 0
        stops.push(0, 1)
        const loopOf = t.cornerLoop
        const next = (c: number) => c + 1 < loopStart[loopOf[c] + 1] ? c + 1 : loopStart[loopOf[c]]
        for (let c = from; c < to; c++)
        {
            const p = cornerVertex[c], q = cornerVertex[next(c)]
            const px = xyz[3 * p + X] - ax, py = xyz[3 * p + Y] - ay, ex = xyz[3 * q + X] - xyz[3 * p + X], ey = xyz[3 * q + Y] - xyz[3 * p + Y]
            const cross = dx * ey - dy * ex
            if (Math.abs(cross) > 1e-12 * flat * Math.hypot(ex, ey))
            {
                // where the edge passes the line of this side, when that is on the side itself
                const s = (px * ey - py * ex) / cross, u = (px * dy - py * dx) / cross
                if (u >= -1e-9 && u <= 1 + 1e-9 && s > 0 && s < 1) { stops.push(s) }
                continue
            }
            // alongside: where the side begins and ends
            const s0 = (px * dx + py * dy) / (flat * flat), s1 = ((px + ex) * dx + (py + ey) * dy) / (flat * flat)
            if (s0 > 0 && s0 < 1) { stops.push(s0) }
            if (s1 > 0 && s1 < 1) { stops.push(s1) }
        }
        stops.sort((m, k) => m - k)
        for (let k = 1; k < stops.length; k++)
        {
            if ((stops[k] - stops[k - 1]) * long <= tolerance) { continue }
            // the middle of this stretch: inside the outline, outside the holes, and off every side
            const s = (stops[k] + stops[k - 1]) / 2, x = ax + s * dx, y = ay + s * dy
            let within = false, clear = true
            for (let c = from; clear && c < to; c++)
            {
                const p = cornerVertex[c], q = cornerVertex[next(c)]
                const px = xyz[3 * p + X], py = xyz[3 * p + Y], qx = xyz[3 * q + X], qy = xyz[3 * q + Y]
                if ((py > y) !== (qy > y) && x < px + (y - py) / (qy - py) * (qx - px)) { within = !within }
                const ex = qx - px, ey = qy - py, l2 = ex * ex + ey * ey
                const along = l2 ? Math.min(1, Math.max(0, ((x - px) * ex + (y - py) * ey) / l2)) : 0
                clear = Math.hypot(x - px - along * ex, y - py - along * ey) > near
            }
            if (within && clear) { return true }
        }
        return false
    }

    const tryFace = (e: number, a: number, b: number, f: number) =>
    {
        if (tried[f] === e) { return }
        tried[f] = e
        const n = 3 * f
        const offA = (xyz[3 * a] - centers[n]) * normals[n] + (xyz[3 * a + 1] - centers[n + 1]) * normals[n + 1] + (xyz[3 * a + 2] - centers[n + 2]) * normals[n + 2]
        if (offA > tolerance || offA < -tolerance) { return }
        const offB = (xyz[3 * b] - centers[n]) * normals[n] + (xyz[3 * b + 1] - centers[n + 1]) * normals[n + 1] + (xyz[3 * b + 2] - centers[n + 2]) * normals[n + 2]
        if (offB > tolerance || offB < -tolerance) { return }
        if (inside(a, b, f)) { pairs.push(e, f) }
    }
    for (let e = 0; e < edgeCount; e++)
    {
        const a = edgeVertices[2 * e], b = edgeVertices[2 * e + 1]
        if (edgeMiddle[e] >= 0 || a === b) { continue }
        // its own faces are not landed on
        for (let i = t.edgeCornerStart[e]; i < t.edgeCornerStart[e + 1]; i++) { tried[t.cornerFace[t.edgeCorners[i]]] = e }
        for (let i = 0; i < wide.length; i++) { tryFace(e, a, b, wide[i]) }
        for (let k = 0; k < 3; k++)
        {
            const p = xyz[3 * a + grid.axes[k]], q = xyz[3 * b + grid.axes[k]]
            box[k] = p < q ? p : q; box[3 + k] = p < q ? q : p
        }
        // an edge through very many cells: all faces are fewer
        if (cellsOfBox() > Math.max(MANY, flat.length)) { for (let i = 0; i < flat.length; i++) { tryFace(e, a, b, flat[i]) }; continue }
        for (let u = range[0]; u <= range[3]; u++) for (let v = range[1]; v <= range[4]; v++) for (let w = range[2]; w <= range[5]; w++)
        {
            const slot = grid.slot(u, v, w)
            for (let i = start[slot]; i < start[slot + 1]; i++) { tryFace(e, a, b, items[i]) }
        }
    }
    return done()
}
