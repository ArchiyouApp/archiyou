/**
 *  anchors.ts — named places a part is put by, and place(), which puts it there.
 *
 *  An anchor is a point with up to two directions:
 *   - `axis`: the way it points, out of its part, as the normal of a face does. The seat of a
 *     bracket points at what it is screwed to, the entry of a screw into the wood.
 *   - `turn`: a second direction square to the axis, for what is not round. It fixes the turn
 *     around the axis.
 *
 *      $anchor('entry', [0, 0, 0], { axis: '-z' })             // of the script: goes with $component().model()
 *      plate.anchor('seat', 'bottom', { axis: '-z', turn: 'x' })   // of a shape or a collection
 *      screw.place(beam.select('F||top'))                      // puts it there, and turns it
 *
 *  Two that meet point at each other: placed on a face or on another part's anchor, the axis goes
 *  against theirs. A plain { at, axis } or a screw of make.fasten() says how the part itself is to
 *  point, so there the axis goes along.
 *
 *  Where they are kept: on the shapes. Every shape of the part has a tag: the set of anchors, and
 *  the transform the shape had since they were set. Both kernels move a collection by moving its
 *  shapes, so this follows every move, copy and regrouping, without a hidden shape that would show
 *  up in a bbox, an export or a parts list. A shape without tags pays one property check per move.
 *
 *  The brep kernel moves everything through Shape._transform(), which calls moveAnchors(). meshup
 *  has a few basic transforms per class: they are wrapped here (followMeshTransforms()).
 */

import * as meshup from '@archiyou/meshup'
import { copyHelper, copyGroups } from './helper'
import { ALIGN_WORDS, EPS, alignPoint, clean, cross, dot, isCollection, isShape, pointOf, putAt, rotationOf, shapesOf, shortestTurn, size, square, sub, times, unit, type Vec } from './placing'
import { trsfApply, trsfApplyDir, trsfIdentity, trsfMirror, trsfMultiply, trsfQuaternion, trsfRotation, trsfScaleAxes, trsfTranslation, type Trsf } from './brep/kernel'

export type AnchorVec = Vec

/** A direction: 'x', '-z', 'up', 'down', 'left', 'right', 'front', 'back', or a vector */
export type AnchorDirection = string | Array<number> | { x: number, y: number, z?: number }

export interface AnchorOptions
{
    /** The way it points: out of the part, at what the part is put on */
    axis?: AnchorDirection
    /** A second direction, square to the axis: which way round it goes. Not for what is round */
    turn?: AnchorDirection
    /** What place() goes by when no anchor is named. Without one it is the first */
    default?: boolean
}

export interface PlaceOptions
{
    /** Which way the anchor's own turn goes on the target: 'x', '-z', a vector */
    turn?: AnchorDirection
}

/** What an anchor has, as a script's manifest knows it: no places, those follow the params */
export interface AnchorInfo { axis: boolean, turn: boolean, default?: boolean }

/** Where an anchor is in one run, as a preset's snapshot keeps it: model units */
export interface AnchorPlace { at: Vec, axis: Vec | null, turn: Vec | null, default?: boolean }

interface AnchorData { name: string, at: Vec, axis: Vec | null, turn: Vec | null, default: boolean }

/** The anchors of one part, where they were when they were set. Never changed: adding one makes a new set */
export type AnchorSet = ReadonlyArray<AnchorData>

interface AnchorTag { set: AnchorSet, moved: Trsf }

/** An anchor as it is now: model coordinates */
export class Anchor
{
    readonly name: string
    readonly at: Vec
    readonly axis: Vec | null
    readonly turn: Vec | null
    /** What place() goes by when none is named */
    readonly default: boolean

    constructor(data: AnchorData)
    {
        this.name = data.name
        this.at = clean(data.at)
        this.axis = data.axis && clean(data.axis)
        this.turn = data.turn && clean(data.turn)
        this.default = data.default
    }
}

/** Two anchors placed on two points: how far their distances may differ (model units) */
export const ANCHOR_FIT_TOLERANCE = 0.1

