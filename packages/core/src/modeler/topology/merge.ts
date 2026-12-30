/**
 * merge.ts — faces in one plane become one face, and corners halfway a straight edge go.
 *
 * The mesh kernel does most of this itself, but not where a boolean cut a face with a hole in it to
 * pieces: the top of a plate with two holes comes as seventy. Neighbours in one plane are taken
 * together here and the outline of the whole is walked, which gives its holes too.
 *
 * Plain `for` loops on typed arrays on purpose, see weld.ts.
 */

import { drawnLines, type TopologyArrays, type TopologyInput } from './build'
import { faceMeasures, nextCorner } from './measure'

/** The same model with less in it, or null when there is nothing to leave out.
 *  @param own per face as given: whether it may be merged, with others of the same source
 *  @param pins vertices that have to stay */
export function mergeFlat(input: TopologyInput, t: TopologyArrays, own: boolean[], pins: number[], tolerance: number): TopologyInput | null
{
    const { faceCount, cornerFace, cornerVertex, twin, loopStart, faceLoopStart, xyz, faceGiven, faceSource } = t
    const { normals, areas } = faceMeasures(t, [])

    //// GROUPS of neighbours in one plane, from the largest face on

    /** Every corner of face g in the plane of face f, and facing the same way */
    const inPlane = (f: number, g: number): boolean =>
    {
        const nx = normals[3 * f], ny = normals[3 * f + 1], nz = normals[3 * f + 2]
        if (nx * normals[3 * g] + ny * normals[3 * g + 1] + nz * normals[3 * g + 2] < 0) { return false }
        const o = 3 * cornerVertex[loopStart[faceLoopStart[f]]]
        for (let c = loopStart[faceLoopStart[g]]; c < loopStart[faceLoopStart[g + 1]]; c++)
        {
            const v = 3 * cornerVertex[c]
            if (Math.abs((xyz[v] - xyz[o]) * nx + (xyz[v + 1] - xyz[o + 1]) * ny + (xyz[v + 2] - xyz[o + 2]) * nz) > tolerance * 2) { return false }
        }
        return true
    }
    const facing = (c: number): number => twin[c] >= 0 && cornerVertex[twin[c]] !== cornerVertex[c] ? twin[c] : -1
    if (!mayMerge(t, normals, areas, own, facing)) { return null }
    const group = new Int32Array(faceCount).fill(-1)
    const bySize = Uint32Array.from({ length: faceCount }, (_, f) => f).sort((f, g) => areas[g] - areas[f] || f - g)
    const members = new Map<number, number[]>()
    for (let k = 0; k < faceCount; k++)
    {
        const seed = bySize[k]
        if (group[seed] >= 0) { continue }
        group[seed] = seed
        if (!own[faceGiven[seed]]) { continue }
        const queue = [seed]
        for (let head = 0; head < queue.length; head++)
        {
            const f = queue[head]
            for (let c = loopStart[faceLoopStart[f]]; c < loopStart[faceLoopStart[f + 1]]; c++)
            {
                const other = facing(c)
                if (other < 0) { continue }
                const g = cornerFace[other]
                if (group[g] >= 0 || !own[faceGiven[g]] || faceSource[g] !== faceSource[seed] || !inPlane(seed, g)) { continue }
                group[g] = seed
                queue.push(g)
            }
        }
        if (queue.length > 1) { members.set(seed, queue) }
    }

    //// OUTLINES of the groups

    const faces: Array<{ source: number, own: boolean, loops: number[][] }> = []  // loops of corners
    const asIs = (f: number) => faces.push({
        source: faceSource[f], own: own[faceGiven[f]],
        loops: Array.from({ length: faceLoopStart[f + 1] - faceLoopStart[f] }, (_, i) =>
        {
            const l = faceLoopStart[f] + i
            return Array.from({ length: loopStart[l + 1] - loopStart[l] }, (_, k) => loopStart[l] + k)
        }),
    })
    for (let f = 0; f < faceCount; f++)
    {
        if (group[f] !== f) { continue }
        const together = members.get(f)
        if (!together) { asIs(f); continue }
        const inner = (c: number) => { const other = facing(c); return other >= 0 && group[cornerFace[other]] === f }
        const seen = new Set<number>(), loops: number[][] = []
        together.forEach(g =>
        {
            for (let first = loopStart[faceLoopStart[g]]; first < loopStart[faceLoopStart[g + 1]]; first++)
            {
                if (seen.has(first) || inner(first)) { continue }
                const loop: number[] = []
                for (let c = first; !seen.has(c);)
                {
                    seen.add(c)
                    loop.push(c)
                    c = nextCorner(t, c)
                    while (inner(c)) { c = nextCorner(t, twin[c]) }
                }
                loops.push(loop)
            }
        })
        const area = (loop: number[]) => loop.reduce((sum, c, i) =>
        {
            const o = 3 * cornerVertex[loop[0]], a = 3 * cornerVertex[c], b = 3 * cornerVertex[loop[(i + 1) % loop.length]]
            const ax = xyz[a] - xyz[o], ay = xyz[a + 1] - xyz[o + 1], az = xyz[a + 2] - xyz[o + 2]
            const bx = xyz[b] - xyz[o], by = xyz[b + 1] - xyz[o + 1], bz = xyz[b + 2] - xyz[o + 2]
            return sum + (ay * bz - az * by) * normals[3 * f] + (az * bx - ax * bz) * normals[3 * f + 1] + (ax * by - ay * bx) * normals[3 * f + 2]
        }, 0)
        const outsides = loops.filter(loop => area(loop) > 0)
        // one outside, or it is no face: then leave the pieces as they were
        if (outsides.length !== 1) { together.forEach(asIs); continue }
        faces.push({ source: faceSource[f], own: true, loops: [outsides[0], ...loops.filter(loop => loop !== outsides[0])] })
    }

    //// CORNERS halfway a straight edge, for every face that has them

    const { vertexCount, edgeCount, edgeDrawn, edgeVertices } = t
    const stays = new Uint8Array(vertexCount), before = new Int32Array(vertexCount).fill(-1), after = new Int32Array(vertexCount).fill(-1)
    pins.forEach(v => { stays[v] = 1 })
    for (let e = 0; e < edgeCount; e++) { if (edgeDrawn[e]) { stays[edgeVertices[2 * e]] = 1; stays[edgeVertices[2 * e + 1]] = 1 } }
    faces.forEach(face => face.loops.forEach(loop => loop.forEach((c, i) =>
    {
        const v = cornerVertex[c]
        const p = cornerVertex[loop[(i || loop.length) - 1]], q = cornerVertex[loop[(i + 1) % loop.length]]
        if (stays[v]) { return }
        if (!face.own) { stays[v] = 1; return }
        if (before[v] >= 0)
        {
            // met before: with the same two on either side, or it is a real corner
            if (!((before[v] === p && after[v] === q) || (before[v] === q && after[v] === p))) { stays[v] = 1 }
            return
        }
        before[v] = p; after[v] = q
        const dx = xyz[3 * q] - xyz[3 * p], dy = xyz[3 * q + 1] - xyz[3 * p + 1], dz = xyz[3 * q + 2] - xyz[3 * p + 2]
        const ex = xyz[3 * v] - xyz[3 * p], ey = xyz[3 * v + 1] - xyz[3 * p + 1], ez = xyz[3 * v + 2] - xyz[3 * p + 2]
        const l2 = dx * dx + dy * dy + dz * dz, along = l2 ? (ex * dx + ey * dy + ez * dz) / l2 : -1
        if (!(along > 0 && along < 1) || Math.hypot(ex - along * dx, ey - along * dy, ez - along * dz) > tolerance) { stays[v] = 1 }
    })))
    const goes = (v: number) => before[v] >= 0 && !stays[v]
    if (!members.size && !before.some((_, v) => goes(v))) { return null }

    //// AS INPUT AGAIN

    const coords: number[] = [], number = new Int32Array(vertexCount).fill(-1)
    const point = (v: number): number =>
    {
        if (number[v] < 0) { number[v] = coords.push(xyz[3 * v], xyz[3 * v + 1], xyz[3 * v + 2]) / 3 - 1 }
        return number[v]
    }
    const middle = (m: number): number => m < 0 ? -1 : coords.push(t.middles[3 * m], t.middles[3 * m + 1], t.middles[3 * m + 2]) / 3 - 1
    pins.forEach(point)
    const corners: number[] = [], loopSizes: number[] = []
    faces.forEach(face => face.loops.forEach(loop =>
    {
        const kept = loop.filter(c => !goes(cornerVertex[c]))
        kept.forEach(c => corners.push(point(cornerVertex[c])))
        loopSizes.push(kept.length)
    }))
    const { edges: drawn, sources } = drawnLines(t)
    return {
        ...input,
        lines: Uint32Array.from(drawn.flatMap(e => [point(edgeVertices[2 * e]), point(edgeVertices[2 * e + 1])])),
        lineMiddles: Int32Array.from(drawn, e => middle(t.edgeMiddle[e])),
        lineCurves: Int32Array.from(drawn, e => t.edgeCurve[e]),
        lineSources: Int32Array.from(sources),
        lineLinks: Uint8Array.from(drawn, e => t.edgeLink[e]),
        coords: Float64Array.from(coords),
        corners: Uint32Array.from(corners), cornerMiddles: undefined, cornerCurves: undefined,
        loopSizes: Uint32Array.from(loopSizes), faceLoops: Uint32Array.from(faces, face => face.loops.length),
        faceSources: Int32Array.from(faces, face => face.source),
    }
}

