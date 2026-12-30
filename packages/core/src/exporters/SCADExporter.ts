/**
 * SCADExporter.ts
 *
 * OpenSCAD (.scad) export. A shape whose recipe the recorder captured (boxes, boxbetween, cylinders,
 * cones, spheres, extrusions, transforms and booleans) becomes OpenSCAD CSG: cube(), cylinder(),
 * sphere(), linear_extrude() under translate()/rotate()/mirror()/scale(), inside
 * difference()/union()/intersection(). Anything else becomes a closed polyhedron() of its real
 * geometry. Design and state: plans/OPENSCAD_IO.md.
 *
 * The file carries the MODEL, not the script's logic: fixed numbers, no Customizer parameters. The
 * script's parameter values are listed in a comment for reference only.
 *
 * Sections
 *   1. Options
 *   2. Text        numbers, vectors, comments, identifiers, colours
 *   3. Frames      a 3x4 affine as translate() rotate() mirror()/scale(), or multmatrix() for a shear
 *   4. Mapping     recipe nodes -> OpenSCAD CSG (SCAD_MAPPING)
 *   5. Baking      polyhedron() from a welded shell, of either kernel
 *   6. 2D          polygon() for closed curves, faces and flat surfaces
 *   7. Scene walk  buildSCAD()
 *
 * Facts about OpenSCAD this file relies on (2021.01 and later):
 *
 *  - cube(size, center = true) is centred on the origin, the recipe's box frame. cylinder() stands on
 *    z = 0 along +Z, the recipe's cylinder and cone frame. sphere() is centred.
 *  - linear_extrude(height) sweeps a 2D shape from z = 0 to z = height along +Z. Under a multmatrix
 *    that adds a share of z to x and y, that is an exact oblique (sheared) extrusion.
 *  - rotate([a, b, c]) turns about x, then y, then z, in degrees. mirror([1, 0, 0]) flips x.
 *    Transforms written in a row apply from right to left: the one next to the shape first.
 *  - polyhedron() wants each face's points clockwise when looking at the face from outside.
 *  - A module named like a builtin (cube, rotate...) shadows it everywhere, so part names never are.
 *  - 2D objects render in the XY plane only; a 2D part in another plane is written in its own plane's
 *    coordinates, with the plane in a comment.
 *  - OpenSCAD has no units. Coordinates are the model's own units; STL readers assume millimetres.
 */

import * as meshup from '@archiyou/meshup'

import type { ModelUnits } from '../modeler/types'
import { isBrepShape, brepShapeToMeshup, DEFAULT_MESHING_QUALITY } from '../modeler/brep/toMeshup'
import { toRgb01 } from './exportStyle'
import { exportFilter, type ExportScopeOptions } from './exportScope'
import { weldFaces, meshFaces, polygonFace, newell, cross, dot, sub, scale, len, unit, type Vec3, type PlanarFace, type WeldedFaces } from './exportGeometry'
import {
    recipeOf, resolveRecipe, mapRecipe, affineApply, RecipeReport,
    type Affine, type LeafNode, type BooleanNode, type RecipeMapping, type MapContext,
} from '../modeler/Recipe'

/** A scene node as the exporter walks it. Its shape is of either kernel. */
type SceneNode = meshup.SceneNode<any>

/** What the shapes of both kernels share */
interface AnyShape
{
    type: string
    name(): string | undefined
    style: meshup.Style
}

//// 1. OPTIONS ////

export interface SCADParam
{
    name: string
    type?: string
    default?: unknown
    _value?: unknown
    value?: unknown
}

export interface toSCADOptions extends ExportScopeOptions
{
    /** Model units of the scene, stated in the header; coordinates are not scaled */
    units?: ModelUnits
    /** Script name and version for the header */
    name?: string
    version?: string
    /** Script parameters, listed in the header for reference only */
    params?: SCADParam[]
    /** Emit CSG from recipes (default). Off bakes every shape. */
    parametric?: boolean
    /** Facets for cylinders, cones and spheres; default: the kernel's quality settings */
    fn?: number
}

export interface SCADPart
{
    /** Module name in the file, also the PART value that selects it */
    module: string
    /** The shape's own name */
    label: string
    /** Scene path of the shape's node, its identity across runs */
    path: string
    kind: 'csg' | 'baked' | '2d'
    reason?: string
}

export interface SCADResult
{
    text: string
    parts: SCADPart[]
    report: RecipeReport
}

//// 2. TEXT ////

/** A value OpenSCAD cannot read. The shape that holds it is skipped and listed, not written as 0. */
export class SCADValueError extends Error {}