//// DIRECTIONS ////

const DIRECTIONS: Record<string, Vec> = {
    x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1],
    right: [1, 0, 0], left: [-1, 0, 0], back: [0, 1, 0], front: [0, -1, 0], up: [0, 0, 1], down: [0, 0, -1],
}

function directionOf(d: unknown, what: string): Vec
{
    const text = typeof d === 'string' ? d.trim().toLowerCase() : null
    const named = text === null ? null : DIRECTIONS[text.replace(/^[+-]/, '')]
    const v = named ? (text!.startsWith('-') ? times(named, -1) : named) : (text === null ? pointOf(d) : null)
    const direction = v && unit(v)
    if (!direction)
    {
        throw new Error(`${what}: ${JSON.stringify(d)} is no direction. Give 'x', '-z', 'up', 'down', 'left', 'right', 'front', 'back' or a vector like [0, 0, 1]`)
    }
    return direction
}

//// NAMES ////

function checkName(name: unknown, taken: AnchorSet, says: string): string
{
    if (typeof name !== 'string' || !name.trim()) { throw new Error(`${says}(): give it a name, like ${says}('entry', [0, 0, 0], { axis: '-z' })`) }
    if (ALIGN_WORDS.test(name))
    {
        console.warn(`${says}('${name}'): align() also knows this word as a place on the bounding box. On this part align() now takes the anchor. Another name, like 'seat' or 'entry', keeps both`)
    }
    if (taken.some(a => a.name === name)) { throw new Error(`${says}('${name}'): there is one by this name already`) }
    return name
}

const listed = (set: ReadonlyArray<{ name: string }>): string => (set.length ? `it has: ${set.map(a => a.name).join(', ')}` : 'it has none')

//// SHAPES ////

const isFace = (o: any): boolean => isShape(o) && (o.type === 'Polygon' || o.type === 'Face')
const isOptions = (o: any): boolean => !!o && typeof o === 'object' && !Array.isArray(o) && typeof o.x !== 'number'

interface Flat { at: Vec, normal: Vec, edge: Vec | null }

/** A flat face, or several in one plane (the top of a cut beam), as one: its middle, its normal and
 *  its longest edge. Null when it is no such thing */
function flatOf(target: any): Flat | null
{
    const faces = shapesOf(target)
    if (!faces.length || !faces.every(isFace) || !faces.every(f => f.isPlanar?.() ?? true)) { return null }
    const normals = faces.map(f => unit(pointOf(f.normal())!)!)
    const normal = normals[0]!
    const points = faces.flatMap(f => f.vertices().toArray().map((v: any) => pointOf(v)!)) as Array<Vec>
    const on = points[0]!
    const extent = Math.max(...points.map(p => size(sub(p, on))))
    const level = (p: Vec) => dot(sub(p, on), normal)
    if (normals.some(n => dot(n, normal) < 1 - 1e-6) || points.some(p => Math.abs(level(p)) > Math.max(1e-3, extent * 1e-6))) { return null }

    const middle = [0, 1, 2].map(i => (Math.min(...points.map(p => p[i]!)) + Math.max(...points.map(p => p[i]!))) / 2) as Vec
    const edges = faces.flatMap(f => f.edges().toArray()
        .map((e: any) => sub(pointOf(e.end())!, pointOf(e.start())!))) as Array<Vec>
    const longest = edges.reduce<Vec | null>((best, e) => (size(e) > (best ? size(best) + 1e-6 : EPS) ? e : best), null)
    // one way round, whichever way the edge was drawn: towards +x, else +y
    const forward = longest && (longest[0] < -EPS || (Math.abs(longest[0]) <= EPS && longest[1] < 0) ? times(longest, -1) : longest)
    return { at: sub(middle, times(normal, level(middle))), normal, edge: forward && square(forward, normal) }
}

//// TAGS ////

/** The tag of a collection's or shape's own anchors, or null. A collection made anew (a filter, a
 *  collection(...)) has them when all its shapes do and moved as one */
