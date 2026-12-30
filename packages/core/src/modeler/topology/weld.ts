/**
 * weld.ts — points that are the same place become one vertex.
 *
 * Plain `for` loops on typed arrays on purpose, here and in build.ts, measure.ts, graph.ts and
 * planar.ts: map/reduce in these inner loops is about ten times slower.
 */

/** Primes that spread a grid cell or a pair of indices over a hash table */
export const H1 = 73856093, H2 = 19349663, H3 = 83492791

/** The smallest power of two that is at least n (and 16) */
export function powerOfTwo(n: number): number
{
    let c = 16
    while (c < n) { c *= 2 }
    return c
}

export interface Welded
{
    /** x, y, z per vertex */
    xyz: Float64Array
    /** The vertex of every point that was given */
    vertexOf: Uint32Array
    count: number
}

/** Merge points closer than `tolerance`. By real distance, not by rounding: two points on either
 *  side of a grid line still find each other, as a point looks in every cell its reach touches. */
export function weldPoints(coords: Float64Array, tolerance: number): Welded
{
    const n = coords.length / 3
    const inv = 1 / (tolerance * 8), reach = tolerance * tolerance
    const capacity = powerOfTwo(n * 2), mask = capacity - 1
    const head = new Int32Array(capacity).fill(-1), next = new Int32Array(n)
    const xyz = new Float64Array(n * 3), vertexOf = new Uint32Array(n)
    let count = 0
    for (let i = 0; i < n; i++)
    {
        const x = coords[3 * i], y = coords[3 * i + 1], z = coords[3 * i + 2]
        const x0 = Math.floor((x - tolerance) * inv), x1 = Math.floor((x + tolerance) * inv)
        const y0 = Math.floor((y - tolerance) * inv), y1 = Math.floor((y + tolerance) * inv)
        const z0 = Math.floor((z - tolerance) * inv), z1 = Math.floor((z + tolerance) * inv)
        let found = -1
        search:
        for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) for (let cz = z0; cz <= z1; cz++)
        {
            const h = (Math.imul(cx, H1) ^ Math.imul(cy, H2) ^ Math.imul(cz, H3)) & mask
            for (let j = head[h]; j >= 0; j = next[j])
            {
                const dx = xyz[3 * j] - x, dy = xyz[3 * j + 1] - y, dz = xyz[3 * j + 2] - z
                if (dx * dx + dy * dy + dz * dz <= reach) { found = j; break search }
            }
        }
        if (found < 0)
        {
            found = count++
            xyz[3 * found] = x; xyz[3 * found + 1] = y; xyz[3 * found + 2] = z
            const h = (Math.imul(Math.floor(x * inv), H1) ^ Math.imul(Math.floor(y * inv), H2) ^ Math.imul(Math.floor(z * inv), H3)) & mask
            next[found] = head[h]; head[h] = found
        }
        vertexOf[i] = found
    }
    return { xyz: xyz.slice(0, count * 3), vertexOf, count }
}

/** Vertices by height, then depth, then width: an order that is the same whatever order the points
 *  came in. Rounded to a few tolerances first, so noise in one coordinate does not decide it. */
export function orderByPlace(xyz: Float64Array, tolerance: number): Uint32Array
{
    const count = xyz.length / 3, inv = 1 / (tolerance * 4)
    // the shift keeps round numbers, which models are full of, away from where rounding turns
    const cellOf = (i: number, axis: number) => Math.round(xyz[3 * i + axis] * inv + 0.137)
    const compare = (a: number, b: number) =>
        (cellOf(a, 2) - cellOf(b, 2)) || (cellOf(a, 1) - cellOf(b, 1)) || (cellOf(a, 0) - cellOf(b, 0))
        || (xyz[3 * a + 2] - xyz[3 * b + 2]) || (xyz[3 * a + 1] - xyz[3 * b + 1]) || (xyz[3 * a] - xyz[3 * b])
    const order = Uint32Array.from({ length: count }, (_, i) => i)

    // Numbers sort several times faster than a comparison does: cell and vertex as one number, first
    // by height, then every stretch of one height by depth, and what is still equal by comparing.
    // Unless the cells are too fine for the two to fit in one number.
    const packed = new Float64Array(count)
    const sortBy = (axis: number, from: number, to: number): boolean =>
    {
        let low = Infinity, high = -Infinity
        for (let k = from; k < to; k++)
        {
            const cell = cellOf(order[k], axis)
            if (cell < low) { low = cell }
            if (cell > high) { high = cell }
        }
        if ((high - low + 1) * count > Number.MAX_SAFE_INTEGER) { return false }
        for (let k = from; k < to; k++) { packed[k] = (cellOf(order[k], axis) - low) * count + order[k] }
        packed.subarray(from, to).sort()
        for (let k = from; k < to; k++) { order[k] = packed[k] % count }
        return true
    }
    const eachStretch = (axis: number, from: number, to: number, visit: (from: number, to: number) => void): void =>
    {
        for (let begin = from; begin < to;)
        {
            let end = begin + 1
            const cell = cellOf(order[begin], axis)
            while (end < to && cellOf(order[end], axis) === cell) { end++ }
            if (end - begin > 1) { visit(begin, end) }
            begin = end
        }
    }
    const compared = (from: number, to: number) => { order.subarray(from, to).sort(compare) }
    if (!count || !sortBy(2, 0, count)) { return order.sort(compare) }
    eachStretch(2, 0, count, (from, to) =>
    {
        // a handful is compared at once
        if (to - from < 16 || !sortBy(1, from, to)) { compared(from, to); return }
        eachStretch(1, from, to, compared)
    })
    return order
}