/** A number as OpenSCAD reads it back: 12 significant digits, float noise and negative zero gone */
export function scadNumber(n: number): string
{
    if (!Number.isFinite(n)) throw new SCADValueError(`a coordinate is ${n}`)
    if (Math.abs(n) < 1e-9) return '0'
    return String(Number(n.toPrecision(12)))
}

export const scadVector = (v: readonly number[]) => `[${v.map(scadNumber).join(', ')}]`

/** A line comment. Names of shapes, layers and scripts are the user's: whatever they hold, the
 *  comment stays one line, so a line break in a name cannot put the rest of it in the file as code. */
export function scadComment(text: unknown): string
{
    return `// ${String(text ?? '').replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, ' ').trimEnd()}`
}

/** Keywords, builtin modules and builtin functions: a module with one of these names would shadow it */
const SCAD_RESERVED = new Set([
    'module', 'function', 'if', 'else', 'for', 'let', 'each', 'true', 'false', 'undef', 'include', 'use', 'assert', 'echo',
    'cube', 'sphere', 'cylinder', 'polyhedron', 'square', 'circle', 'polygon', 'text', 'import', 'surface', 'projection',
    'linear_extrude', 'rotate_extrude', 'translate', 'rotate', 'scale', 'resize', 'mirror', 'multmatrix', 'color', 'offset',
    'hull', 'minkowski', 'union', 'difference', 'intersection', 'intersection_for', 'render', 'children', 'group', 'parent_module',
    'abs', 'sign', 'sin', 'cos', 'tan', 'acos', 'asin', 'atan', 'atan2', 'floor', 'round', 'ceil', 'ln', 'log', 'pow', 'sqrt',
    'exp', 'min', 'max', 'norm', 'cross', 'len', 'concat', 'lookup', 'str', 'chr', 'ord', 'search', 'rands', 'version',
    'version_num', 'is_undef', 'is_bool', 'is_num', 'is_string', 'is_list', 'is_function', 'PART',
])

/** Unique OpenSCAD identifiers from shape names */
export class SCADNames
{
    private used = new Set<string>()

    allocate(label: string): string
    {
        let base = String(label ?? '').normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '')
        if (!base) base = 'part'
        if (/^[0-9]/.test(base)) base = `part_${base}`
        if (SCAD_RESERVED.has(base) || base.startsWith('$')) base = `${base}_part`
        let name = base
        for (let n = 2; this.used.has(name); n++) name = `${base}_${n}`
        this.used.add(name)
        return name
    }
}

const indent = (text: string, by = '    ') => text.split('\n').map(l => (l ? by + l : l)).join('\n')
const block = (head: string, children: string[]) => `${head} {\n${children.map(c => indent(c)).join('\n')}\n}`

/** color() for the colour and opacity someone chose, on the shape or a layer above it. Nothing when
 *  neither was chosen: the viewer's default shape colour is not the model's colour. */
function colorOf(node: SceneNode, shape: AnyShape): string | null
{
    const own = shape.style.explicitData()
    const inherited = node.effectiveStyle().explicitData()
    const color = own.color ?? inherited.color
    const opacity = own.opacity ?? inherited.opacity ?? 1
    if ((color === undefined || color === null) && opacity >= 1) return null
    const channel = (c: number) => Math.round(c * 1000) / 1000
    const [r, g, b] = toRgb01(color ?? '#cccccc').map(channel)
    return `color(${scadVector(opacity < 1 ? [r, g, b, channel(opacity)] : [r, g, b])})`
}

//// 3. FRAMES ////

/*  A recipe places every primitive with one affine. Written as a matrix it is exact and unreadable;
    someone who opens the file wants to see where a part is and how it is turned. So the affine is
    taken apart into what OpenSCAD users write themselves:

        translate([x, y, z]) rotate([a, b, c]) mirror([1, 0, 0]) | scale([sx, sy, sz])  shape

    That covers every move, rotation, mirror and scale along the shape's own axes, which is what
    scripts do to parts. What is written is checked against the affine, so the short form is never
    a different placement. A shear (a scale across a rotated shape) has no such form and stays a
    multmatrix().

    A mirror that changes nothing is left out: a centred cube mirrored along one of its own axes is
    the same cube. The caller says along which of its axes a shape is its own mirror image. */

/** The axes along which a shape is its own mirror image: all three of a centred cube and of a sphere,
 *  x and y of a cylinder or cone that stands on z = 0 */
export type MirrorAxes = readonly [boolean, boolean, boolean]
const NO_AXES: MirrorAxes = [false, false, false]
const ALL_AXES: MirrorAxes = [true, true, true]
const ROUND_AXES: MirrorAxes = [true, true, false]

