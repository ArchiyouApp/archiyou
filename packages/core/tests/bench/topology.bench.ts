/**
 * How fast the topology is on large models, against limits. By hand, not in CI, as times depend on
 * the machine. From packages/core:
 *
 *   npx tsx tests/bench/topology.bench.ts
 */

import { buildTopology } from '../../src/modeler/topology/build'
import { findLandings } from '../../src/modeler/topology/landing'
import { faceMeasures } from '../../src/modeler/topology/measure'
import { findMeetings, findNear, planeOf, splitLines, traceRegions } from '../../src/modeler/topology/planar'
import { mergeFlat } from '../../src/modeler/topology/merge'
import { Topology } from '../../src/modeler/topology/Topology'
import { floorplan, frame, geodesic, hangar, lineInput } from '../fixtures/topology'

const none = { vertex: () => null, line: () => null, face: () => null, solid: () => null, collection: () => null }

/** The best of five */
function time<T>(run: () => T): { ms: number, result: T }
{
    const runs = Array.from({ length: 5 }, () =>
    {
        const start = performance.now(), result = run()
        return { ms: performance.now() - start, result }
    })
    return runs.reduce((best, r) => r.ms < best.ms ? r : best)
}

const rows: Array<{ what: string, ms: number, limit: number | string, answer: string }> = []
function row(what: string, limit: number | null, run: () => any, answer: (result: any) => string): any
{
    const { ms, result } = time(run)
    rows.push({ what, ms: Math.round(ms * 10) / 10, limit: limit ?? '-', answer: answer(result) })
    if (limit !== null && ms > limit) { process.exitCode = 1; rows[rows.length - 1].answer += '  TOO SLOW' }
    return result
}
const counts = (t: any) => `${t.vertexCount} vertices, ${t.edgeCount} edges, ${t.faceCount} faces`

;[[32, 15], [100, 150]].forEach(([frequency, limit]) =>
{
    const input = geodesic(frequency), faces = input.loopSizes!.length
    const arrays = row(`build ${faces} faces`, limit, () => buildTopology(input, 0.01), counts)
    row(`  look for faces in one plane`, null, () => mergeFlat(input, arrays, new Array(faces).fill(true), [], 1e-4), r => r ? 'some' : 'none')
    row(`  all angles`, null, () => new Topology({ input, tolerance: 0.01, sources: [], make: none }, arrays)._angles(), a => `${a.length}`)
    row(`  a handle for every edge`, null, () => new Topology({ input, tolerance: 0.01, sources: [], make: none }, arrays).edges(), e => `${e.length}`)
    const measures = faceMeasures(arrays, [])
    row(`  edges that land on a face`, limit * 2, () => findLandings(arrays, measures, 0.01), l => `${l.edgeFaces.length}`)
})

{
    const walls = floorplan(10_000, 1, 12)
    row('rooms of a plan of 10000, all steps', 60, () =>
    {
        const { junctions, crossings } = findMeetings(walls, 0.5, { junctions: true, crossings: true })
        const t = buildTopology(lineInput(splitLines(walls, junctions.concat(crossings), 0.5).coords), 0.5)
        return buildTopology({ coords: t.xyz, ...traceRegions(t, planeOf(t.xyz, 0.5)!), lines: t.edgeVertices }, 0.5)
    }, counts)
}

{
    // every room a wall on its floor: half of the walls stand on the middle of one
    const walls = floorplan(2_500, 1, 0)
    const input = lineInput(walls), arrays = buildTopology(input, 0.5)
    const t = buildTopology({ coords: arrays.xyz, ...traceRegions(arrays, planeOf(arrays.xyz, 0.5)!), lines: arrays.edgeVertices }, 0.5)
    row('landings in a plan of 2500 rooms, all in one plane', 60, () => findLandings(t, faceMeasures(t, []), 0.5), l => `${l.edgeFaces.length}`)
}

{
    const input = lineInput(frame(40, 40, 30))
    row('members of that frame that pass within reach', 500, () => findNear(input.coords, 0.01, 100), r => `${r.length / 4}`)
}

{
    const input = lineInput(frame(40, 40, 30))
    const arrays = row('build a frame of 150080 members', null, () => buildTopology(input, 0.01), counts)
    const t = new Topology({ input, tolerance: 0.01, sources: [], make: none }, arrays)
    const graph = row('  its graph', null, () => t.graph(), () => ''), last = t.vertices()[arrays.vertexCount - 1], first = t.vertices()[0]
    row('  components', 30, () => graph.components(), r => `${r.length}`)
    row('  shortest path', 30, () => graph.path(first, last), r => `${r.edges.length} members`)
    row('  bridges', 30, () => graph.bridges(), r => `${r.length}, of ${50 + 41 * 40 + 1}`)
    row('  everything within reach', 30, () => graph.reach(first), r => `${r.length}`)
}