function tagOf(target: any): AnchorTag | null
{
    const shapes = shapesOf(target)
    const tagsOf = (shape: any): Array<AnchorTag> => shape?._anchored ?? []
    const alike = (tags: Array<AnchorTag>): Map<string, { tag: AnchorTag, count: number }> => tags.reduce((found, tag) =>
    {
        const key = tag.moved.map(v => v.toFixed(6)).join()
        const same = found.get(key)
        if (same) { same.count++ }
        else { found.set(key, { tag, count: 1 }) }
        return found
    }, new Map<string, { tag: AnchorTag, count: number }>())

    if (target?._anchorSet)
    {
        // where most of its shapes went: one that was moved by itself does not take them along
        const own = shapes.flatMap(shape => tagsOf(shape).filter(tag => tag.set === target._anchorSet))
        const groups = [...alike(own).values()]
        return groups.length ? groups.reduce((most, group) => (group.count > most.count ? group : most)).tag : null
    }
    return [...tagsOf(shapes[0])].reverse().find(({ set }) =>
    {
        const theirs = shapes.map(shape => tagsOf(shape).find(tag => tag.set === set))
        return theirs.every(Boolean) && alike(theirs as Array<AnchorTag>).size === 1
    }) ?? null
}

const now = ({ set, moved }: AnchorTag): AnchorSet => set.map(a =>
{
    const axis = a.axis && unit(trsfApplyDir(moved, a.axis))
    return { ...a, at: trsfApply(moved, a.at), axis, turn: a.turn && axis && square(trsfApplyDir(moved, a.turn), axis) }
})

const anchorSetOf = (target: any): AnchorSet =>
{
    const tag = tagOf(target)
    return tag ? now(tag) : []
}

/** Give a collection or shape these anchors, in place of those it had */
export function setAnchors(target: any, set: AnchorSet): void
{
    // only its own: a collection that gets anchors leaves those of a shape in it
    const before = target._anchorSet
    target._anchorSet = set
    shapesOf(target).forEach(shape =>
    {
        shape._anchored = [...(shape._anchored ?? []).filter((tag: AnchorTag) => tag.set !== before), { set, moved: trsfIdentity() }]
    })
}

/** Take all anchors off a shape: what a component's own components had is not of the component */
export function dropAnchors(shape: any): void
{
    shape._anchored = undefined
    shape._anchorSet = undefined
}

/** A shape was moved: what it carries went along */
export function moveAnchors(shape: any, trsf: Trsf): void
{
    if (!shape._anchored) { return }
    shape._anchored = shape._anchored.map((tag: AnchorTag) => ({ set: tag.set, moved: trsfMultiply(trsf, tag.moved) }))
}

/** A copy (of a shape or a collection) has the anchors of what it was copied from, and is
 *  a helper as that was */
export function copyMarks(from: any, to: any): void
{
    if (from?._anchorSet) { to._anchorSet = from._anchorSet }
    if (from?._anchored) { to._anchored = from._anchored }
    copyHelper(from, to)
}

//// DEFINING ////

/** A set with one more anchor, from what anchor(name, what, where, options) was given.
 *  `says`: how it was called, for the errors: '$anchor' for the script's own */
export function withAnchor(set: AnchorSet, name: string, what: any, where?: any, options?: AnchorOptions, says = 'anchor'): AnchorSet
{
    checkName(name, set, says)
    if (options === undefined && isOptions(where)) { options = where; where = undefined }
    const { axis: axisGiven, turn: turnGiven, default: isDefault, ...rest } = options ?? {}
    const unknown = Object.keys(rest)
    if (unknown.length) { throw new Error(`${says}('${name}'): no option '${unknown[0]}'. It takes axis, turn and default`) }

    // another part's anchor, handed on
    const handed = what instanceof Anchor ? what : null
    const shape = isShape(what) || isCollection(what)
    const flat = shape && where === undefined ? flatOf(what) : null
    const at = handed?.at ?? flat?.at ?? (shape ? alignPoint(what, where ?? 'center') : pointOf(what))
    if (!at) { throw new Error(`${says}('${name}'): give a point like [0, 0, 0], or a shape and a place on it: ${says}('${name}', body, 'bottom', { axis: '-z' })`) }

    const axis = axisGiven !== undefined ? directionOf(axisGiven, `${says}('${name}'), axis`) : (handed?.axis ?? flat?.normal ?? null)
    const second = turnGiven !== undefined ? directionOf(turnGiven, `${says}('${name}'), turn`) : (handed?.turn ?? null)
    if (second && !axis) { throw new Error(`${says}('${name}'): a turn goes around an axis: give the axis too`) }
    const turn = second && square(second, axis!)
    if (second && !turn) { throw new Error(`${says}('${name}'): its turn runs along its axis. Give a direction square to it`) }

    const others = isDefault ? set.map(a => ({ ...a, default: false })) : set
    return [...others, { name, at, axis, turn, default: !!isDefault }]
}

