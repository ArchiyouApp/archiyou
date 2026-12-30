/**
 * Inputs for the topology tests and its benchmark (tests/bench/topology.bench.ts), with answers
 * that are known beforehand. Each gives what a kernel hands over at worst: every face and every
 * line with points of its own.
 */

import type { TopologyInput } from '../../src/modeler/topology/build'

/** Small seeded random generator, so every run measures the same input. */
export const random = (seed: number) => () =>
{
    seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const PHI = (1 + Math.sqrt(5)) / 2
const ICO_POINTS = [
    [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0], [0, -1, PHI], [0, 1, PHI],
    [0, -1, -PHI], [0, 1, -PHI], [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
]
const ICO_FACES = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
]

/** A geodesic sphere: every icosahedron face divided `frequency` times, the points pushed out to
 *  the sphere (Class I, equal division of the flat face). 20 x frequency^2 triangles, as a soup.
 *  `keep` leaves faces out by their centre, which is how a dome is cut from the sphere. */
export function geodesic(frequency: number, radius = 3000, keep?: (x: number, y: number, z: number) => boolean): TopologyInput
{
    const n = frequency
    const coords = new Float64Array(20 * n * n * 9)
    let at = 0, faces = 0
    const corner = new Float64Array(9)
    const point = (A: number[], B: number[], C: number[], i: number, j: number, slot: number) =>
    {
        const u = i / n, v = j / n
        const x = A[0] + (B[0] - A[0]) * u + (C[0] - A[0]) * v
        const y = A[1] + (B[1] - A[1]) * u + (C[1] - A[1]) * v
        const z = A[2] + (B[2] - A[2]) * u + (C[2] - A[2]) * v
        const s = radius / Math.hypot(x, y, z)
        corner[slot] = x * s; corner[slot + 1] = y * s; corner[slot + 2] = z * s
    }
    const emit = () =>
    {
        if (keep && !keep((corner[0] + corner[3] + corner[6]) / 3, (corner[1] + corner[4] + corner[7]) / 3, (corner[2] + corner[5] + corner[8]) / 3)) return
        coords.set(corner, at); at += 9; faces++
    }
    for (const [a, b, c] of ICO_FACES)
    {
        const A = ICO_POINTS[a], B = ICO_POINTS[b], C = ICO_POINTS[c]
        for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++)
        {
            point(A, B, C, i, j, 0); point(A, B, C, i + 1, j, 3); point(A, B, C, i, j + 1, 6); emit()
            if (i + j < n - 1) { point(A, B, C, i + 1, j, 0); point(A, B, C, i + 1, j + 1, 3); point(A, B, C, i, j + 1, 6); emit() }
        }
    }
    return faceInput(coords.slice(0, at), new Uint32Array(faces).fill(3))
}

/** A floorplan as wall centre lines: a rectangle cut into `rooms` rooms, each cut one wall from
 *  side to side of the room it divides. Every wall therefore ends in the middle of two other
 *  walls: nothing but T-junctions, which is what a drawn floorplan looks like. Turned by
 *  `degrees` so no coordinate is exact. Returns x,y,z pairs. */
export function floorplan(rooms: number, seed = 1, degrees = 0): Float64Array
{
    const rnd = random(seed)
    const side = Math.sqrt(rooms) * 4000
    const rects: number[][] = [[0, 0, side, side]]
    const walls: number[] = [0, 0, side, 0, side, 0, side, side, side, side, 0, side, 0, side, 0, 0]
    while (rects.length < rooms)
    {
        const pick = Math.floor(rnd() * rects.length)
        const [x0, y0, x1, y1] = rects[pick]
        const f = 0.35 + rnd() * 0.3
        if (x1 - x0 >= y1 - y0)
        {
            const x = x0 + (x1 - x0) * f
            walls.push(x, y0, x, y1)
            rects[pick] = [x0, y0, x, y1]; rects.push([x, y0, x1, y1])
        }
        else
        {
            const y = y0 + (y1 - y0) * f
            walls.push(x0, y, x1, y)
            rects[pick] = [x0, y0, x1, y]; rects.push([x0, y, x1, y1])
        }
    }
    const c = Math.cos(degrees * Math.PI / 180), s = Math.sin(degrees * Math.PI / 180)
    const coords = new Float64Array(walls.length / 2 * 3)
    for (let i = 0; i < walls.length / 2; i++)
    {
        coords[3 * i] = walls[2 * i] * c - walls[2 * i + 1] * s
        coords[3 * i + 1] = walls[2 * i] * s + walls[2 * i + 1] * c
    }
    return coords
}

/** A building frame: columns and beams on a grid of bays, one diagonal brace per bay in the
 *  front plane, and a mast on the roof: a chain of `mast` members that hangs on one node, so the
 *  number of bridges and cut vertices is known beforehand. Returns x,y,z pairs. */