/** Sine and cosine of an angle in degrees, exact at the quarter turns as OpenSCAD's own are */
function sinCos(degrees: number): [number, number]
{
    const quarter = degrees / 90
    if (Number.isInteger(quarter)) return ([[0, 1], [1, 0], [0, -1], [-1, 0]] as Array<[number, number]>)[((quarter % 4) + 4) % 4]
    const radians = degrees * Math.PI / 180
    return [Math.sin(radians), Math.cos(radians)]
}

/** The matrix of rotate([a, b, c]), row by row: a turn about x, then y, then z */
function eulerMatrix([a, b, c]: readonly number[]): number[]
{
    const [sa, ca] = sinCos(a), [sb, cb] = sinCos(b), [sc, cc] = sinCos(c)
    return [
        cb * cc, sa * sb * cc - ca * sc, ca * sb * cc + sa * sc,
        cb * sc, sa * sb * sc + ca * cc, ca * sb * sc - sa * cc,
        -sb, sa * cb, ca * cb,
    ]
}

/** The angles of rotate([a, b, c]) for a rotation matrix (row by row), as they are written. Every
 *  rotation has two such answers: the one with the fewest turns is given. */
function eulerAngles(R: readonly number[]): [number, number, number]
{
    const degrees = (radians: number) => radians * 180 / Math.PI
    /** In (-180, 180], rounded as it is written */
    const written = (angle: number) =>
    {
        const wrapped = Number(scadNumber(((angle + 180) % 360 + 360) % 360 - 180))
        return wrapped === -180 ? 180 : wrapped
    }
    // sine and cosine of the turn about y; by its cosine, which stays exact close to a quarter turn
    const [sinB, cosB] = [-R[6], Math.hypot(R[0], R[3])]
    // at a quarter turn about y, the turns about x and z are one and the same: all of it goes to x
    const first: [number, number, number] = cosB < 1e-12
        ? [degrees(Math.atan2(sinB > 0 ? R[1] : -R[1], R[4])), sinB > 0 ? 90 : -90, 0]
        : [degrees(Math.atan2(R[7], R[8])), degrees(Math.atan2(sinB, cosB)), degrees(Math.atan2(R[3], R[0]))]
    const answers = [first, [first[0] + 180, 180 - first[1], first[2] + 180]].map(angles => angles.map(written) as [number, number, number])
    const turns = (angles: number[]) => angles.filter(angle => angle !== 0).length
    return turns(answers[1]) < turns(answers[0]) ? answers[1] : answers[0]
}

/** The linear part L of an affine (row by row) as rotate() and scale() or mirror() calls, outermost
 *  first. `axes` are its columns when the scale is along the shape's own axes (rotate() scale()),
 *  its rows when it is along the world's (scale() rotate()). Null when the axes are not
 *  perpendicular (a shear), or when what would be written is not L. */
function rotationAndScale(L: readonly number[], axes: Vec3[], scaleInside: boolean, own: MirrorAxes): string[] | null
{
    const lengths = axes.map(len)
    const largest = Math.max(...lengths)
    if (lengths.some(l => l <= 1e-12 * largest)) return null
    const units = axes.map(unit)
    if (![[0, 1], [0, 2], [1, 2]].every(([i, j]) => Math.abs(dot(units[i], units[j])) < 1e-9)) return null

    // a mirror is a scale of -1 along one axis: the axis that leaves the simplest rotation. Along an
    // axis the shape is its own mirror image in, it is nothing at all, so such an axis goes first.
    const mirrored = dot(units[0], cross(units[1], units[2])) < 0
    const free = (axis: number) => scaleInside && own[axis]
    const flips = !mirrored ? [-1] : [0, 1, 2].some(free) ? [0, 1, 2].filter(free) : [0, 1, 2]
    const candidates = flips.map(flipped =>
    {
        const signs = [0, 1, 2].map(i => (i === flipped ? -1 : 1))
        const [x, y, z] = units.map((axis, i) => scale(axis, signs[i]))
        const angles = eulerAngles(scaleInside ? [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]] : [...x, ...y, ...z])
        // what is checked against L has the mirror; what is written leaves a mirror that changes nothing out
        const exact = lengths.map((l, i) => Number(scadNumber(l * signs[i])))
        return { angles, exact, factors: exact.map((f, i) => (i === flipped && free(i) ? -f : f)), turns: angles.filter(angle => angle !== 0).length }
    })
    const { angles, exact, factors, turns } = candidates.reduce((best, next) => (next.turns < best.turns ? next : best))

    const written = eulerMatrix(angles).map((value, i) => value * exact[scaleInside ? i % 3 : Math.floor(i / 3)])
    if (written.some((value, i) => Math.abs(value - L[i]) > 1e-9 * largest)) return null

    const rotate = turns ? [`rotate(${scadVector(angles)})`] : []
    const sized = factors.every(f => f === 1) ? []
        : factors.every(f => Math.abs(f) === 1) ? [`mirror(${scadVector(factors.map(f => (f < 0 ? 1 : 0)))})`]
        : [`scale(${scadVector(factors)})`]
    return scaleInside ? [...rotate, ...sized] : [...sized, ...rotate]
}

