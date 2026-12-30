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

/** Rows of links that follow each other: row i is links[start[i]] up to links[start[i + 1]] */
interface LinkRows { start: Uint32Array, links: Uint32Array }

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

    /** How far every node is from the nearest of some, over links with these lengths (Dijkstra), and
     *  the link it is reached by: -1 for where it starts and for what can not be reached, which is
     *  Infinity away. A link of infinite length is closed. Stops at `to` when that is given. */
    distances(from: ArrayLike<number>, lengths: Float64Array, to = -1): { distance: Float64Array, via: Int32Array }
    {
        const distance = new Float64Array(this.nodeCount).fill(Infinity), via = new Int32Array(this.nodeCount).fill(-1)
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
        for (let i = 0; i < from.length; i++) { distance[from[i]] = 0; push(0, from[i]) }
        while (heap.length)
        {
            const reached = keys[0], node = pop()
            if (node === to) { break }
            if (reached > distance[node]) { continue }
            for (let i = this.start[node]; i < this.start[node + 1]; i++)
            {
                const link = this.links[i], other = this.across(link, node), further = reached + lengths[link]
                if (further < distance[other]) { distance[other] = further; via[other] = link; push(further, other) }
            }
        }
        return { distance, via }
    }

    /** From where it started to a node, along the links of distances() */
    trace(to: number, via: Int32Array): { nodes: number[], links: number[] }
    {
        const nodes = [to], links: number[] = []
        for (let node = to; via[node] >= 0;)
        {
            links.push(via[node])
            node = this.across(via[node], node)
            nodes.push(node)
        }
        return { nodes: nodes.reverse(), links: links.reverse() }
    }

    /** What comes through every node and every link when each node sends its load back along the links
     *  of distances(). Added up from the ends on, so once over the graph however long the ways are.
     *  What can not be reached sends nothing. */
    carry(loads: Float64Array, distance: Float64Array, via: Int32Array): { nodes: Float64Array, links: Float64Array }
    {
        const nodes = loads.map((load, node) => distance[node] < Infinity ? load : 0), links = new Float64Array(this.linkCount)
        const waiting = new Uint32Array(this.nodeCount), ready: number[] = []  // how many ways still have to come in
        for (let node = 0; node < this.nodeCount; node++) { if (via[node] >= 0) { waiting[this.across(via[node], node)]++ } }
        for (let node = 0; node < this.nodeCount; node++) { if (!waiting[node]) { ready.push(node) } }
        while (ready.length)
        {
            const node = ready.pop()!, link = via[node]
            if (link < 0) { continue }
            const next = this.across(link, node)
            links[link] = nodes[node]
            nodes[next] += nodes[node]
            if (--waiting[next] === 0) { ready.push(next) }
        }
        return { nodes, links }
    }

    /** The shortest way between two nodes over links with these lengths, or null */
    path(from: number, to: number, lengths: Float64Array): GraphPath | null
    {
        const { distance, via } = this.distances([from], lengths, to)
        return distance[to] === Infinity ? null : { ...this.trace(to, via), length: distance[to] }
    }

    /** The links of least length that still connect everything that was connected (Kruskal). One
     *  tree for every piece. Links of infinite length are not used. */
    tree(lengths: Float64Array): number[]
    {
        const parent = Uint32Array.from({ length: this.nodeCount }, (_, i) => i)
        const root = (node: number): number =>
        {
            while (parent[node] !== node) { parent[node] = parent[parent[node]]; node = parent[node] }
            return node
        }
        const order = Uint32Array.from({ length: this.linkCount }, (_, l) => l).sort((a, b) => lengths[a] === lengths[b] ? a - b : lengths[a] - lengths[b])
        const out: number[] = []
        for (let i = 0; i < order.length && lengths[order[i]] < Infinity; i++)
        {
            const a = root(this.ends[2 * order[i]]), b = root(this.ends[2 * order[i] + 1])
            if (a !== b) { parent[b] = a; out.push(order[i]) }
        }
        return out.sort((a, b) => a - b)
    }

    /** As many ways from some nodes to others as there are that share no link, the one with the
     *  fewest links first (maximum flow, one unit per link). As many links have to go before there
     *  is no way left (Menger). */
    separatePaths(from: number[], to: number[]): Array<{ nodes: number[], links: number[] }>
    {
        const isEnd = new Uint8Array(this.nodeCount)
        to.forEach(node => { isEnd[node] = 1 })
        if (from.some(node => isEnd[node])) { return [] }  // already there: no way to speak of
        const { flow } = this.flowBetween(from, isEnd)
        const along = (link: number, node: number) => this.ends[2 * link] === node ? 1 : -1
        // follow the flow from every start, leaving out the rounds it makes
        const out: Array<{ nodes: number[], links: number[] }> = []
        from.forEach(first =>
        {
            for (;;)
            {
                const nodes = [first], links: number[] = []
                for (let node = first; !isEnd[node];)
                {
                    let next = -1
                    for (let i = this.start[node]; next < 0 && i < this.start[node + 1]; i++) { if (flow[this.links[i]] === along(this.links[i], node)) { next = this.links[i] } }
                    if (next < 0) { return }
                    flow[next] = 0
                    node = this.across(next, node)
                    const before = nodes.indexOf(node)
                    if (before >= 0) { nodes.length = before + 1; links.length = before }
                    else { nodes.push(node); links.push(next) }
                }
                out.push({ nodes, links })
            }
        })
        return out.sort((a, b) => a.links.length - b.links.length)
    }

    /** The fewest links to take away so that no way is left from some nodes to others: as many as
     *  separatePaths() gives. Of all such sets the one nearest to where it starts. */
    bottleneck(from: number[], to: number[]): number[]
    {
        const isEnd = new Uint8Array(this.nodeCount), out: number[] = []
        to.forEach(node => { isEnd[node] = 1 })
        // what can still be reached when all ways are taken: the links that lead out of it are full
        const { depth } = this.flowBetween(from, isEnd)
        for (let link = 0; link < this.linkCount; link++)
        {
            if ((depth[this.ends[2 * link]] < 0) !== (depth[this.ends[2 * link + 1]] < 0)) { out.push(link) }
        }
        return out
    }

    /** As much as can go from some nodes to others with one unit per link (maximum flow), and how many
     *  steps away every node was in the last search, that found no way any more: -1 for what it did
     *  not reach. The two may not overlap.
     *
     *  In rounds: all ways of the fewest steps at once, then those that are longer (Dinic). One at a
     *  time took seconds between thousands of nodes. */
    private flowBetween(from: number[], isEnd: Uint8Array): { flow: Int8Array, depth: Int32Array }
    {
        // 1 when a link is used from its first end to its second, -1 the other way
        const flow = new Int8Array(this.linkCount), depth = new Int32Array(this.nodeCount), queue = new Uint32Array(this.nodeCount)
        const along = (link: number, node: number) => this.ends[2 * link] === node ? 1 : -1
        for (;;)
        {
            depth.fill(-1)
            let tail = 0, found = false
            for (const node of from) { if (depth[node] < 0) { depth[node] = 0; queue[tail++] = node } }
            for (let head = 0; head < tail; head++)
            {
                const node = queue[head]
                if (isEnd[node]) { found = true; continue }  // no way goes on through an end
                for (let i = this.start[node]; i < this.start[node + 1]; i++)
                {
                    const link = this.links[i], other = this.across(link, node)
                    if (depth[other] >= 0 || flow[link] === along(link, node)) { continue }
                    depth[other] = depth[node] + 1
                    queue[tail++] = other
                }
            }
            if (!found) { return { flow, depth } }
            // from every start go one step further away each time, and back where that ends nowhere
            const cursor = this.start.slice(0, this.nodeCount), way: number[] = []
            for (const first of new Set(from))
            {
                let node = first
                for (;;)
                {
                    if (isEnd[node])
                    {
                        for (const link of way.reverse()) { const before = this.across(link, node); flow[link] += along(link, before); node = before }
                        way.length = 0
                        continue
                    }
                    if (cursor[node] === this.start[node + 1])
                    {
                        if (!way.length) { break }
                        node = this.across(way.pop()!, node)
                        cursor[node]++
                        continue
                    }
                    const link = this.links[cursor[node]], other = this.across(link, node)
                    if (depth[other] === depth[node] + 1 && flow[link] !== along(link, node)) { way.push(link); node = other }
                    else { cursor[node]++ }
                }
            }
        }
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
     *  shortest such set: in a large frame they are long, and rings() is quicker then. */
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

    /** The smallest rings that all others can be made of: as many as cycles() gives, but the
     *  shortest set there is, counted in links. The bays and the triangles of a frame.
     *
     *  Links that follow each other without a branch are on the same rings, so first each such row
     *  is taken as one link, as long as it has links: a curve in a thousand pieces costs no more
     *  than a line.
     *
     *  Every ring belongs to its lowest node, and from there it is two shortest ways with a link
     *  between their ends, over nodes that are not lower: other rings are made of smaller ones
     *  (Horton). So from every node a short look around is enough. They are taken by size, and one
     *  is kept when it is not a sum of those before it (elimination over 0 and 1). */
    rings(longest = Infinity): number[][]
    {
        const { graph, rows } = this.withoutBends()
        const n = graph.nodeCount, m = graph.linkCount, { start, links, ends } = graph
        const steps = rows ? rows.start.slice(1).map((end, row) => end - rows.start[row]) : new Uint32Array(m).fill(1)
        // a ring is told by its links outside one spanning tree: fewer, and as many as there are rings
        const column = new Int32Array(m).fill(-1)
        let wanted = 0
        {
            const seen = new Uint8Array(n), inTree = new Uint8Array(m)
            for (let seed = 0; seed < n; seed++) { if (!seen[seed]) { graph.spanFrom(seed, seen, inTree) } }
            for (let link = 0; link < m; link++) { if (!inTree[link]) { column[link] = wanted++ } }
        }

        const depth = new Int32Array(n).fill(-1), via = new Int32Array(n), branch = new Int32Array(n), queue = new Uint32Array(n)
        const settled = new Uint8Array(n)
        /** Go around from a node over nodes that are not lower, so many steps, and give every link that
         *  closes a ring through it with the length of that ring */
        const around = (from: number, upTo: number, visit: (link: number, a: number, b: number, length: number) => void) =>
        {
            let tail = 1
            queue[0] = from; depth[from] = 0; via[from] = -1; branch[from] = -1
            for (let head = 0; head < tail; head++)
            {
                const node = queue[head]
                settled[node] = 1
                for (let i = start[node]; i < start[node + 1]; i++)
                {
                    const link = links[i], other = ends[2 * link] === node ? ends[2 * link + 1] : ends[2 * link]
                    if (other < from || link === via[node]) { continue }
                    if (other === node)
                    {
                        if (node === from) { visit(link, node, node, steps[link]) }  // from a node to itself
                        continue
                    }
                    const further = depth[node] + steps[link]
                    // once per link, from the end that is reached last
                    if (settled[other])
                    {
                        if (branch[other] !== branch[node]) { visit(link, node, other, depth[other] + further) }
                        continue
                    }
                    if (further > upTo || (depth[other] >= 0 && depth[other] <= further)) { continue }
                    // the queue is kept in order of depth: with links of one step that is adding at the end
                    let at = tail
                    if (depth[other] < 0) { tail++ }
                    else { do { at-- } while (queue[at] !== other) }
                    for (; depth[queue[at - 1]] > further; at--) { queue[at] = queue[at - 1] }
                    queue[at] = other
                    depth[other] = further; via[other] = link; branch[other] = node === from ? link : branch[node]
                }
            }
            for (let i = 0; i < tail; i++) { depth[queue[i]] = -1; settled[queue[i]] = 0 }
        }

        const out: number[][] = [], reduced: Array<number[] | undefined> = new Array(wanted)
        const keep = (ring: number[]): boolean =>
        {
            let row = ring.map(link => column[link]).filter(c => c >= 0).sort((a, b) => b - a)
            while (row.length)
            {
                const other = reduced[row[0]]
                if (!other) { reduced[row[0]] = row; return true }
                // what is in one of the two and not in both
                const sum: number[] = []
                let i = 1, k = 1
                while (i < row.length || k < other.length)
                {
                    const a = i < row.length ? row[i] : -1, b = k < other.length ? other[k] : -1
                    if (a === b) { i++; k++ }
                    else if (a > b) { sum.push(a); i++ }
                    else { sum.push(b); k++ }
                }
                row = sum
            }
            return false
        }
        const most = Math.min(longest, this.nodeCount)
        for (let done = 0; out.length < wanted && done < most;)
        {
            // look a bit further each time, and note which nodes have rings of which length
            const upTo = Math.min(most, Math.max(4, Math.floor(done * 1.5))), from: Map<number, number[]> = new Map()
            for (let node = 0; node < n; node++)
            {
                around(node, upTo / 2, (_, a, b, length) =>
                {
                    if (length <= done || length > upTo) { return }
                    if (!from.has(length)) { from.set(length, []) }
                    const list = from.get(length)!
                    if (list[list.length - 1] !== node) { list.push(node) }
                })
            }
            for (const [length, nodes] of [...from].sort((a, b) => a[0] - b[0]))
            {
                for (let k = 0; k < nodes.length && out.length < wanted; k++)
                {
                    around(nodes[k], length / 2, (link, a, b, size) =>
                    {
                        if (size !== length || out.length === wanted) { return }
                        const ring = [link]
                        for (let node = b; via[node] >= 0; node = graph.across(via[node], node)) { ring.push(via[node]) }
                        const back: number[] = []
                        for (let node = a; via[node] >= 0; node = graph.across(via[node], node)) { back.push(via[node]) }
                        for (let i = back.length - 1; i >= 0; i--) { ring.push(back[i]) }
                        if (keep(ring)) { out.push(rows ? graph.unbend(ring, a, rows) : ring) }
                    })
                }
            }
            done = upTo
        }
        return out
    }

    /** What is on a ring at all, with every row of links that has no branch as one link: a graph of
     *  the nodes where three or more links meet, and the links that are in each of its rows. A ring
     *  that nothing branches from keeps its lowest node. Without rows when there is nothing to do. */
    private withoutBends(): { graph: LinkGraph, rows?: LinkRows }
    {
        const n = this.nodeCount
        // dead ends off
        const degree = new Uint32Array(n), used = new Uint8Array(this.linkCount), loose: number[] = []
        for (let node = 0; node < n; node++)
        {
            degree[node] = this.start[node + 1] - this.start[node]
            if (degree[node] === 1) { loose.push(node) }
        }
        if (degree.every(d => d > 2)) { return { graph: this } }
        while (loose.length)
        {
            const node = loose.pop()!
            for (let i = this.start[node]; i < this.start[node + 1]; i++)
            {
                const link = this.links[i]
                if (used[link]) { continue }
                used[link] = 1
                degree[node]--
                if (--degree[this.across(link, node)] === 1) { loose.push(this.across(link, node)) }
            }
        }
        const inRow = new Uint32Array(this.linkCount), start = new Uint32Array(this.linkCount + 1), ends = new Uint32Array(2 * this.linkCount), kept = new Uint8Array(n)
        let rowCount = 0, filled = 0
        const rowsFrom = (first: number) =>
        {
            for (let i = this.start[first]; i < this.start[first + 1]; i++)
            {
                if (used[this.links[i]]) { continue }
                let node = first, link = this.links[i]
                for (;;)
                {
                    inRow[filled++] = link; used[link] = 1
                    node = this.across(link, node)
                    if (node === first || degree[node] > 2) { break }
                    let next = this.start[node]
                    while (used[this.links[next]]) { next++ }
                    link = this.links[next]
                }
                ends[2 * rowCount] = first; ends[2 * rowCount + 1] = node; start[++rowCount] = filled
                kept[first] = kept[node] = 1
            }
        }
        for (let node = 0; node < n; node++) { if (degree[node] > 2) { rowsFrom(node) } }
        for (let node = 0; node < n; node++) { if (degree[node] === 2) { rowsFrom(node) } }  // what is left are rings on their own
        const place = new Uint32Array(n)
        let count = 0
        for (let node = 0; node < n; node++) { if (kept[node]) { place[node] = count++ } }
        for (let i = 0; i < 2 * rowCount; i++) { ends[i] = place[ends[i]] }
        return { graph: new LinkGraph(count, ends.slice(0, 2 * rowCount)), rows: { start: start.slice(0, rowCount + 1), links: inRow } }
    }

    /** The links of a ring that begins at a node, each written out as the row it stands for */
    private unbend(ring: number[], first: number, rows: LinkRows): number[]
    {
        const out: number[] = []
        let node = first
        for (const link of ring)
        {
            const from = rows.start[link], end = rows.start[link + 1]
            if (this.ends[2 * link] === node) { for (let i = from; i < end; i++) { out.push(rows.links[i]) } }
            else { for (let i = end - 1; i >= from; i--) { out.push(rows.links[i]) } }
            node = this.across(link, node)
        }
        return out
    }

    /** Mark a piece and the links of a tree over it, breadth first */
    private spanFrom(seed: number, seen: Uint8Array, inTree: Uint8Array): void
    {
        const queue = [seed]
        seen[seed] = 1
        for (let head = 0; head < queue.length; head++)
        {
            const node = queue[head]
            for (let i = this.start[node]; i < this.start[node + 1]; i++)
            {
                const other = this.across(this.links[i], node)
                if (seen[other]) { continue }
                seen[other] = 1; inTree[this.links[i]] = 1
                queue.push(other)
            }
        }
    }
}