export function frame(nx: number, ny: number, nz: number, mast = 50, bay = 5000, storey = 3000): Float64Array
{
    const members = (nx + 1) * (ny + 1) * nz + nx * (ny + 1) * nz + (nx + 1) * ny * nz + nx * nz + mast
    const coords = new Float64Array(members * 6)
    let at = 0
    const put = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) =>
    {
        coords[at++] = ax * bay; coords[at++] = ay * bay; coords[at++] = az * storey
        coords[at++] = bx * bay; coords[at++] = by * bay; coords[at++] = bz * storey
    }
    for (let k = 0; k < nz; k++)
    {
        for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) put(i, j, k, i, j, k + 1)
        for (let i = 0; i < nx; i++) for (let j = 0; j <= ny; j++) put(i, j, k + 1, i + 1, j, k + 1)
        for (let i = 0; i <= nx; i++) for (let j = 0; j < ny; j++) put(i, j, k + 1, i, j + 1, k + 1)
        for (let i = 0; i < nx; i++) put(i, 0, k, i + 1, 0, k + 1)
    }
    for (let m = 0; m < mast; m++) put(0, 0, nz + m / 3, 0, 0, nz + (m + 1) / 3)
    return coords
}

/** A hangar: braced arches in a row, with purlins between them and wind bracing in every so many
 *  bays, as x, y, z pairs. Height, clear width and distance of the arches are those of the airship
 *  hangars at Moffett Field (171 ft, 234 ft and 20 ft; 51 arches make 1000 ft), the form of the
 *  arch (half an ellipse, 3 m deep) and its panels are not. Every arch is a chain of triangles, so
 *  the numbers of joints and members are known: hangarCounts(). The braces of a bay cross. */
export function hangar(ribs = 51, panels = 32, bracedEvery = 5): Float64Array
{
    const HALF = 71323 / 2, HEIGHT = 52121, DEEP = 3000, STEP = 6096
    const at = (rib: number, k: number, out: 0 | 1) =>
    {
        const a = Math.PI * k / panels, deep = out * DEEP
        return [-(HALF + deep) * Math.cos(a), rib * STEP, (HEIGHT - DEEP + deep) * Math.sin(a)]
    }
    const lines: number[][] = []
    for (let r = 0; r < ribs; r++)
    {
        for (let k = 0; k <= panels; k++) { lines.push([...at(r, k, 0), ...at(r, k, 1)]) }
        for (let k = 0; k < panels; k++)
        {
            lines.push([...at(r, k, 1), ...at(r, k + 1, 1)], [...at(r, k, 0), ...at(r, k + 1, 0)])
            lines.push(k < panels / 2 ? [...at(r, k, 1), ...at(r, k + 1, 0)] : [...at(r, k + 1, 1), ...at(r, k, 0)])
        }
    }
    for (let r = 0; r + 1 < ribs; r++)
    {
        for (let k = 0; k <= panels; k++) { lines.push([...at(r, k, 1), ...at(r + 1, k, 1)]) }
        if (r % bracedEvery) { continue }
        for (let k = 0; k < panels; k++) { lines.push([...at(r, k, 1), ...at(r + 1, k + 1, 1)], [...at(r + 1, k, 1), ...at(r, k + 1, 1)]) }
    }
    return Float64Array.from(lines.flat())
}

/** What hangar() has once its braces are split where they cross */
export function hangarCounts(ribs = 51, panels = 32, bracedEvery = 5): { joints: number, members: number, crossings: number }
{
    const crossings = Math.ceil((ribs - 1) / bracedEvery) * panels
    return { joints: ribs * 2 * (panels + 1) + crossings, members: ribs * (4 * panels + 1) + (ribs - 1) * (panels + 1) + crossings * 4, crossings }
}

const numbers = (count: number) => Uint32Array.from({ length: count }, (_, i) => i)

/** Loops of points, one after another, as faces */
export const faceInput = (coords: Float64Array, loopSizes: Uint32Array): TopologyInput => ({ coords, corners: numbers(coords.length / 3), loopSizes })

/** Points two by two as lines */
export const lineInput = (coords: Float64Array): TopologyInput => ({ coords, lines: numbers(coords.length / 3) })

/** The same faces in another order, each starting at another corner */
export function shuffled(input: TopologyInput, seed = 1): TopologyInput
{
    const rnd = random(seed), size = input.loopSizes![0], count = input.loopSizes!.length
    const order = [...numbers(count)].map(f => ({ f, by: rnd() })).sort((a, b) => a.by - b.by)
    const coords = order.flatMap(({ f }) =>
    {
        const turn = Math.floor(rnd() * size)
        return Array.from({ length: size }, (_, k) => 3 * (f * size + (k + turn) % size)).flatMap(p => [...input.coords.subarray(p, p + 3)])
    })
    return faceInput(Float64Array.from(coords), input.loopSizes!)
}
