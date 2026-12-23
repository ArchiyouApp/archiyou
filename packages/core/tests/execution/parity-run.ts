/**
 * Running one script on both kernels and pairing up the shapes they leave behind: shared by
 * kernel.parity.test.ts (the cadscripts) and api-examples.parity.test.ts (the API reference's
 * examples). See kernel.parity.test.ts for how shapes are recorded, matched and compared.
 */
import { Runner } from '../../src/runner/Runner'
import { makeDbContent } from './makedb'
import { EXACT, TESSELATED, familyOf, familyOfTypeLabel, mismatches, round,
    type Family, type Mismatch } from '../../tests/unit/modeler/kernels/parity-measure'

/** Per-run wall-clock ceiling: a hung kernel must not take the whole table down. */
export const RUN_TIMEOUT_MS = 60_000

//// RECORDING A SCENE ////

export interface Recorded
{
    path: string          // decoded scene path, e.g. Scene/legs/leg long[0]
    key: string           // the path with kernel type labels normalised to a family
    sid: number
    type: string
    family: Family
    hidden: boolean
    shape: any
}

/** Normalise one path segment: 'Mesh:Box' → 'solid:Box', 'Curve:Line' → 'linear:Line', and
 *  the meshup row/grid suffix `name1` ↔ brep's sibling index `name[0]` (see divergence 19). */
function normaliseSegment(segment: string): string
{
    const typed = /^([A-Z][a-zA-Z]+)(:.*)?$/.exec(segment)
    if (typed)
    {
        const family = familyOfTypeLabel(typed[1])
        if (family) return `${family}${typed[2] ?? ''}`
    }
    const rowSuffix = /^(.*\D)(\d+)$/.exec(segment)
    if (rowSuffix) return `${rowSuffix[1]}[${Number(rowSuffix[2]) - 1}]`
    return segment
}

export function record(scene: any): Array<Recorded>
{
    const out: Array<Recorded> = []
    const walk = (node: any, hidden: boolean) =>
    {
        const isHidden = hidden || node.style?.visible === false
        const shape = node.shape?.()
        if (shape)
        {
            const path = decodeURIComponent(node.path())
            out.push({
                path,
                key: path.split('/').map(normaliseSegment).join('/'),
                sid: Number(shape.sid?.() ?? shape._sid ?? 0),
                type: String(shape.type),
                family: familyOf(shape),
                hidden: isHidden || shape.style?.visible === false,
                shape,
            })
        }
        node.children?.().forEach((child: any) => walk(child, isHidden))
    }
    walk(scene, false)
    return out
}

//// RUNNING ////

export interface Run
{
    status: 'success' | 'error' | 'threw'
    error?: string
    ms: number
    shapes: Array<Recorded>
}

/** The `- error:` line of the Runner's banner, on one line, or the first line of whatever it is. */
export function errorLine(raw: unknown): string
{
    const text = String((raw as any)?.message ?? raw ?? '')
    const line = /^- error:\s*'?([\s\S]*?)'?\s*$/m.exec(text)?.[1] ?? text.split('\n').find(l => l.trim()) ?? ''
    return line.replace(/\s+/g, ' ').trim().slice(0, 110)
}

/** A small seeded PRNG (mulberry32), so a script that places things with Math.random()
 *  (ur_house_sketch's windows) draws the same numbers on both kernels — and on every run, so
 *  the table stays a snapshot. Installed for the duration of one script run. */
export function seededRandom(seed: number): () => number
{
    let a = seed >>> 0
    return () =>
    {
        a = (a + 0x6D2B79F5) >>> 0
        let t = a
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

export async function run(runner: Runner, name: string, code: string, kernel: 'mesh' | 'brep'): Promise<Run>
{
    const started = performance.now()
    const realRandom = Math.random
    Math.random = seededRandom(1234)
    try
    {
        const result: any = await Promise.race([
            runner.execute({ kernel, script: { name, code, params: {} }, content: makeDbContent(), outputs: ['default/model/glb'], messages: ['error'] } as any),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`timed out after ${RUN_TIMEOUT_MS}ms`)), RUN_TIMEOUT_MS)),
        ])
        const shapes = record(runner.getScope('default').modeler.scene())
        return {
            status: result.status === 'success' ? 'success' : 'error',
            error: result.status === 'success' ? undefined : errorLine(result.errors?.[0]),
            ms: Math.round(performance.now() - started),
            shapes,
        }
    }
    catch (e: any)
    {
        return { status: 'threw', error: errorLine(e), ms: Math.round(performance.now() - started), shapes: [] }
    }
    finally { Math.random = realRandom }
}

//// COMPARING ////

export interface Pair { mesh: Recorded, brep: Recorded, off: Array<Mismatch>, familyMismatch: boolean }