// A hangar of 1000 ft, one with every member in four, and a row of them
;[[51, 32, 1], [51, 128, 2], [401, 128, 10]].forEach(([ribs, panels, factor]) =>
{
    const lines = hangar(ribs, panels), tolerance = 0.5
    const [input, arrays] = row(`hangar of ${ribs} arches, ${lines.length / 6} lines: split and build`, 60 * factor, () =>
    {
        const { junctions, crossings } = findMeetings(lines, tolerance, { junctions: true, crossings: true })
        const split = lineInput(splitLines(lines, junctions.concat(crossings), tolerance).coords)
        return [split, buildTopology(split, tolerance)]
    }, ([, t]) => counts(t))
    const t = new Topology({ input, tolerance, sources: [], make: none }, arrays), graph = t.graph()
    const feet = t.vertices(v => v.z < 1), top = t.vertices()[arrays.vertexCount - 1]
    t.edges()
    row('  distances: every joint to the ground', 30 * factor, () => graph.distances(feet), d => `${Math.round(d.to(top))} mm from the top`)
    row('  what every member carries', 30 * factor, () => graph.distances(feet).loads(), l => `${l.through(l.busiest()!)} joints at most`)
    row('  bottleneck, upper part to ground', 60 * factor, () => graph.bottleneck(t.vertices(v => v.z > 30000), feet), r => `${r.length} members`)
    row('  shortest path, end to end', 30 * factor, () => graph.path(feet[0], feet[feet.length - 1]), r => `${r.edges.length} members`)
    row('  separate paths, top to ground', 30 * factor, () => graph.separatePaths(top, feet), r => `${r.length}`)
    row('  smallest rings', 300 * factor, () => graph.rings(), r => `${r.length}, of ${r[0].length} to ${r[r.length - 1].length} members`)
    row('  any rings', null, () => graph.cycles(), r => `${r.length}, up to ${r.reduce((m: number, c: any) => Math.max(m, c.length), 0)} members`)
    row('  least tree', 60 * factor, () => graph.tree(), r => `${r.length}`)
    row('  bridges', 30 * factor, () => graph.bridges(), r => `${r.length}`)
    row('  outline of one arch', 30 * factor, () => t.outline(e => e.start.y < 1 && e.end.y < 1), r => `${r.length}, of ${r[0].length} members`)
})
{
    const input = lineInput(frame(40, 40, 30)), t = new Topology({ input, tolerance: 0.01, sources: [], make: none }), graph = t.graph()
    row('smallest rings of the frame of 150080 members', null, () => graph.rings(), r => `${r.length}, up to ${r[r.length - 1].length}`)
}
{
    // a wall of 60 floors and 60 bays, a brace on every floor but one
    const grid = Array.from({ length: 60 * 61 }, (_, n) => [n % 61, Math.floor(n / 61)])
    const wall = grid.flatMap(([i, k]) => [4 * i, 0, 3 * k, 4 * i, 0, 3 * k + 3, ...(i < 60 ? [4 * i, 0, 3 * k + 3, 4 * i + 4, 0, 3 * k + 3] : []), ...(i === k && k !== 20 ? [4 * i, 0, 3 * k, 4 * i + 4, 0, 3 * k + 3] : [])])
    const t = new Topology({ input: lineInput(Float64Array.from(wall)), tolerance: 1e-4, sources: [], make: none }), held = t.vertices(v => v.z < 1)
    row('motions of a wall of 7319 members', 1500, () => t.motions(held), r => `${r.length}, of ${r[0].vertices.length} joints`)
}
{
    // a floor of 30 x 30 bays with curves for sides: every one in 50 pieces
    const at = Array.from({ length: 31 * 1500 }, (_, i) => [1000 * Math.floor(i / 1500), 20 * (i % 1500)])
    const input = lineInput(Float64Array.from(at.flatMap(([x, y]) => [x, y, 0, x, y + 20, 0, y, x, 0, y + 20, x, 0])))
    const graph = new Topology({ input, tolerance: 0.01, sources: [], make: none }).graph()
    row('smallest rings of 900 bays, sides in 50 pieces', 100, () => graph.rings(), r => `${r.length}, of ${r[0].length} members`)
}
console.table(rows)