/** `body` placed by the affine, in the most readable form that is exactly it: nothing for the
 *  identity, else translate() rotate() mirror()/scale(), and multmatrix() only for a shear.
 *  `own`: the axes along which the body is its own mirror image, where a mirror is left out. */
export function placed(M: Affine, body: string, own: MirrorAxes = NO_AXES): string
{
    const L = [M[0], M[1], M[2], M[4], M[5], M[6], M[8], M[9], M[10]]
    const columns: Vec3[] = [[L[0], L[3], L[6]], [L[1], L[4], L[7]], [L[2], L[5], L[8]]]
    const rows: Vec3[] = [[L[0], L[1], L[2]], [L[3], L[4], L[5]], [L[6], L[7], L[8]]]
    const turned = rotationAndScale(L, columns, true, own) ?? rotationAndScale(L, rows, false, own)
    if (!turned)
    {
        const matrix = [0, 1, 2].map(r => scadVector([M[r * 4], M[r * 4 + 1], M[r * 4 + 2], M[r * 4 + 3]]))
        return `multmatrix([${matrix.join(', ')}, [0, 0, 0, 1]]) ${body}`
    }
    const move = scadVector([M[3], M[7], M[11]])
    return [...(move === '[0, 0, 0]' ? [] : [`translate(${move})`]), ...turned, body].join(' ')
}

//// 4. MAPPING ////

interface MappingEnv { sphereFn: number; fileFn: number }

const TINY = 1e-12

/** `vector` without its share along the unit vector `n`: what is left lies in the plane n stands on */
const inPlane = (vector: Vec3, n: Vec3): Vec3 => sub(vector, scale(n, dot(vector, n)))

/** The extrusion frame of a ring: x along its first edge, y in its plane, z along the sweep side of its normal */
function extrusionFrame(ring: readonly Vec3[], vector: Vec3): { origin: Vec3; u: Vec3; v: Vec3; n: Vec3; points: Array<[number, number]> } | null
{
    const normal = newell(ring)
    if (len(normal) < TINY) return null
    const n = dot(normal, vector) < 0 ? scale(unit(normal), -1) : unit(normal)
    const origin = ring[0]
    const edge = ring.map((p, i) => inPlane(sub(ring[(i + 1) % ring.length], p), n)).find(e => len(e) > TINY)
    if (!edge) return null
    const u = unit(edge)
    const v = cross(n, u)
    const points = ring.map(p => { const d = sub(p, origin); return [dot(d, u), dot(d, v)] as [number, number] })
    return { origin, u, v, n, points }
}