export interface Row
{
    script: string
    mesh: Run
    brep: Run
    pairs: Array<Pair>
    onlyMesh: Array<Recorded>
    onlyBrep: Array<Recorded>
}

/** A solid whose brep side has any non-planar face went through meshup's tessellation. */
export function toleranceFor(pair: { mesh: Recorded, brep: Recorded }): number
{
    if (pair.mesh.family === 'point') return EXACT
    try
    {
        const brep = pair.brep.shape
        const curved = brep.faces?.().toArray?.().some((f: any) => f.surfaceType?.() !== 'Plane' && !f.isPlanar?.())
            ?? brep.edges?.().toArray?.().some((e: any) => e.edgeType?.() !== 'Line')
        return curved ? TESSELATED : EXACT
    }
    catch { return TESSELATED }
}

export function matchUp(mesh: Array<Recorded>, brep: Array<Recorded>): Pick<Row, 'pairs' | 'onlyMesh' | 'onlyBrep'>
{
    const pairs: Array<Pair> = []
    const brepLeft = [...brep]

    const take = (predicate: (b: Recorded) => boolean): Recorded | undefined =>
    {
        const i = brepLeft.findIndex(predicate)
        return (i === -1) ? undefined : brepLeft.splice(i, 1)[0]
    }
    const compare = (m: Recorded, b: Recorded): Pair => ({
        mesh: m, brep: b,
        familyMismatch: m.family !== b.family,
        off: (m.family === b.family)
            ? mismatches(m.shape, b.shape, toleranceFor({ mesh: m, brep: b }), m.family, { bboxOnly: m.family !== 'solid' })
                .filter(x => x.key.startsWith('bbox.') || x.key === 'volume')
            : [],
    })

    const agrees = (p: Pair) => !p.familyMismatch && !p.off.length
    const sibling = (key: string) => key.replace(/\[\d+\]$/, '') // the path without the sibling index

    // 1. same normalised path, where the two agree
    const disagreeing = mesh.filter(m =>
    {
        const i = brepLeft.findIndex(x => x.key === m.key)
        const pair = (i === -1) ? null : compare(m, brepLeft[i])
        if (pair && agrees(pair)) { pairs.push(pair); brepLeft.splice(i, 1) }
        return !(pair && agrees(pair))
    })
    // 1b. the same shape among its unnamed siblings: the kernels may list the same pieces in
    //     another order (a box's wireframe, its twelve lines), which is not a divergence. Only
    //     where there are few enough siblings to compare each with each.
    const unmatched = disagreeing.filter(m =>
    {
        const candidates = brepLeft.filter(b => b.family === m.family && sibling(b.key) === sibling(m.key))
        if (candidates.length > 200) return true
        const found = candidates.map(b => compare(m, b)).find(agrees)
        if (found) { pairs.push(found); brepLeft.splice(brepLeft.indexOf(found.brep), 1) }
        return !found
    })
    // 1c. same normalised path, agreeing or not
    const meshLeft = unmatched.filter(m =>
    {
        const b = take(x => x.key === m.key)
        if (b) pairs.push(compare(m, b))
        return !b
    })
    // 2. what is left in the same layer, of the same family, paired in creation order — a
    //    shape that lost its name on one kernel (brep ops that rebuild the shape used to drop
    //    it) is still the n-th unnamed solid of that layer. sid itself is not comparable
    //    across kernels: brep hands a fresh sid to every rebuilt shape.
    const parent = (r: Recorded) => r.key.slice(0, r.key.lastIndexOf('/'))
    const onlyMesh: Array<Recorded> = []
    const byGroup = new Map<string, Array<Recorded>>()
    meshLeft.forEach(m =>
    {
        const g = `${parent(m)}|${m.family}`
        byGroup.set(g, [...(byGroup.get(g) ?? []), m])
    })
    byGroup.forEach((meshes, g) =>
    {
        const breps = brepLeft.filter(b => `${parent(b)}|${b.family}` === g).sort((a, b) => a.sid - b.sid)
        meshes.sort((a, b) => a.sid - b.sid).forEach((m, i) =>
        {
            const b = breps[i]
            if (b) { pairs.push(compare(m, b)); brepLeft.splice(brepLeft.indexOf(b), 1) }
            else onlyMesh.push(m)
        })
    })

    pairs.sort((a, b) => a.mesh.sid - b.mesh.sid)
    return { pairs, onlyMesh, onlyBrep: brepLeft }
}

export function bboxOf(r: Recorded): string
{
    try
    {
        const b = r.shape.bbox()
        return `[${[b.min().x, b.min().y, b.min().z, b.max().x, b.max().y, b.max().z].map(round).join(',')}]`
    }
    catch { return '[?]' }
}
