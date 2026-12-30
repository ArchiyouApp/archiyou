/**
 * build.ts — loops of points and loose lines in, a connected structure out.
 *
 * Everything is indices in flat arrays. A CORNER is one step of one loop of one face: it has the
 * vertex it starts at, the edge it runs along, and its face. Corners are half-edges: where exactly
 * two meet on an edge they are each other's `twin`. An edge itself takes any number of corners, so
 * a loose beam (none), an open side (one) and three panels on one line are all ordinary.
 *
 * AN EDGE IS ITS TWO ENDS AND, WHEN CURVED, ITS MIDDLE. That one rule serves both kernels: a full
 * circle has one end and a middle, two arcs between the same ends have two middles, and the shared
 * edge of two shapes is found without either kernel knowing about the other shape.
 *
 * THE ORDER IS THE MODEL'S OWN. Vertices are numbered by place, edges by their vertices, faces by
 * their loops, so the same model gives the same numbers in whatever order the kernel lists it (the
 * mesh kernel does not list merged faces in the same order twice).
 *
 * Plain `for` loops on typed arrays on purpose, see weld.ts.
 */

import { H1, H2, H3, orderByPlace, powerOfTwo, weldPoints } from './weld'

/** What a kernel adapter hands over. Points may repeat, they are welded. */
export interface TopologyInput
{
    /** x, y, z per point */
    coords: Float64Array
    /** Loops, one after another: per corner the point it starts at */
    corners?: Uint32Array
    /** Corners per loop */
    loopSizes?: Uint32Array
    /** Loops per face, its outside first. Left out: one each */
    faceLoops?: Uint32Array
    /** Per corner the middle of its edge, as a point, or -1 for a straight one */
    cornerMiddles?: Int32Array
    /** Per corner its own number for the edge, into `curves` */
    cornerCurves?: Int32Array
    /** Loose lines: pairs of points */
    lines?: Uint32Array
    lineMiddles?: Int32Array
    lineCurves?: Int32Array
    /** Per line whether it is a link: not drawn, but put between two lines that pass each other */
    lineLinks?: Uint8Array
    /** Lengths and the like of curved edges */
    curves?: Array<CurveInfo>
    /** Faces a kernel knows more of than their corners */
    faces?: Array<FaceInfo | undefined>
    /** What every face, line and point came from: an index of the caller's */
    faceSources?: Int32Array
    lineSources?: Int32Array
}

export interface CurveInfo
{
    length: number
    /** The edge as a new shape */
    make: () => any
}

export interface FaceInfo
{
    normal: [number, number, number]
    area: number
    center: [number, number, number]
    /** False for a curved surface: no plane to measure to */
    flat: boolean
    /** nx, ny, nz, tx, ty, tz per corner: the surface's normal and the edge's direction at the
     *  middle of the edge. For a curved face or edge, where they differ from place to place. */
    atEdges?: Float64Array
    /** The face as a new shape */
    make: () => any
}

export interface TopologyArrays
{
    vertexCount: number
    edgeCount: number
    faceCount: number
    loopCount: number
    xyz: Float64Array
    /** Two vertices per edge, the lower first */
    edgeVertices: Uint32Array
    /** The middle of a curved edge, as an index in `middles`, else -1 */
    edgeMiddle: Int32Array
    middles: Float64Array
    edgeCurve: Int32Array
    edgeSource: Int32Array
    /** Whether a line was given for it, and not only a face */
    edgeDrawn: Uint8Array
    /** Whether it is a link between two lines that pass each other, and nothing else */
    edgeLink: Uint8Array
    /** Every shape an edge is of, per edge: the lines that were drawn there first, then the faces */
    edgeSourceStart: Uint32Array
    edgeSources: Int32Array
    /** How many of those are lines: more than one where lines lie on top of each other */
    edgeLines: Uint8Array
    faceLoopStart: Uint32Array
    loopStart: Uint32Array
    cornerVertex: Uint32Array
    cornerEdge: Uint32Array
    cornerFace: Uint32Array
    cornerLoop: Uint32Array
    /** The corner on the other side of the edge, or -1 */
    twin: Int32Array
    /** The corner as it was given, to find what the kernel said of it */
    cornerGiven: Uint32Array
    /** The face as it was given */
    faceGiven: Uint32Array
    faceSource: Int32Array
    edgeCornerStart: Uint32Array
    edgeCorners: Uint32Array
    vertexEdgeStart: Uint32Array
    vertexEdges: Uint32Array
    /** The vertex of every point given */
    vertexOf: Uint32Array
}