function createSCADMapping(env: MappingEnv): RecipeMapping<string>
{
    const boolean = (head: string) => (node: BooleanNode, ctx: MapContext<string>) => block(head, [ctx.map(node.base), ...node.tools.map(tool => ctx.map(tool))])
    return {
        box: (node: LeafNode) =>
        {
            const step = node.step as Extract<LeafNode['step'], { op: 'box' }>
            return placed(node.matrix, `cube(${scadVector(step.size)}, center = true);`, ALL_AXES)
        },
        cylinder: (node: LeafNode) =>
        {
            const step = node.step as Extract<LeafNode['step'], { op: 'cylinder' }>
            return placed(node.matrix, `cylinder(h = ${scadNumber(step.height)}, r = ${scadNumber(step.radius)});`, ROUND_AXES)
        },
        cone: (node: LeafNode) =>
        {
            const step = node.step as Extract<LeafNode['step'], { op: 'cone' }>
            return placed(node.matrix, `cylinder(h = ${scadNumber(step.height)}, r1 = ${scadNumber(step.r1)}, r2 = ${scadNumber(step.r2)});`, ROUND_AXES)
        },
        sphere: (node: LeafNode) =>
        {
            const step = node.step as Extract<LeafNode['step'], { op: 'sphere' }>
            const fn = env.sphereFn !== env.fileFn ? `, $fn = ${env.sphereFn}` : ''
            return placed(node.matrix, `sphere(r = ${scadNumber(step.radius)}${fn});`, ALL_AXES)
        },
        extrude: (node: LeafNode, ctx: MapContext<string>) =>
        {
            const step = node.step as Extract<LeafNode['step'], { op: 'extrude' }>
            // where the profile and its sweep are now: a prism that was moved, turned, mirrored or scaled
            // is the prism of the profile that went along, so no mirror or scale is left to write
            const ring = step.ring.map(p => affineApply(node.matrix, p))
            const vector = sub(affineApply(node.matrix, step.vector), affineApply(node.matrix, [0, 0, 0]))
            const frame = extrusionFrame(ring, vector)
            if (!frame) return ctx.bake('extrusion profile without area')
            const { origin, u, v, n } = frame
            // the profile in its own plane, swept up its normal by `rise`
            const rise = dot(vector, n)
            const prism = `linear_extrude(height = ${scadNumber(rise)}) polygon([${frame.points.map(p => scadVector(p)).join(', ')}]);`
            // an oblique sweep is that prism leaning over: x and y get a share of z, nothing else moves
            const lean = [dot(vector, u) / rise, dot(vector, v) / rise]
            const body = Math.hypot(lean[0], lean[1]) > 1e-9
                ? `multmatrix([${scadVector([1, 0, lean[0], 0])}, ${scadVector([0, 1, lean[1], 0])}, [0, 0, 1, 0], [0, 0, 0, 1]]) ${prism}`
                : prism
            const local: Affine = [u[0], v[0], n[0], origin[0], u[1], v[1], n[1], origin[1], u[2], v[2], n[2], origin[2]]
            return placed(local, body)
        },
        cut: boolean('difference()'),
        fuse: boolean('union()'),
        common: boolean('intersection()'),
    }
}

//// 5. BAKING ////

/** What became of one shape: a module body, a reason it was left out, or nothing to say (a point) */
type Written =
    | { kind: 'csg' | 'baked' | '2d'; body: string; reason?: string; plane?: string | null }
    | { skipped: string }
    | null

/** A brep shape as the mesh kernel's solids: brep geometry is exact, OpenSCAD's is faceted */
function solidsOf(shape: AnyShape): meshup.Solid[]
{
    if (shape instanceof meshup.Solid) return [shape]
    const converted = brepShapeToMeshup(shape, DEFAULT_MESHING_QUALITY, { edges: false })
    return membersOf(converted).filter((member): member is meshup.Solid => member instanceof meshup.Solid)
}

const membersOf = (converted: meshup.Shape | meshup.ShapeCollection | null): unknown[] =>
    !converted ? [] : converted instanceof meshup.ShapeCollection ? converted.toArray() : [converted]

/** The largest coordinate of the faces, at least 1: tolerances are a share of it */
const spanOf = (faces: readonly PlanarFace[]) =>
    Math.max(1, ...faces.flatMap(f => f.outer.map(p => Math.max(Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2])))))

/** The integrals of x·nx, y·ny and z·nz over the faces. Over a closed shell each of the three is the
 *  volume it encloses, wherever the shell is. */
function axisVolumes(points: readonly Vec3[], faces: WeldedFaces['faces']): Vec3
{
    const total: [number, number, number] = [0, 0, 0]
    faces.forEach(face => [face.outer, ...face.holes].forEach(ring =>
    {
        const [a, ...rest] = ring.map(i => points[i])
        rest.slice(0, -1).forEach((b, i) =>
        {
            const c = rest[i + 1]
            const normal = cross(sub(b, a), sub(c, a))      // twice the triangle's area, along its normal
            total.forEach((_, k) => { total[k] += (a[k] + b[k] + c[k]) / 3 * normal[k] / 2 })
        })
    }))
    return total
}

/** A shell that encloses no volume is a surface, which OpenSCAD cannot represent as a solid.
 *
 *  A closed shell encloses one. An open one may still be a solid with a tiny gap, and that stays a
 *  (slightly open) polyhedron. It is told from a surface by what holds for every closed shell: the
 *  volume measured along x, along y and along z is the same, here and anywhere else. A plate, a
 *  tube without its ends or a dome gives three different answers, or others when it is moved. */
function isSurface(welded: WeldedFaces, span: number): boolean
{
    if (welded.closed) return false
    const shifted = welded.points.map((p): Vec3 => [p[0] + span, p[1] + 2 * span, p[2] + 3 * span])
    const here = axisVolumes(welded.points, welded.faces)
    const there = axisVolumes(shifted, welded.faces)
    const volume = (here[0] + here[1] + here[2]) / 3
    const spread = Math.max(...[...here, ...there].map(v => Math.abs(v - volume)))
    const encloses = Math.abs(volume) > 1e-9 * span ** 3 && spread <= 1e-6 * Math.abs(volume)
    return !encloses
}