/** What place() goes by when none is named */
const defaultOf = <T extends { default: boolean }>(set: ReadonlyArray<T>): T | undefined => set.find(a => a.default) ?? set[0]

export function anchorsFrom(set: AnchorSet): Array<Anchor>
{
    const first = defaultOf(set)
    return set.map(a => new Anchor({ ...a, default: a === first }))
}

export function findAnchor(set: AnchorSet, name: string, where: string): Anchor
{
    const found = anchorsFrom(set).find(a => a.name === name)
    if (!found) { throw new Error(`${where}: no anchor '${name}'; ${listed(set)}`) }
    return found
}

/** A set as a script's manifest keeps it */
export function anchorsInfo(set: AnchorSet): Record<string, AnchorInfo>
{
    return Object.fromEntries(anchorsFrom(set).map(a => [a.name, { axis: !!a.axis, turn: !!a.turn, ...(a.default ? { default: true } : {}) }]))
}

/** Where the anchors of a set are */
export function anchorPlaces(set: AnchorSet): Record<string, AnchorPlace>
{
    return Object.fromEntries(anchorsFrom(set).map(a => [a.name, { at: a.at, axis: a.axis, turn: a.turn, ...(a.default ? { default: true } : {}) }]))
}

//// PLACING ////

/** Where a part's anchor goes: the way its axis has to point, and what its turn can go by */
interface Target { at: Vec, axis: Vec | null, turn: Vec | null, edge: Vec | null }

function targetOf(target: any): Target
{
    // anchors and faces look out of their own part: the two point at each other
    if (target instanceof Anchor) { return { at: target.at, axis: target.axis && times(target.axis, -1), turn: target.turn, edge: null } }
    if (isShape(target) || isCollection(target))
    {
        if (target.type === 'Vertex') { return { at: pointOf(target)!, axis: null, turn: null, edge: null } }
        const flat = flatOf(target)
        if (flat) { return { at: flat.at, axis: times(flat.normal, -1), turn: null, edge: flat.edge } }
        const count = shapesOf(target).length
        const what = isCollection(target) ? `${count} shapes that are not one flat face` : `a ${target.type} that is no flat face`
        throw new Error(`place(): the target is ${what}. Give a face (beam.select('F||top')), an anchor (door.anchor('hinge')), a point or { at, axis }`)
    }
    const at = pointOf(target)
    if (at) { return { at, axis: null, turn: null, edge: null } }
    // { at, axis, turn }, or a screw of make.fasten(): { head, direction }: how the part itself points
    const place = target && typeof target === 'object' ? pointOf(target.at ?? target.head) : null
    if (!place) { throw new Error(`place(): this is no place to put it. Give a face (beam.select('F||top')), an anchor (door.anchor('hinge')), a point or { at: [0, 0, 0], axis: '-z' }`) }
    const direction = target.axis ?? target.direction
    const axis = direction === undefined || direction === null ? null : directionOf(direction, 'place(), axis')
    const turn = target.turn === undefined || target.turn === null ? null : directionOf(target.turn, 'place(), turn')
    return { at: place, axis, turn, edge: null }
}

