/**
 * grid.ts — space in cells, to keep everything to what is near it.
 *
 * About as many cells as there are things, in three directions: a tall frame or a sphere does not
 * pile up in one of them. Cells are kept in slots: each its own while they fit in memory, and
 * else several to a slot, which only makes for some more to look at.
 *
 * Plain `for` loops on typed arrays on purpose, see weld.ts.
 */

import { H1, H2, H3, powerOfTwo } from './weld'

export interface Grid
{
    /** x, y and z by how far the points reach: the widest first */
    axes: number[]
    low: number[]
    /** The size of a cell */
    side: number
    slots: number
    /** The slot of a cell, by its number along each of the axes */
    slot: (u: number, v: number, w: number) => number
    /** The cell a place is in along axis 0, 1 or 2 (the widest first), kept inside the grid */
    cell: (axis: number, at: number) => number
}

/** A grid over points (x, y, z each) for `count` things, with cells of at least `least` */
export function gridOver(xyz: ArrayLike<number>, count: number, least: number): Grid
{
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < xyz.length; i++)
    {
        const axis = i % 3
        if (xyz[i] < low[axis]) { low[axis] = xyz[i] }
        if (xyz[i] > high[axis]) { high[axis] = xyz[i] }
    }
    const axes = [0, 1, 2].sort((a, b) => (high[b] - low[b]) - (high[a] - low[a]))
    const size = axes.map(a => Math.max(0, high[a] - low[a])), n = Math.max(1, count)
    // as many cells as things, whether they fill a volume, lie in a plane or stand in a row
    const side = Math.max(Math.cbrt(size[0] * size[1] * size[2] / n), Math.sqrt(size[0] * size[1] / n), size[0] / n, least) || 1
    const inv = 1 / side, cells = size.map(s => Math.floor(s * inv) + 1)
    const own = cells[0] * cells[1] * cells[2] <= Math.max(4 * n, 4096)
    const slots = own ? cells[0] * cells[1] * cells[2] : powerOfTwo(4 * n), mask = slots - 1
    return {
        axes, low, side, slots,
        slot: own ? (u, v, w) => (w * cells[1] + v) * cells[0] + u : (u, v, w) => (Math.imul(u, H1) ^ Math.imul(v, H2) ^ Math.imul(w, H3)) & mask,
        cell: (axis, at) =>
        {
            const c = Math.floor((at - low[axes[axis]]) * inv)
            return c < 0 ? 0 : c >= cells[axis] ? cells[axis] - 1 : c
        },
    }
}