/** A shape's real geometry: a closed polyhedron, or for a surface without volume its faces as a 2D
 *  part when it is flat. The shape is welded once, and that decides both. */
function bakedForm(shape: AnyShape, why: string): Written
{
    const solids = solidsOf(shape)
    const faces = solids.flatMap(solid => meshFaces(solid))
    const span = spanOf(faces)
    const welded = weldFaces(faces, 1e-9 * span)
    if (!welded) return { skipped: 'no faces' }

    if (isSurface(welded, span))
    {
        const flat = flatFaces(faces) ? planarText(faces) : null
        return flat
            ? { kind: '2d', body: flat.text, plane: flat.plane, reason: 'a surface without volume' }
            : { skipped: 'a curved surface: OpenSCAD has no surfaces' }
    }

    // polyhedron faces cannot have holes: then the kernel's own polygons, which never do
    const shell = faces.some(f => f.holes?.length)
        ? weldFaces(solids.flatMap(solid => meshFaces(solid, 1, false)), 1e-9 * span)
        : welded
    if (!shell) return { skipped: 'no faces' }
    // clockwise from outside: the reverse of the outward (counter-clockwise) rings
    const rings = shell.faces.map(f => [...f.outer].reverse())
    const body = `polyhedron(\n    points = [${shell.points.map(p => scadVector(p)).join(', ')}],\n    faces = [${rings.map(r => `[${r.join(', ')}]`).join(', ')}]\n);`
    return { kind: 'baked', body, reason: shell.closed ? why : `${why}; the shell is not closed (render with --enable=lazy-union if it drops out)` }
}

//// 6. 2D ////

type Ring = Vec3[]
interface FlatFace { outer: Ring; holes?: Ring[] }

const xyz = (p: { x: number; y: number; z: number }): Vec3 => [p.x, p.y, p.z]
const withoutClosing = (ring: Ring): Ring => ((ring.length > 1 && len(sub(ring[0], ring[ring.length - 1])) < 1e-9) ? ring.slice(0, -1) : ring)

/** Do all the faces lie in the plane of the first one that has an area? */
function flatFaces(faces: readonly FlatFace[]): boolean
{
    const first = faces.find(f => len(newell(f.outer)) >= TINY)
    if (!first) return false
    const n = unit(newell(first.outer))
    const origin = first.outer[0]
    const points = faces.flatMap(f => [f.outer, ...(f.holes ?? [])].flat())
    const reach = Math.max(1, ...points.map(p => len(sub(p, origin))))
    return points.every(p => Math.abs(dot(sub(p, origin), n)) <= 1e-6 * reach)
}

/** Polylines that follow each other, in any order and direction, as one closed ring. Null when they
 *  leave a gap or an end open. (A brep wire comes as one polyline per edge.) */
function closedRing(polylines: Ring[]): Ring | null
{
    const pieces = polylines.filter(p => p.length >= 2)
    if (!pieces.length) return null
    const reach = Math.max(1, ...pieces.flat().map(p => Math.max(Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]))))
    const meets = (a: Vec3, b: Vec3) => len(sub(a, b)) <= 1e-6 * reach
    const chained = pieces.slice(1).reduce<{ ring: Ring; rest: Ring[] } | null>((chain) =>
    {
        if (!chain) return null
        const end = chain.ring[chain.ring.length - 1]
        const next = chain.rest.find(p => meets(p[0], end) || meets(p[p.length - 1], end))
        if (!next) return null
        const onward = meets(next[0], end) ? next : [...next].reverse()
        return { ring: [...chain.ring, ...onward.slice(1)], rest: chain.rest.filter(p => p !== next) }
    }, { ring: pieces[0], rest: pieces.slice(1) })
    if (!chained || !meets(chained.ring[0], chained.ring[chained.ring.length - 1])) return null
    const ring = chained.ring.slice(0, -1)
    return ring.length >= 3 ? ring : null
}