/** One anchor on one target */
function placeOne(part: any, anchor: Anchor, target: Target, options: PlaceOptions): void
{
    const says = `place() by anchor '${anchor.name}'`
    const given = options.turn === undefined ? null : directionOf(options.turn, 'place(), turn')
    if (given && !anchor.turn) { throw new Error(`${says}: it has no turn of its own to lay along ${JSON.stringify(options.turn)}. Set one: anchor('${anchor.name}', ..., { axis, turn })`) }
    if (given && !target.axis) { throw new Error(`${says}: a turn needs a target with an axis: a face, an anchor with one, or { at, axis }`) }
    if (!anchor.axis || !target.axis) { return putAt(part, null, anchor.at, target.at) }
    if (!anchor.turn) { return putAt(part, shortestTurn(anchor.axis, target.axis), anchor.at, target.at) }

    const axis = target.axis
    const turn = given ? square(given, axis)
        : (target.turn && square(target.turn, axis)) ?? square([0, 0, 1], axis) ?? target.edge ?? square([1, 0, 0], axis)
    if (!turn) { throw new Error(`${says}: turn ${JSON.stringify(options.turn)} runs along the axis there. Give a direction in the face`) }
    putAt(part, rotationOf(anchor.axis, axis, anchor.turn, turn), anchor.at, target.at)
}

/** Two or three anchors on as many targets: the first lands, the others give the turn */
function placeMany(part: any, anchors: Array<Anchor>, targets: Array<Target>, options: PlaceOptions): void
{
    if (options.turn !== undefined) { throw new Error('place(): with more than one anchor these fix the turn: leave { turn } out') }
    const pairs = anchors.flatMap((a, i) => anchors.slice(i + 1).map((b, j) => ({ a, b, to: targets[i]!, and: targets[i + 1 + j]! })))
    pairs.forEach(({ a, b, to, and }) =>
    {
        const own = size(sub(b.at, a.at)), there = size(sub(and.at, to.at))
        if (own < EPS) { throw new Error(`place(): anchors '${a.name}' and '${b.name}' are at the same point`) }
        if (Math.abs(own - there) > ANCHOR_FIT_TOLERANCE)
        {
            throw new Error(`place(): it does not fit: anchors '${a.name}' and '${b.name}' are ${round(own)} apart, their targets ${round(there)}`)
        }
    })
    const [first, second, third] = anchors, [to, and, last] = targets
    const from = unit(sub(second!.at, first!.at))!, along = unit(sub(and!.at, to!.at))!
    // what fixes the spin around the line between the first two: a third point, else their axis
    const own = third ? square(sub(third.at, first!.at), from) : (first!.axis && square(first!.axis, from))
    const there = last ? square(sub(last.at, to!.at), along) : (to!.axis && square(to!.axis, along))
    if (third && (!own || !there)) { throw new Error('place(): the three anchors are on one line, and leave the turn around it open. Take two, or one beside the line') }
    putAt(part, own && there ? rotationOf(from, along, own, there) : shortestTurn(from, along), first!.at, to!.at)
}

const round = (v: number): number => Math.round(v * 100) / 100

/** place(target, anchor?, options?): see AnchorMethods.place() */
export function placeByAnchors(part: any, target: any, anchor?: any, options?: PlaceOptions): void
{
    if (options === undefined && isOptions(anchor) && !(anchor instanceof Anchor)) { options = anchor; anchor = undefined }
    const unknown = Object.keys(options ?? {}).filter(key => key !== 'turn')
    if (unknown.length) { throw new Error(`place(): no option '${unknown[0]}'. It takes turn`) }

    const set = anchorSetOf(part)
    if (!set.length) { throw new Error(`place(): this has no anchors to go by. Name one: .anchor('seat', 'bottom', { axis: '-z' }), or in a component's script $anchor('seat', [0, 0, 0], { axis: '-z' })`) }
    const named = (name: any) => findAnchor(set, name instanceof Anchor ? name.name : name, 'place()')

    if (!Array.isArray(target) || pointOf(target))
    {
        if (Array.isArray(anchor)) { throw new Error(`place(): ${anchor.length} anchors on one target. Give as many: place([a, b], ['${anchor.join(`', '`)}'])`) }
        return placeOne(part, anchor === undefined ? named(defaultOf(set)!.name) : named(anchor), targetOf(target), options ?? {})
    }
    if (target.length < 2 || target.length > 3 || !Array.isArray(anchor) || anchor.length !== target.length)
    {
        throw new Error(`place(): give two or three targets and as many anchors by name: place([door.anchor('a'), door.anchor('b')], ['hole1', 'hole2'])`)
    }
    placeMany(part, anchor.map(named), target.map(targetOf), options ?? {})
}

