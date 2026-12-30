/**
 * measure.ts — lengths, areas, normals and angles on the arrays of build.ts.
 *
 * Plain `for` loops on typed arrays on purpose, see weld.ts.
 */

import type { CurveInfo, FaceInfo, TopologyArrays } from './build'

/** The corner after this one in its loop */
export function nextCorner(t: TopologyArrays, c: number): number
{
    const l = t.cornerLoop[c]
    return c + 1 < t.loopStart[l + 1] ? c + 1 : t.loopStart[l]
}

/** The corner before this one in its loop */
export function previousCorner(t: TopologyArrays, c: number): number
{
    const l = t.cornerLoop[c]
    return c > t.loopStart[l] ? c - 1 : t.loopStart[l + 1] - 1
}

export function edgeLengths(t: TopologyArrays, curves: Array<CurveInfo>): Float64Array
{
    const { edgeCount, edgeVertices, edgeCurve, edgeMiddle, xyz } = t, out = new Float64Array(edgeCount)
    for (let e = 0; e < edgeCount; e++)
    {
        const a = 3 * edgeVertices[2 * e], b = 3 * edgeVertices[2 * e + 1]
        out[e] = edgeMiddle[e] >= 0 ? curves[edgeCurve[e]].length : Math.hypot(xyz[a] - xyz[b], xyz[a + 1] - xyz[b + 1], xyz[a + 2] - xyz[b + 2])
    }
    return out
}

export interface FaceMeasures
{
    /** Unit normal per face, after the winding of its outside loop */
    normals: Float64Array
    areas: Float64Array
    centers: Float64Array
    /** Furthest a corner lies from the face's plane. NaN on a curved surface */
    planarity: Float64Array
}

/** Faces by their corners, or as the kernel gave them. The centre is that of the area. */
export function faceMeasures(t: TopologyArrays, known: Array<FaceInfo | undefined>): FaceMeasures
{
    const { faceCount, faceLoopStart, loopStart, cornerVertex, xyz, faceGiven } = t
    const normals = new Float64Array(faceCount * 3), areas = new Float64Array(faceCount)
    const centers = new Float64Array(faceCount * 3), planarity = new Float64Array(faceCount)
    for (let f = 0; f < faceCount; f++)
    {
        const info = known[faceGiven[f]]
        const from = loopStart[faceLoopStart[f]], to = loopStart[faceLoopStart[f + 1]]
        const origin = 3 * cornerVertex[from], ox = xyz[origin], oy = xyz[origin + 1], oz = xyz[origin + 2]
        if (info)
        {
            normals.set(info.normal, 3 * f); centers.set(info.center, 3 * f); areas[f] = info.area
        }
        else
        {
            // twice the area as a vector: the outside, less its holes, which run the other way
            let nx = 0, ny = 0, nz = 0
            for (let l = faceLoopStart[f]; l < faceLoopStart[f + 1]; l++)
            {
                const begin = loopStart[l], end = loopStart[l + 1]
                for (let c = begin; c < end; c++)
                {
                    const a = 3 * cornerVertex[c], b = 3 * cornerVertex[c + 1 < end ? c + 1 : begin]
                    const ax = xyz[a] - ox, ay = xyz[a + 1] - oy, az = xyz[a + 2] - oz, bx = xyz[b] - ox, by = xyz[b + 1] - oy, bz = xyz[b + 2] - oz
                    nx += ay * bz - az * by; ny += az * bx - ax * bz; nz += ax * by - ay * bx
                }
            }
            const size = Math.hypot(nx, ny, nz)
            if (size > 0) { nx /= size; ny /= size; nz /= size }
            let cx = 0, cy = 0, cz = 0, total = 0
            for (let l = faceLoopStart[f]; l < faceLoopStart[f + 1]; l++)
            {
                const begin = loopStart[l], end = loopStart[l + 1]
                for (let c = begin; c < end; c++)
                {
                    const a = 3 * cornerVertex[c], b = 3 * cornerVertex[c + 1 < end ? c + 1 : begin]
                    const ax = xyz[a] - ox, ay = xyz[a + 1] - oy, az = xyz[a + 2] - oz, bx = xyz[b] - ox, by = xyz[b + 1] - oy, bz = xyz[b + 2] - oz
                    const w = (ay * bz - az * by) * nx + (az * bx - ax * bz) * ny + (ax * by - ay * bx) * nz
                    cx += w * (ax + bx); cy += w * (ay + by); cz += w * (az + bz); total += w
                }
            }
            normals[3 * f] = nx; normals[3 * f + 1] = ny; normals[3 * f + 2] = nz
            areas[f] = size / 2
            centers[3 * f] = ox + (total ? cx / (3 * total) : 0)
            centers[3 * f + 1] = oy + (total ? cy / (3 * total) : 0)
            centers[3 * f + 2] = oz + (total ? cz / (3 * total) : 0)
        }
        if (info && !info.flat) { planarity[f] = NaN; continue }
        const nx = normals[3 * f], ny = normals[3 * f + 1], nz = normals[3 * f + 2]
        const cx = centers[3 * f], cy = centers[3 * f + 1], cz = centers[3 * f + 2]
        let low = Infinity, high = -Infinity
        for (let c = from; c < to; c++)
        {
            const v = 3 * cornerVertex[c], d = (xyz[v] - cx) * nx + (xyz[v + 1] - cy) * ny + (xyz[v + 2] - cz) * nz
            if (d < low) { low = d }
            if (d > high) { high = d }
        }
        // to the plane in the middle of the corners, not the one through the centre
        planarity[f] = (high - low) / 2
    }
    return { normals, areas, centers, planarity }
}

