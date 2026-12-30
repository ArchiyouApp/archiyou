/**
 * graph.ts — nodes and links, and the ways to go through them.
 *
 * A LinkGraph knows nothing of vertices and faces. Topology.graph() makes one of its vertices
 * joined by edges, or of its faces joined by the edges they share, and turns the numbers back
 * into elements. Two nodes can have several links: two arcs between the same ends, two faces
 * that meet along two edges.
 *
 * Plain `for` loops on typed arrays on purpose, see weld.ts.
 */

export interface GraphPath { nodes: number[], links: number[], length: number }

export class LinkGraph
{
    readonly linkCount: number
    /** node -> links */
    private readonly start: Uint32Array
    private readonly links: Uint32Array

    /** @param ends two nodes per link */
    constructor(readonly nodeCount: number, readonly ends: Uint32Array)
    {
        this.linkCount = ends.length / 2
        const start = new Uint32Array(nodeCount + 1)
        for (let i = 0; i < ends.length; i++) { start[ends[i] + 1]++ }
        for (let n = 0; n < nodeCount; n++) { start[n + 1] += start[n] }
        const fill = start.slice(0, nodeCount), links = new Uint32Array(ends.length)
        for (let l = 0; l < this.linkCount; l++) { links[fill[ends[2 * l]]++] = l; links[fill[ends[2 * l + 1]]++] = l }
        this.start = start
        this.links = links
    }

    /** The node at the other end of a link */
    across(link: number, node: number): number
    {
        return this.ends[2 * link] === node ? this.ends[2 * link + 1] : this.ends[2 * link]
    }

    linksOf(node: number): Uint32Array
    {
        return this.links.subarray(this.start[node], this.start[node + 1])
    }

    /** Breadth first from one node. `visit` gets every node once, how many steps away it is and the
     *  link it was reached by (-1 for the first). It returns false to go no further from there. */
    walk(from: number, visit: (node: number, depth: number, link: number) => boolean | void): void
    {
        const depth = new Int32Array(this.nodeCount).fill(-1), via = new Int32Array(this.nodeCount).fill(-1)
        const queue = [from]
        depth[from] = 0
        for (let head = 0; head < queue.length; head++)
        {
            const node = queue[head]
            if (visit(node, depth[node], via[node]) === false) { continue }
            for (let i = this.start[node]; i < this.start[node + 1]; i++)
            {
                const other = this.across(this.links[i], node)
                if (depth[other] >= 0) { continue }
                depth[other] = depth[node] + 1; via[other] = this.links[i]
                queue.push(other)
            }
        }
    }

    /** Which connected piece every node is in, numbered from the first node on */
    components(): { of: Int32Array, count: number }
    {
        const of = new Int32Array(this.nodeCount).fill(-1), queue = new Uint32Array(this.nodeCount)
        let count = 0
        for (let seed = 0; seed < this.nodeCount; seed++)
        {
            if (of[seed] >= 0) { continue }
            let head = 0, tail = 0
            queue[tail++] = seed; of[seed] = count
            while (head < tail)
            {
                const node = queue[head++]
                for (let i = this.start[node]; i < this.start[node + 1]; i++)
                {
                    const other = this.across(this.links[i], node)
                    if (of[other] < 0) { of[other] = count; queue[tail++] = other }
                }
            }
            count++
        }
        return { of, count }
    }