/** Lists per item from counts per item: [2, 0, 3] becomes [0, 2, 2, 5] */
function starts(counts: Uint32Array): Uint32Array
{
    const out = new Uint32Array(counts.length + 1)
    for (let i = 0; i < counts.length; i++) { out[i + 1] = out[i] + counts[i] }
    return out
}

export function buildTopology(input: TopologyInput, tolerance: number): TopologyArrays
{
    const corners = input.corners ?? new Uint32Array(0)
    const loopSizes = input.loopSizes ?? new Uint32Array(0)
    const faceLoops = input.faceLoops ?? new Uint32Array(loopSizes.length).fill(1)
    const lines = input.lines ?? new Uint32Array(0)

    //// VERTICES, numbered by place

    const welded = weldPoints(input.coords, tolerance)
    // a middle is welded with the rest, so that shared arcs agree on it, but it is no vertex
    const isEnd = new Uint8Array(welded.count)
    if (input.cornerMiddles || input.lineMiddles)
    {
        const onlyMiddle = new Uint8Array(welded.vertexOf.length)
        input.cornerMiddles?.forEach(m => { if (m >= 0) { onlyMiddle[m] = 1 } })
        input.lineMiddles?.forEach(m => { if (m >= 0) { onlyMiddle[m] = 1 } })
        for (let i = 0; i < onlyMiddle.length; i++) { if (!onlyMiddle[i]) { isEnd[welded.vertexOf[i]] = 1 } }
    }
    else { isEnd.fill(1) }
    const order = orderByPlace(welded.xyz, tolerance)
    const vertexNumber = new Uint32Array(welded.count), middleNumber = new Int32Array(welded.count).fill(-1)
    const xyz = new Float64Array(welded.count * 3)
    let vertexCount = 0
    for (let k = 0; k < order.length; k++)
    {
        const w = order[k]
        if (!isEnd[w]) { continue }
        xyz[3 * vertexCount] = welded.xyz[3 * w]; xyz[3 * vertexCount + 1] = welded.xyz[3 * w + 1]; xyz[3 * vertexCount + 2] = welded.xyz[3 * w + 2]
        vertexNumber[w] = vertexCount++
    }
    const vertexOf = new Uint32Array(welded.vertexOf.length)
    for (let i = 0; i < vertexOf.length; i++) { vertexOf[i] = vertexNumber[welded.vertexOf[i]] }
    const middles: number[] = []
    const middleOf = (point: number): number =>
    {
        if (point < 0) { return -1 }
        const w = welded.vertexOf[point]
        if (middleNumber[w] < 0)
        {
            middleNumber[w] = middles.length / 3
            middles.push(welded.xyz[3 * w], welded.xyz[3 * w + 1], welded.xyz[3 * w + 2])
        }
        return middleNumber[w]
    }

    //// EDGES, found through a table on their ends and middle

    const most = corners.length + lines.length / 2
    const capacity = powerOfTwo(most * 2 + 16), mask = capacity - 1
    const table = new Int32Array(capacity).fill(-1)
    const rawEnds = new Uint32Array(most * 2), rawMiddle = new Int32Array(most), rawCurve = new Int32Array(most), rawSource = new Int32Array(most)
    const rawDrawn = new Uint8Array(most), rawLink = new Uint8Array(most), rawLines = new Uint8Array(most)
    // an edge of more than one shape: edge and source, for the few that are
    const also: number[] = []
    let edgeCount = 0
    const edgeOf = (a: number, b: number, middle: number, curve: number, source: number): number =>
    {
        const lo = a < b ? a : b, hi = a < b ? b : a
        let h = (Math.imul(lo, H1) ^ Math.imul(hi, H2) ^ Math.imul(middle + 1, H3)) & mask
        for (;;)
        {
            const e = table[h]
            if (e < 0)
            {
                table[h] = edgeCount
                rawEnds[2 * edgeCount] = lo; rawEnds[2 * edgeCount + 1] = hi
                rawMiddle[edgeCount] = middle; rawCurve[edgeCount] = curve; rawSource[edgeCount] = source
                return edgeCount++
            }
            if (rawEnds[2 * e] === lo && rawEnds[2 * e + 1] === hi && rawMiddle[e] === middle)
            {
                if (rawSource[e] < 0) { rawSource[e] = source }
                else if (source >= 0 && source !== rawSource[e]) { also.push(e, source) }
                return e
            }
            h = (h + 1) & mask
        }
    }

    // Lines first: an edge that was drawn has that line as its source, not a face that uses it
    for (let i = 0; i < lines.length / 2; i++)
    {
        const a = vertexOf[lines[2 * i]], b = vertexOf[lines[2 * i + 1]], middle = middleOf(input.lineMiddles?.[i] ?? -1)
        if (a === b && middle < 0) { continue }
        const e = edgeOf(a, b, middle, input.lineCurves?.[i] ?? -1, input.lineSources?.[i] ?? -1)
        // a link is one as long as nothing was drawn there
        if (!input.lineLinks?.[i]) { rawLink[e] = 0 }
        else if (!rawDrawn[e]) { rawLink[e] = 1 }
        rawDrawn[e] = 1
        if (rawSource[e] >= 0) { rawLines[e] = 1 }
    }
    const lineSources = also.length

    //// LOOPS: corners without length dropped, loops that enclose nothing dropped

    const rawVertex = new Uint32Array(corners.length), rawEdge = new Uint32Array(corners.length), rawGiven = new Uint32Array(corners.length)
    const rawLoopStart = new Uint32Array(loopSizes.length + 1), rawFaceLoopStart = new Uint32Array(faceLoops.length + 1)
    const rawFaceGiven = new Uint32Array(faceLoops.length)
    let at = 0, read = 0, loopCount = 0, faceCount = 0, loopRead = 0
    for (let f = 0; f < faceLoops.length; f++)
    {
        const firstLoop = loopCount
        let outside = true
        for (let l = 0; l < faceLoops[f]; l++, loopRead++)
        {
            const size = loopSizes[loopRead], begin = at
            let curved = false
            for (let k = 0; k < size; k++)
            {
                const c = read + k, a = vertexOf[corners[c]], b = vertexOf[corners[k + 1 < size ? c + 1 : read]]
                const middle = middleOf(input.cornerMiddles?.[c] ?? -1)
                if (a === b && middle < 0) { continue }
                curved ||= middle >= 0
                rawVertex[at] = a
                rawEdge[at] = edgeOf(a, b, middle, input.cornerCurves?.[c] ?? -1, input.faceSources?.[f] ?? -1)
                // the side of a face that was given is no link. Of a region between lines it stays one
                if ((input.faceSources?.[f] ?? -1) >= 0) { rawLink[rawEdge[at]] = 0 }
                rawGiven[at++] = c
            }
            read += size
            if (outside && l > 0) { at = begin; continue }  // holes of a face that is gone
            if (curved ? at === begin : at - begin < 3) { at = begin; continue }
            outside = false
            rawLoopStart[++loopCount] = at
        }
        if (loopCount > firstLoop) { rawFaceGiven[faceCount] = f; rawFaceLoopStart[++faceCount] = loopCount }
    }
    const cornerCount = at

    //// EDGES numbered by their vertices

    const perVertex = new Uint32Array(vertexCount)
    for (let e = 0; e < edgeCount; e++) { perVertex[rawEnds[2 * e]]++ }
    const bucket = starts(perVertex), fill = bucket.slice(0, vertexCount), byVertex = new Uint32Array(edgeCount)
    for (let e = 0; e < edgeCount; e++) { byVertex[fill[rawEnds[2 * e]]++] = e }
    const middleKey = (e: number, axis: number) => rawMiddle[e] < 0 ? -Infinity : middles[3 * rawMiddle[e] + axis]
    const compareEdges = (a: number, b: number) => (rawEnds[2 * a + 1] - rawEnds[2 * b + 1])
        || (rawMiddle[a] === rawMiddle[b] ? 0 : rawMiddle[a] < 0 ? -1 : rawMiddle[b] < 0 ? 1
            : (middleKey(a, 2) - middleKey(b, 2)) || (middleKey(a, 1) - middleKey(b, 1)) || (middleKey(a, 0) - middleKey(b, 0)))
    for (let v = 0; v < vertexCount; v++) { sortRange(byVertex, bucket[v], bucket[v + 1], compareEdges) }
    const edgeNumber = new Uint32Array(edgeCount)
    const edgeVertices = new Uint32Array(edgeCount * 2), edgeMiddle = new Int32Array(edgeCount), edgeCurve = new Int32Array(edgeCount)
    const edgeSource = new Int32Array(edgeCount), edgeDrawn = new Uint8Array(edgeCount), edgeLink = new Uint8Array(edgeCount)
    for (let k = 0; k < edgeCount; k++)
    {
        const e = byVertex[k]
        edgeNumber[e] = k
        edgeVertices[2 * k] = rawEnds[2 * e]; edgeVertices[2 * k + 1] = rawEnds[2 * e + 1]
        edgeMiddle[k] = rawMiddle[e]; edgeCurve[k] = rawCurve[e]; edgeSource[k] = rawSource[e]; edgeDrawn[k] = rawDrawn[e]; edgeLink[k] = rawLink[e]
    }

    //// THE SHAPES of every edge: its first, and the few it has besides

    const others = new Map<number, number[]>(), edgeLines = new Uint8Array(edgeCount)
    for (let i = 0; i < also.length; i += 2)
    {
        const k = edgeNumber[also[i]], list = others.get(k) ?? []
        if (!list.length) { others.set(k, list) }
        if (!list.includes(also[i + 1]))
        {
            list.push(also[i + 1])
            if (i < lineSources && edgeLines[k] < 254) { edgeLines[k]++ }
        }
    }
    const perEdgeSource = new Uint32Array(edgeCount)
    for (let k = 0; k < edgeCount; k++)
    {
        perEdgeSource[k] = (edgeSource[k] >= 0 ? 1 : 0) + (others.get(k)?.length ?? 0)
    }
    for (let e = 0; e < edgeCount; e++) { edgeLines[edgeNumber[e]] += rawLines[e] }
    const edgeSourceStart = starts(perEdgeSource), edgeSources = new Int32Array(edgeSourceStart[edgeCount])
    for (let k = 0; k < edgeCount; k++)
    {
        if (edgeSource[k] >= 0) { edgeSources[edgeSourceStart[k]] = edgeSource[k] }
        others.get(k)?.forEach((source, i) => { edgeSources[edgeSourceStart[k] + 1 + i] = source })
    }

    //// FACES numbered by their first loop, and every loop from its lowest vertex on

    const firstCorner = new Uint32Array(loopCount)
    for (let l = 0; l < loopCount; l++)
    {
        let best = rawLoopStart[l]
        for (let c = best + 1; c < rawLoopStart[l + 1]; c++)
        {
            if (rawVertex[c] < rawVertex[best] || (rawVertex[c] === rawVertex[best] && edgeNumber[rawEdge[c]] < edgeNumber[rawEdge[best]])) { best = c }
        }
        firstCorner[l] = best
    }
    const step = (l: number, k: number) =>
    {
        const c = firstCorner[l] + k
        return c < rawLoopStart[l + 1] ? c : c - (rawLoopStart[l + 1] - rawLoopStart[l])
    }
    const compareLoops = (l: number, m: number): number =>
    {
        const sizeL = rawLoopStart[l + 1] - rawLoopStart[l], sizeM = rawLoopStart[m + 1] - rawLoopStart[m]
        for (let k = 0; k < sizeL && k < sizeM; k++)
        {
            const c = step(l, k), d = step(m, k)
            const by = (rawVertex[c] - rawVertex[d]) || (edgeNumber[rawEdge[c]] - edgeNumber[rawEdge[d]])
            if (by) { return by }
        }
        return sizeL - sizeM
    }
    perVertex.fill(0)
    for (let f = 0; f < faceCount; f++) { perVertex[rawVertex[firstCorner[rawFaceLoopStart[f]]]]++ }
    const faceBucket = starts(perVertex), faceFill = faceBucket.slice(0, vertexCount), faceOrder = new Uint32Array(faceCount)
    for (let f = 0; f < faceCount; f++) { faceOrder[faceFill[rawVertex[firstCorner[rawFaceLoopStart[f]]]]++] = f }
    const compareFaces = (f: number, g: number) => compareLoops(rawFaceLoopStart[f], rawFaceLoopStart[g])
    for (let v = 0; v < vertexCount; v++) { sortRange(faceOrder, faceBucket[v], faceBucket[v + 1], compareFaces) }

    const faceLoopStart = new Uint32Array(faceCount + 1), loopStart = new Uint32Array(loopCount + 1)
    const cornerVertex = new Uint32Array(cornerCount), cornerEdge = new Uint32Array(cornerCount), cornerGiven = new Uint32Array(cornerCount)
    const cornerFace = new Uint32Array(cornerCount), cornerLoop = new Uint32Array(cornerCount)
    const faceSource = new Int32Array(faceCount), faceGiven = new Uint32Array(faceCount)
    let loop = 0
    at = 0
    for (let k = 0; k < faceCount; k++)
    {
        const f = faceOrder[k], begin = rawFaceLoopStart[f], end = rawFaceLoopStart[f + 1]
        const loops = Array.from({ length: end - begin }, (_, i) => begin + i)
        if (loops.length > 2)
        {
            const holes = loops.splice(1).sort(compareLoops)
            loops.push(...holes)
        }
        for (const l of loops)
        {
            const size = rawLoopStart[l + 1] - rawLoopStart[l]
            for (let i = 0; i < size; i++, at++)
            {
                const c = step(l, i)
                cornerVertex[at] = rawVertex[c]; cornerEdge[at] = edgeNumber[rawEdge[c]]; cornerGiven[at] = rawGiven[c]
                cornerFace[at] = k; cornerLoop[at] = loop
            }
            loopStart[++loop] = at
        }
        faceLoopStart[k + 1] = loop
        faceGiven[k] = rawFaceGiven[f]
        faceSource[k] = input.faceSources?.[rawFaceGiven[f]] ?? -1
    }

    //// WHO IS NEXT TO WHOM

    const perEdge = new Uint32Array(edgeCount)
    for (let c = 0; c < cornerCount; c++) { perEdge[cornerEdge[c]]++ }
    const edgeCornerStart = starts(perEdge), edgeFill = edgeCornerStart.slice(0, edgeCount), edgeCorners = new Uint32Array(cornerCount)
    for (let c = 0; c < cornerCount; c++) { edgeCorners[edgeFill[cornerEdge[c]]++] = c }
    const twin = new Int32Array(cornerCount).fill(-1)
    for (let e = 0; e < edgeCount; e++)
    {
        const first = edgeCornerStart[e]
        if (edgeCornerStart[e + 1] - first !== 2) { continue }
        twin[edgeCorners[first]] = edgeCorners[first + 1]
        twin[edgeCorners[first + 1]] = edgeCorners[first]
    }
    perVertex.fill(0)
    for (let e = 0; e < edgeCount; e++)
    {
        perVertex[edgeVertices[2 * e]]++
        if (edgeVertices[2 * e] !== edgeVertices[2 * e + 1]) { perVertex[edgeVertices[2 * e + 1]]++ }
    }
    const vertexEdgeStart = starts(perVertex), vertexFill = vertexEdgeStart.slice(0, vertexCount)
    const vertexEdges = new Uint32Array(vertexEdgeStart[vertexCount])
    for (let e = 0; e < edgeCount; e++)
    {
        vertexEdges[vertexFill[edgeVertices[2 * e]]++] = e
        if (edgeVertices[2 * e] !== edgeVertices[2 * e + 1]) { vertexEdges[vertexFill[edgeVertices[2 * e + 1]]++] = e }
    }

    return {
        vertexCount, edgeCount, faceCount, loopCount,
        xyz: xyz.slice(0, vertexCount * 3), edgeVertices, edgeMiddle, middles: Float64Array.from(middles), edgeCurve, edgeSource, edgeDrawn, edgeLink,
        edgeSourceStart, edgeSources, edgeLines,
        faceLoopStart, loopStart, cornerVertex, cornerEdge, cornerFace, cornerLoop, twin, cornerGiven, faceGiven, faceSource,
        edgeCornerStart, edgeCorners, vertexEdgeStart, vertexEdges, vertexOf,
    }
}

/** The lines that were drawn, to hand in again: one for every line an edge is of, or one without a
 *  source */
export function drawnLines(t: TopologyArrays): { edges: number[], sources: number[] }
{
    const edges: number[] = [], sources: number[] = []
    for (let e = 0; e < t.edgeCount; e++)
    {
        if (!t.edgeDrawn[e]) { continue }
        const first = t.edgeSourceStart[e]
        for (let i = 0; i < Math.max(1, t.edgeLines[e]); i++) { edges.push(e); sources.push(t.edgeLines[e] ? t.edgeSources[first + i] : -1) }
    }
    return { edges, sources }
}

/** Sort a short stretch of an array in place. Around one vertex there are a handful of edges, so
 *  inserting is fastest; a hub with very many goes through the real sort. */
function sortRange(list: Uint32Array, from: number, to: number, compare: (a: number, b: number) => number): void
{
    if (to - from > 32) { list.subarray(from, to).sort(compare); return }
    for (let i = from + 1; i < to; i++)
    {
        const item = list[i]
        let k = i
        while (k > from && compare(list[k - 1], item) > 0) { list[k] = list[k - 1]; k-- }
        list[k] = item
    }
}