/** The turn between the two faces of every edge, in degrees: 0 in one plane, positive where the
 *  model is convex, negative in an inner corner. At the middle of the edge where faces curve.
 *  NaN where there are not two faces, or where they do not run the same way round. */
export function edgeAngles(t: TopologyArrays, faces: FaceMeasures, known: Array<FaceInfo | undefined>, cornerInFace: (corner: number) => number): Float64Array
{
    const { edgeCount, edgeVertices, edgeCornerStart, edgeCorners, edgeMiddle, cornerVertex, cornerFace, faceGiven, cornerGiven, xyz } = t
    const out = new Float64Array(edgeCount).fill(NaN)
    const at = new Float64Array(6)
    for (let e = 0; e < edgeCount; e++)
    {
        const first = edgeCornerStart[e]
        if (edgeCornerStart[e + 1] - first !== 2) { continue }
        const c = edgeCorners[first], d = edgeCorners[first + 1], f = cornerFace[c], g = cornerFace[d]
        if (edgeMiddle[e] < 0 && cornerVertex[c] === cornerVertex[d]) { continue }
        const infoF = known[faceGiven[f]]?.atEdges, infoG = known[faceGiven[g]]?.atEdges
        let nx = faces.normals[3 * f], ny = faces.normals[3 * f + 1], nz = faces.normals[3 * f + 2]
        let mx = faces.normals[3 * g], my = faces.normals[3 * g + 1], mz = faces.normals[3 * g + 2]
        const from = 3 * cornerVertex[c], other = edgeVertices[2 * e] === cornerVertex[c] ? edgeVertices[2 * e + 1] : edgeVertices[2 * e], to = 3 * other
        let tx = xyz[to] - xyz[from], ty = xyz[to + 1] - xyz[from + 1], tz = xyz[to + 2] - xyz[from + 2]
        if (infoF)
        {
            at.set(infoF.subarray(6 * cornerInFace(c), 6 * cornerInFace(c) + 6))
            nx = at[0]; ny = at[1]; nz = at[2]; tx = at[3]; ty = at[4]; tz = at[5]
        }
        if (infoG)
        {
            const k = 6 * cornerInFace(d)
            mx = infoG[k]; my = infoG[k + 1]; mz = infoG[k + 2]
            // both along the edge the same way: these faces are not wound alike
            if (infoF && tx * infoG[k + 3] + ty * infoG[k + 4] + tz * infoG[k + 5] > 0) { continue }
        }
        const size = Math.hypot(tx, ty, tz) || 1
        const cross = ((ny * mz - nz * my) * tx + (nz * mx - nx * mz) * ty + (nx * my - ny * mx) * tz) / size
        out[e] = Math.atan2(cross, nx * mx + ny * my + nz * mz) * 180 / Math.PI
    }
    return out
}