    /** The shortest way between two nodes over links with these lengths, or null (Dijkstra).
     *  A link of infinite length is closed. */
    path(from: number, to: number, lengths: Float64Array): GraphPath | null
    {
        const dist = new Float64Array(this.nodeCount).fill(Infinity), via = new Int32Array(this.nodeCount).fill(-1)
        const keys: number[] = [], heap: number[] = []
        const push = (key: number, node: number) =>
        {
            let i = heap.length
            heap.push(node); keys.push(key)
            while (i > 0)
            {
                const parent = (i - 1) >> 1
                if (keys[parent] <= key) { break }
                keys[i] = keys[parent]; heap[i] = heap[parent]; i = parent
            }
            keys[i] = key; heap[i] = node
        }
        const pop = (): number =>
        {
            const top = heap[0], key = keys.pop()!, node = heap.pop()!, size = heap.length
            if (!size) { return top }
            let i = 0
            for (;;)
            {
                let child = 2 * i + 1
                if (child >= size) { break }
                if (child + 1 < size && keys[child + 1] < keys[child]) { child++ }
                if (keys[child] >= key) { break }
                keys[i] = keys[child]; heap[i] = heap[child]; i = child
            }
            keys[i] = key; heap[i] = node
            return top
        }
        dist[from] = 0
        push(0, from)
        while (heap.length)
        {
            const reached = keys[0], node = pop()
            if (node === to) { break }
            if (reached > dist[node]) { continue }
            for (let i = this.start[node]; i < this.start[node + 1]; i++)
            {
                const link = this.links[i], other = this.across(link, node), further = reached + lengths[link]
                if (further < dist[other]) { dist[other] = further; via[other] = link; push(further, other) }
            }
        }
        if (dist[to] === Infinity) { return null }
        const nodes = [to], links: number[] = []
        for (let node = to; node !== from;)
        {
            links.push(via[node])
            node = this.across(via[node], node)
            nodes.push(node)
        }
        return { nodes: nodes.reverse(), links: links.reverse(), length: dist[to] }
    }

    /** Links and nodes that hold the graph together alone: without one of them it falls apart in
     *  more pieces. One pass depth first (Tarjan), without recursion so a long chain is no trouble. */
    weakPoints(): { bridges: number[], cuts: number[] }
    {
        const n = this.nodeCount
        const seen = new Int32Array(n).fill(-1), low = new Int32Array(n), via = new Int32Array(n).fill(-1)
        const cursor = this.start.slice(0, n), stack = new Uint32Array(n), cut = new Uint8Array(n)
        const bridges: number[] = []
        let time = 0
        for (let root = 0; root < n; root++)
        {
            if (seen[root] >= 0) { continue }
            let top = 0, branches = 0
            stack[top++] = root
            seen[root] = low[root] = time++
            while (top > 0)
            {
                const node = stack[top - 1]
                if (cursor[node] < this.start[node + 1])
                {
                    const link = this.links[cursor[node]++]
                    if (link === via[node]) { continue }
                    const other = this.across(link, node)
                    if (seen[other] < 0)
                    {
                        via[other] = link; seen[other] = low[other] = time++
                        stack[top++] = other
                        if (node === root) { branches++ }
                    }
                    else if (seen[other] < low[node]) { low[node] = seen[other] }
                    continue
                }
                top--
                if (via[node] < 0) { continue }
                const parent = this.across(via[node], node)
                if (low[node] < low[parent]) { low[parent] = low[node] }
                if (low[node] > seen[parent]) { bridges.push(via[node]) }
                if (parent !== root && low[node] >= seen[parent]) { cut[parent] = 1 }
            }
            if (branches > 1) { cut[root] = 1 }
        }
        const cuts: number[] = []
        for (let node = 0; node < n; node++) { if (cut[node]) { cuts.push(node) } }
        return { bridges: bridges.sort((a, b) => a - b), cuts }
    }

    /** Independent rings: one for every link beyond what it takes to connect everything, each
     *  closed over the breadth-first tree. A set that all other rings can be made of, not the
     *  shortest such set. */
    cycles(): number[][]
    {
        const n = this.nodeCount
        const depth = new Int32Array(n).fill(-1), via = new Int32Array(n).fill(-1), inTree = new Uint8Array(this.linkCount)
        for (let seed = 0; seed < n; seed++)
        {
            if (depth[seed] >= 0) { continue }
            const queue = [seed]
            depth[seed] = 0
            for (let head = 0; head < queue.length; head++)
            {
                const node = queue[head]
                for (let i = this.start[node]; i < this.start[node + 1]; i++)
                {
                    const link = this.links[i], other = this.across(link, node)
                    if (depth[other] >= 0) { continue }
                    depth[other] = depth[node] + 1; via[other] = link; inTree[link] = 1
                    queue.push(other)
                }
            }
        }
        const out: number[][] = []
        for (let link = 0; link < this.linkCount; link++)
        {
            if (inTree[link]) { continue }
            let a = this.ends[2 * link], b = this.ends[2 * link + 1]
            const up: number[] = [], down: number[] = []
            while (a !== b)
            {
                if (depth[a] >= depth[b]) { up.push(via[a]); a = this.across(via[a], a) }
                else { down.push(via[b]); b = this.across(via[b], b) }
            }
            out.push([link, ...down, ...up.reverse()])
        }
        return out
    }
}