/** align() by anchor names: true when it did it, false when it is about bounding boxes only */
function alignedByAnchors(part: any, other: any, pivot: any, alignment: any): boolean
{
    // a name only where there are anchors: a word align() does not know is its own to refuse
    const byName = (target: any, name: any): Vec | null =>
    {
        if (typeof name !== 'string' || !(isShape(target) || isCollection(target))) { return null }
        const set = anchorSetOf(target)
        // the anchor goes before the place on the bounding box of the same name
        const isWord = ALIGN_WORDS.test(name) && !set.some(a => a.name === name)
        return set.length && !isWord ? findAnchor(set, name, 'align()').at : null
    }
    const from = byName(part, pivot), to = byName(other, alignment)
    if (!from && !to) { return false }
    const target = to ?? (other instanceof Anchor ? other.at : pointOf(other)) ?? alignPoint(other, alignment ?? 'center')
    part.translate(sub(target, from ?? alignPoint(part, pivot ?? 'center')))
    return true
}

//// METHODS ////

/** Put the methods on a kernel's Shape or ShapeCollection: anchor(), anchors(), and place() and
 *  align() that also know anchors. Wraps those of the class itself, over their input checks */
export function addAnchorMethods(proto: any): void
{
    const wrap = (name: string, make: (original: any) => any) =>
    {
        if (Object.prototype.hasOwnProperty.call(proto, name)) { proto[name] = make(proto[name]) }
    }
    proto.anchor = function (this: any, name: string, what?: any, where?: any, options?: AnchorOptions): any
    {
        if (what === undefined) { return findAnchor(anchorSetOf(this), name, 'anchor()') }
        // .anchor('seat', 'bottom', { ... }): a place on the part itself
        const onSelf = typeof what === 'string'
        setAnchors(this, onSelf ? withAnchor(anchorSetOf(this), name, this, what, options ?? where) : withAnchor(anchorSetOf(this), name, what, where, options))
        return this
    }
    proto.anchors = function (this: any): Array<Anchor>
    {
        return anchorsFrom(anchorSetOf(this))
    }
    wrap('place', place => function (this: any, target?: any, ...more: Array<any>)
    {
        if (target === undefined || target === null || typeof target === 'number') { return place.call(this, target ?? undefined) }
        placeByAnchors(this, target, ...more)
        return this
    })
    ;['align', 'alignTo'].forEach(name => wrap(name, align => function (this: any, other: any, pivot?: any, alignment?: any)
    {
        return alignedByAnchors(this, other, pivot, alignment) ? this
            : align.call(this, other instanceof Anchor ? other.at : other, pivot, alignment)
    }))
}

//// THE MESH KERNEL ////

/** meshup is a package of its own, which knows nothing of anchors: have its basic transforms say
 *  what they did. Every other transform goes through these */
