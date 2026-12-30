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
import { floorplan, frame, geodesic, lineInput } from '../fixtures/topology'

const none = { vertex: () => null, line: () => null, face: () => null, collection: () => null }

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
console.table(rows)