/** A face or a closed curve, of either kernel, as a 2D part in its own plane */
function flatForm(shape: AnyShape): Written
{
    let face: FlatFace | null = null
    if (shape instanceof meshup.Polygon)
    {
        face = polygonFace(shape.inner())
    }
    else if (shape instanceof meshup.Curve)
    {
        if (!shape.isClosed()) return { skipped: 'open curve' }
        const ring = (curve: meshup.Curve): Ring => curve.tessellate().map(xyz)
        face = { outer: ring(shape), holes: shape.holes().map(ring) }
    }
    else
    {
        // a brep wire or edge: one polyline per edge
        const curves = membersOf(brepShapeToMeshup(shape, DEFAULT_MESHING_QUALITY)).filter((member): member is meshup.Curve => member instanceof meshup.Curve)
        const ring = closedRing(curves.map(curve => curve.tessellate().map(xyz)))
        if (!ring) return { skipped: 'open curve' }
        face = { outer: ring }
    }

    const outer = withoutClosing(face.outer)
    const holes = (face.holes ?? []).map(withoutClosing).filter(h => h.length >= 3)
    if (outer.length < 3 || len(newell(outer)) < TINY) return { skipped: shape instanceof meshup.Polygon ? 'degenerate face' : 'a closed curve without area' }
    if (!flatFaces([{ outer, holes }])) return { skipped: 'a closed curve that is not flat' }
    const flat = planarText([{ outer, holes }])
    return flat ? { kind: '2d', body: flat.text, plane: flat.plane } : { skipped: 'degenerate face' }
}

/** Planar faces (each an outer ring with holes) as 2D polygons in the plane of the first face: world
 *  x and y when that plane is horizontal, else its own 2D frame. Null when there is no plane. */
function planarText(faces: readonly FlatFace[]): { text: string; plane: string | null } | null
{
    const first = faces.find(f => len(newell(f.outer)) >= TINY)
    if (!first) return null
    const n = unit(newell(first.outer))
    const flat = Math.abs(Math.abs(n[2]) - 1) < 1e-9
    const origin: Vec3 = flat ? [0, 0, 0] : first.outer[0]
    const edge = first.outer.map((p, i) => inPlane(sub(first.outer[(i + 1) % first.outer.length], p), n)).find(e => len(e) > TINY)
    if (!edge) return null
    const u: Vec3 = flat ? [1, 0, 0] : unit(edge)
    const v: Vec3 = flat ? [0, 1, 0] : cross(n, u)
    const to2d = (p: Vec3): [number, number] => { const d = sub(p, origin); return [dot(d, u), dot(d, v)] }

    const polygons = faces.filter(f => f.outer.length >= 3).map(f =>
    {
        const rings = [f.outer, ...(f.holes ?? [])]
        const points = `[${rings.flat().map(p => scadVector(to2d(p))).join(', ')}]`
        if (rings.length === 1) return `polygon(${points});`
        // each ring is a path: its points by their place in the one list
        const starts = rings.map((_, i) => rings.slice(0, i).reduce((sum, ring) => sum + ring.length, 0))
        const paths = rings.map((ring, i) => `[${ring.map((_, k) => starts[i] + k).join(', ')}]`)
        return `polygon(points = ${points}, paths = [${paths.join(', ')}]);`
    })
    if (!polygons.length) return null
    const text = polygons.length === 1 ? polygons[0] : block('union()', polygons)
    const height = first.outer[0][2]
    const plane = flat
        ? (Math.abs(height) > 1e-9 ? `in the plane z = ${scadNumber(height)}` : null)
        : `drawn in its own plane: origin ${scadVector(origin)}, x ${scadVector(u)}, y ${scadVector(v)}`
    return { text, plane }
}

//// 7. SCENE WALK ////

/** The kinds of shape there are to write, across the two kernels */
function shapeKind(shape: AnyShape): 'solid' | 'surface' | 'outline' | 'point'
{
    if (shape instanceof meshup.Solid) return 'solid'              // a mesh "solid" may be a surface: bakedForm() tells
    if (shape instanceof meshup.Polygon || shape instanceof meshup.Curve) return 'outline'
    if (isBrepShape(shape)) return shape.type === 'Solid' ? 'solid' : (shape.type === 'Shell' || shape.type === 'Face') ? 'surface' : (shape.type === 'Wire' || shape.type === 'Edge') ? 'outline' : 'point'
    return 'point'
}