function followMeshTransforms(): void
{
    const { Solid, Curve, Polygon, Vertex } = meshup as any
    const ORIGIN: Vec = [0, 0, 0]
    const vec = (...args: Array<any>): Vec => pointOf((meshup.Point as any).from(...args))!
    const rad = (angle: number): number => angle * Math.PI / 180
    const axisOf = (axis: any): Vec => (typeof axis === 'string' ? DIRECTIONS[axis]! : vec(axis))
    /** `trsf` is worked out before the transform. `whole`: it is all of it, what the transform
     *  calls on its way does not count again */
    const follow = (Class: any, name: string, whole: boolean, trsf: (shape: any, ...args: Array<any>) => Trsf) =>
    {
        const original = Class.prototype[name]
        if (typeof original !== 'function') { throw new Error(`anchors: meshup's ${Class.name} has no ${name}() any more`) }
        Class.prototype[name] = function (this: any, ...args: Array<any>)
        {
            if (!this._anchored || this._anchorsHeld) { return original.apply(this, args) }
            moveAnchors(this, trsf(this, ...args))
            if (!whole) { return original.apply(this, args) }
            this._anchorsHeld = true
            try { return original.apply(this, args) }
            finally { this._anchorsHeld = false }
        }
    }

    const all = [Solid, Curve, Polygon, Vertex]
    all.forEach(Class =>
    {
        follow(Class, 'translate', true, (_shape, px, dy, dz) => trsfTranslation(typeof dy === 'number' ? vec(px, dy, dz ?? 0) : vec(px)))
        // about the origin; Solid and Polygon then translate back to where they were
        follow(Class, 'rotateQuaternion', false, (_shape, w, x, y, z) => trsfQuaternion(typeof w === 'object' ? [w.x, w.y, w.z, w.w] : [x ?? 0, y ?? 0, z ?? 0, w]))
        follow(Class, 'scale', true, (shape, factor, origin) =>
            trsfScaleAxes(typeof factor === 'number' ? [factor, factor, factor] : vec(factor), origin ? vec(origin) : vec(shape.center())))
        follow(Class, 'mirror', true, (shape, dir, pos) =>
        {
            const normal = axisOf(dir)
            // a longer vector without a position is both, on these two
            const both = pos === undefined && size(normal) > 1 + 1e-6 && (Class === Solid || Class === Polygon)
            const middle = () => (Class === Vertex ? ORIGIN : vec(Class === Curve ? shape.bbox().center() : shape.center()))
            const at = both ? normal : !pos ? middle() : typeof pos === 'number' ? times(normal, pos) : vec(pos)
            return trsfMirror(at, normal)
        })
        const copy = Class.prototype._copy
        Class.prototype._copy = function (this: any)
        {
            const made = copy.call(this)
            copyMarks(this, made)
            return made
        }
    })
    ;[Solid, Polygon].forEach(Class => follow(Class, 'rotate', true, (_shape, angle, axis = 'z') => trsfRotation(ORIGIN, axisOf(axis), rad(angle))))
    follow(Curve, 'rotateAround', true, (shape, angle, axis = 'z', pivot) => trsfRotation(pivot ? vec(pivot) : vec(shape.center()), axisOf(axis), rad(angle)))
    follow(Curve, '_shift', true, (_shape, x, y, z) => trsfTranslation([x, y, z]))
    follow(Solid, 'place', true, (shape, z = 0) => trsfTranslation([0, 0, z - shape.bbox().min().z]))
    // where the kernel takes its centre is its own business: go by how far the box went
    const { moveToCenter } = Solid.prototype
    Solid.prototype.moveToCenter = function (this: any)
    {
        const corner = (): Vec => vec(this.bbox().min())
        const before = this._anchored ? corner() : null
        const made = moveToCenter.call(this)
        if (before) { moveAnchors(this, trsfTranslation(sub(corner(), before))) }
        return made
    }
}

const MeshCollection = meshup.ShapeCollection as any
// meshup's curves, polygons and vertices have no place(z): theirs is by the bounding box, as on brep
const placeByBox = function (this: any, z: number = 0): any
{
    const box = this.bbox()
    return box ? this.translate(0, 0, z - box.min().z) : this
}
;['Curve', 'Polygon', 'Vertex'].forEach(name =>
{
    const proto = (meshup as any)[name].prototype
    proto.place ??= placeByBox
})
followMeshTransforms()
;[meshup.Shape, meshup.Solid, meshup.Curve, meshup.Polygon, meshup.Vertex, MeshCollection].forEach((Class: any) => addAnchorMethods(Class.prototype))
;['copy', 'clone'].forEach(name =>
{
    const original = MeshCollection.prototype[name]
    MeshCollection.prototype[name] = function (this: any)
    {
        const made = original.call(this)
        copyMarks(this, made)
        copyGroups(this, made)
        return made
    }
})