/** Whether there is any reason to look further: neighbours that are nearly in one plane, or a corner
 *  with two edges. Without curves or slivers most models have neither, and are done here. */
function mayMerge(t: TopologyArrays, normals: Float64Array, areas: Float64Array, own: boolean[], facing: (c: number) => number): boolean
{
    for (let v = 0; v < t.vertexCount; v++) { if (t.vertexEdgeStart[v + 1] - t.vertexEdgeStart[v] === 2) { return true } }
    // the normal of a face without width says nothing
    for (let f = 0; f < t.faceCount; f++) { if (own[t.faceGiven[f]] && isThin(t, areas[f], f)) { return true } }
    for (let c = 0; c < t.cornerVertex.length; c++)
    {
        const other = facing(c)
        if (other < 0 || !own[t.faceGiven[t.cornerFace[c]]]) { continue }
        const f = 3 * t.cornerFace[c], g = 3 * t.cornerFace[other]
        if (normals[f] * normals[g] + normals[f + 1] * normals[g + 1] + normals[f + 2] * normals[g + 2] > 1 - 1e-6) { return true }
    }
    return false
}

/** Whether a face is so narrow that its normal can not be relied on */
function isThin(t: TopologyArrays, area: number, f: number): boolean
{
    const { loopStart, faceLoopStart, cornerVertex, xyz } = t
    const from = loopStart[faceLoopStart[f]], to = loopStart[faceLoopStart[f] + 1], a = 3 * cornerVertex[from]
    let long = 0
    for (let c = from + 1; c < to; c++)
    {
        const b = 3 * cornerVertex[c], x = xyz[b] - xyz[a], y = xyz[b + 1] - xyz[a + 1], z = xyz[b + 2] - xyz[a + 2]
        long = Math.max(long, x * x + y * y + z * z)
    }
    return area < 1e-4 * long
}