/** Build an OpenSCAD file from a scene. Returns null when nothing exportable was found. */
export function buildSCAD(root: SceneNode, opts: toSCADOptions = {}): SCADResult | null
{
    const options = { units: 'mm' as ModelUnits, parametric: true, ...opts }
    const takes = exportFilter(options)
    const quality = meshup.getQuality()
    const fileFn = Math.max(3, Math.round(options.fn ?? quality.cylinderSegmentsRadial ?? 32))
    const sphereFn = Math.max(3, Math.round(options.fn ?? quality.sphereSegmentsWidth ?? fileFn))
    const mapping = createSCADMapping({ fileFn, sphereFn })
    const report = new RecipeReport()
    const names = new SCADNames()
    const parts: SCADPart[] = []
    const modules: string[] = []
    const skipped: string[] = []

    /** A solid: its recipe as CSG, else (not recorded, or a step OpenSCAD has no word for) its real geometry */
    const solidForm = (shape: AnyShape, subject: string): Written =>
    {
        const recipe = options.parametric ? recipeOf(shape) : null
        if (!recipe)
        {
            const why = options.parametric ? 'shape was not recorded' : 'parametric export is off'
            const written = bakedForm(shape, why)
            report.add({ subject, status: 'baked', reason: (written && 'reason' in written ? written.reason : undefined) ?? why, notes: [], tags: [] })
            return written
        }
        const baked: { form?: Written } = {}
        const body = mapRecipe<string>(resolveRecipe(recipe), mapping, { subject, report, fallback: why => { baked.form = bakedForm(shape, why); return '' } })
        return 'form' in baked ? baked.form ?? null : { kind: 'csg', body }
    }

    const exportShape = (node: SceneNode, shape: AnyShape, layer: string): void =>
    {
        const kind = shapeKind(shape)
        if (kind === 'point') return
        const label = String(shape.name() || node.name || shape.type || 'part')
        // a name is taken before the shape is written: the report names its subject by it
        const module = kind === 'outline' ? '' : names.allocate(label)
        let written: Written
        try
        {
            written = kind === 'solid' ? solidForm(shape, module)
                : kind === 'surface' ? bakedForm(shape, 'a surface')
                : flatForm(shape)
        }
        catch (e)
        {
            if (!(e instanceof SCADValueError)) throw e
            written = { skipped: e.message }
        }
        if (!written) return
        if ('skipped' in written)
        {
            skipped.push(`${label} (${written.skipped})`)
            return
        }

        const name = module || names.allocate(label)
        const color = colorOf(node, shape)
        const note = written.kind === 'baked' ? `baked, ${written.reason}`
            : written.kind === '2d' ? ['2D', written.reason, written.plane].filter(Boolean).join(', ')
            : undefined
        // a comment above the module when it says more than the module name does
        const heading = (name !== label || layer || note) ? [scadComment(`${label}${layer ? `  (layer ${layer})` : ''}${note ? `: ${note}` : ''}`)] : []
        parts.push({ module: name, label, path: node.path(), kind: written.kind, ...(written.reason ? { reason: written.reason } : {}) })
        modules.push([...heading, block(`module ${name}()`, [color ? `${color} ${written.body}` : written.body])].join('\n'))
    }

    const visit = (node: SceneNode, layer: string, isRoot: boolean): void =>
    {
        const shape = node.shape() as AnyShape | null
        if (shape && takes(node, shape)) exportShape(node, shape, layer)
        const here = isRoot || shape ? layer : [layer, node.name].filter(Boolean).join('/')
        node.children().forEach(child => visit(child, here, false))
    }
    visit(root, '', true)

    if (!parts.length)
    {
        console.warn('buildSCAD(): no exportable geometry in the scene.')
        return null
    }

    const solids = parts.filter(p => p.kind !== '2d')
    const flat = parts.filter(p => p.kind === '2d')
    const params = (options.params ?? []).map(p => ({ name: p.name, value: p._value ?? p.value ?? p.default })).filter(p => p.value !== undefined)
    const header = [
        `Archiyou -> OpenSCAD${options.name ? `  |  script: ${options.name}${options.version ? ` ${options.version}` : ''}` : ''}  |  units: ${options.units}`,
        `OpenSCAD has no units: coordinates are in ${options.units}${options.units === 'mm' ? '' : ' (STL readers assume millimetres)'}.`,
        `Parts: ${solids.filter(p => p.kind === 'csg').length} CSG, ${solids.filter(p => p.kind === 'baked').length} baked, ${flat.length} 2D`,
        ...solids.filter(p => p.kind === 'baked').map(p => `  baked: ${p.module} (${p.reason})`),
        ...(skipped.length ? [`Skipped: ${skipped.join(', ')}`] : []),
        ...(params.length ? ['Parameters at export, for reference only (nothing in this file is linked to them):', ...params.map(p => `  ${p.name} = ${JSON.stringify(p.value)}`)] : []),
    ].map(scadComment)
    const selectors = [
        ...(solids.length ? ['// 3D parts', ...solids.map(p => `if (PART == "" || PART == "${p.module}") ${p.module}();`)] : []),
        ...(flat.length ? ['// 2D parts: select one with PART (OpenSCAD cannot render 2D and 3D together)', ...flat.map(p => `if (PART == "${p.module}") ${p.module}();`)] : []),
    ]
    const text = [
        ...header,
        '',
        `$fn = ${fileFn};`,
        'PART = "";',
        '',
        modules.join('\n\n'),
        '',
        ...selectors,
        '',
    ].join('\n')

    return { text, parts, report }
}