//// TYPES ////

/** What a part can be put on: a face, an anchor, a point, a place with a direction, or a screw of make.fasten() */
export type PlaceTarget = Anchor | Record<string, any> | Array<number>

/** The methods, for the brep classes to declare (the mesh ones are declared below) */
export interface AnchorMethods
{
    /** Name a place this is put by, or read one: `bracket.anchor('seat')`.
     *
     *  An anchor is a point; its `axis` is the way it points, out of the part at what it is put on;
     *  its `turn` a second direction, for what is not round. It follows every move and copy.
     *
     *  @example
     *  bracket = box(60, 40, 3)
     *  bracket.anchor('seat', 'bottom', { axis: '-z', turn: 'x' })
     *  post = box(100, 100, 1000).moveX(300)
     *  bracket.place(post.select('F||front'))
     */
    anchor(name: string): Anchor
    anchor(name: string, at: string | Record<string, any> | Array<number>, where?: string | Array<number> | AnchorOptions, options?: AnchorOptions): this
    /** The anchors it has, as they are now */
    anchors(): Array<Anchor>
}

declare module '@archiyou/meshup' {
    interface Shape {
        /** Name a place this is put by, or read one: `bracket.anchor('seat')`.
         *
         *  An anchor is a point; its `axis` is the way it points, out of the part at what it is put
         *  on; its `turn` a second direction, for what is not round. It follows every move and copy.
         *
         *  @example
         *  bracket = box(60, 40, 3)
         *  bracket.anchor('seat', 'bottom', { axis: '-z', turn: 'x' })
         *  post = box(100, 100, 1000).moveX(300)
         *  bracket.place(post.select('F||front'))
         */
        anchor(name: string): Anchor
        anchor(name: string, at: string | Record<string, any> | Array<number>, where?: string | Array<number> | AnchorOptions, options?: AnchorOptions): this
        /** The anchors it has, as they are now */
        anchors(): Array<Anchor>
    }
    interface Solid {
        /** Put it somewhere by an anchor (see anchor()), moved and turned: on a face, on another
         *  part's anchor, at a point, or at `{ at, axis }`. Without a name by its default anchor.
         *  Two or three targets take as many anchors, and have to be as far apart.
         *  With a number, or nothing: on that height, by its underside.
         *
         *  The turn on a face is `{ turn }` when given, else the target's own, else upright, and on
         *  a face lying flat along its longest edge.
         *
         *  @example
         *  screw = cylinder(4, 80).anchor('head', 'top', { axis: '-z' })
         *  beam = box(1000, 100, 200)
         *  screw.place(beam.select('F||front'))
         */
        place(target: any, anchor?: string | Array<string> | PlaceOptions, options?: PlaceOptions): this
    }
    interface Curve {
        /** Put it somewhere by an anchor, see Solid.place(). With a number: on that height */
        place(target?: number | PlaceTarget | Array<PlaceTarget>, anchor?: string | Array<string> | PlaceOptions, options?: PlaceOptions): this
    }
    interface Polygon {
        /** Put it somewhere by an anchor, see Solid.place(). With a number: on that height */
        place(target?: number | PlaceTarget | Array<PlaceTarget>, anchor?: string | Array<string> | PlaceOptions, options?: PlaceOptions): this
    }
    interface ShapeCollection {
        /** Name a place the collection is put by, or read one, see Shape.anchor(). A component's
         *  model has those its script names with $anchor(). */
        anchor(name: string): Anchor
        anchor(name: string, at: string | Record<string, any> | Array<number>, where?: string | Array<number> | AnchorOptions, options?: AnchorOptions): this
        /** The anchors it has, as they are now */
        anchors(): Array<Anchor>
        /** Put the collection somewhere as one, by an anchor, see Solid.place():
         *  `$component('screw').model().place(beam.select('F||top'))`. */
        place(target: any, anchor?: string | Array<string> | PlaceOptions, options?: PlaceOptions): this
    }
}
