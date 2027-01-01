/**
 * Recipe.ts
 *
 * A kernel-neutral record of HOW a shape was made, read by the procedural exporters (FreeCAD,
 * STEP, IFC, BTLx, OpenSCAD) so they can emit parametric constructs instead of facets.
 * Design and state: plans/OPENSCAD_IO.md (capture of boxbetween, extrude and cutoff; the rows per kernel).
 *
 * The pipeline is three stages, each readable on its own:
 *
 *      record  ->  classify (rules add tags)  ->  map (rows keyed by tag, then by op)
 *
 * Sections
 *   1. Types             RecipeStep, Recipe, RecipeNode
 *   2. Affine math       3x4 matrices: compose, apply, invert, per-step matrices, frames
 *   3. Capture tables    MESH_OPS, BREP_OPS: kernel method -> recipe step. THE place to add coverage.
 *   4. Recorder          kernel adapters, installRecipeRecorder(), setRecipeRecording(), recipeOf()
 *   5. Resolve + verify  resolveRecipe() -> RecipeNode tree; verifyRecipe()
 *   6. Match helpers     leafNodes(), asCuboid()
 *   7. Classification    classify()
 *   8. Mapping           mapRecipe(), RecipeReport
 *   9. Explain           explainRecipe(), explainNode()
 *
 * Three properties the rest of the file relies on:
 *
 *  - Recipes are IMMUTABLE. Every recorded op makes a new frozen Recipe. A copy simply points at
 *    the same Recipe, so meshup's shallow metadata copy (Mesh._copy) cannot leak state between
 *    instances, and a boolean tool's recipe is a snapshot by construction.
 *  - Change detection is exact, never measured. Every meshup op returns a new MeshJs, so the inner
 *    mesh object is a fingerprint. A brep Shape remembers the kernel shape its moves and rotations
 *    started from (Shape._placed), so that is the fingerprint there, and the moves are the placement.
 *    Geometry that changed without a recorded op kills the recipe.
 *  - Unknown means baked. An op without a row either goes through recorded rows (composites such
 *    as moveTo or alignByPoints) or it changes the fingerprint and kills the recipe, with the
 *    method name as the reason. The output is never wrong, only less parametric.
 */

import * as meshup from '@archiyou/meshup'

import { SCRIPT_OUTPUT_RECIPE_FORMATS, outputsNeedRecipes } from '../constants'

//// 1. TYPES ////

export type Vec3 = readonly [number, number, number]

/** Always a concrete number. Recipes describe the model as built, not the script logic that built it:
 *  exporters carry the model and leave any logic to the user of the target format. */
export type Value = number

/** A primitive the kernel made. Each has a fixed local frame, documented per op. */
export type LeafStep =
    | { op: 'box'; size: Vec3 }                                  // centred on the origin
    | { op: 'cylinder'; radius: Value; height: Value }           // axis +Z, base at z = 0
    | { op: 'sphere'; radius: Value }                            // centred on the origin
    | { op: 'cone'; r1: Value; r2: Value; height: Value }        // axis +Z, base (r1) at z = 0
    | { op: 'extrude'; ring: readonly Vec3[]; vector: Vec3 }     // planar outer ring as built, swept along vector (any direction)

export type TransformStep =
    | { op: 'translate'; v: Vec3 }
    | { op: 'rotate'; angle: Value; axis: Vec3; pivot: Vec3 }    // degrees, right-handed, unit axis
    | { op: 'scale'; f: Vec3; origin: Vec3 }
    | { op: 'mirror'; normal: Vec3; origin: Vec3 }               // unit normal

export type BooleanOp = 'cut' | 'fuse' | 'common'

/** `cut` = base minus the union of the tools, `fuse` = base plus the tools,
 *  `common` = base intersected with every tool. */
export type BooleanStep = { op: BooleanOp; tools: readonly Recipe[] }

/** From here on the shape is only known as geometry. Always the last step of a recipe. */
export type BakedStep = { op: 'baked'; reason: string }

export type RecipeStep = LeafStep | TransformStep | BooleanStep | BakedStep
export type RecipeOp = RecipeStep['op']

export interface Recipe
{
    readonly steps: readonly RecipeStep[]
}

/** The resolved form exporters map: transforms are pushed down into one matrix per leaf and
 *  consecutive booleans of the same kind are merged, so a tree node is always either a
 *  primitive in a frame, a boolean of nodes, or baked geometry. */
export type LeafNode = { kind: 'leaf'; step: LeafStep; matrix: Affine }
export type BooleanNode = { kind: 'boolean'; op: BooleanOp; base: RecipeNode; tools: RecipeNode[] }
export type BakedNode = { kind: 'baked'; reason: string }
export type RecipeNode = LeafNode | BooleanNode | BakedNode

/** The key a mapping row or classification rule is registered under for a node. */
export type NodeKey = LeafStep['op'] | BooleanOp | 'baked'

export function nodeKey(node: RecipeNode): NodeKey
{
    switch (node.kind)
    {
        case 'leaf': return node.step.op;
        case 'boolean': return node.op;
        case 'baked': return 'baked';
    }
}

const LEAF_OPS: ReadonlySet<string> = new Set(['box', 'cylinder', 'sphere', 'cone', 'extrude']);
const TRANSFORM_OPS: ReadonlySet<string> = new Set(['translate', 'rotate', 'scale', 'mirror']);
const BOOLEAN_OPS: ReadonlySet<string> = new Set(['cut', 'fuse', 'common']);

export function isLeafStep(step: RecipeStep): step is LeafStep { return LEAF_OPS.has(step.op); }
export function isTransformStep(step: RecipeStep): step is TransformStep { return TRANSFORM_OPS.has(step.op); }
export function isBooleanStep(step: RecipeStep): step is BooleanStep { return BOOLEAN_OPS.has(step.op); }

/** True when the recipe still describes the shape procedurally (no baked step). */
export function isRecipeLive(recipe: Recipe | null | undefined): recipe is Recipe
{
    return !!recipe && recipe.steps.length > 0 && recipe.steps[recipe.steps.length - 1].op !== 'baked';
}

export { outputsNeedRecipes };

function freezeRecipe(steps: RecipeStep[]): Recipe
{
    steps.forEach(step => Object.freeze(step));
    return Object.freeze({ steps: Object.freeze(steps) });
}

function appendStep(recipe: Recipe, step: RecipeStep): Recipe
{
    return freezeRecipe([...recipe.steps, step]);
}

function bakedRecipe(reason: string, prior?: Recipe | null): Recipe
{
    return appendStep(prior ?? freezeRecipe([]), { op: 'baked', reason });
}

//// 2. AFFINE MATH ////

/** Row-major 3x4 affine matrix: [a b c tx | d e f ty | g h i tz]. Columns 0..2 of the linear
 *  part are the images of the local x, y and z axes. */
export type Affine = readonly number[]

export const IDENTITY: Affine = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);

/** A after B: apply B first. */
export function affineCompose(A: Affine, B: Affine): Affine
{
    const r: number[] = new Array(12);
    for (let i = 0; i < 3; i++)
    {
        const a0 = A[i * 4], a1 = A[i * 4 + 1], a2 = A[i * 4 + 2];
        r[i * 4] = a0 * B[0] + a1 * B[4] + a2 * B[8];
        r[i * 4 + 1] = a0 * B[1] + a1 * B[5] + a2 * B[9];
        r[i * 4 + 2] = a0 * B[2] + a1 * B[6] + a2 * B[10];
        r[i * 4 + 3] = a0 * B[3] + a1 * B[7] + a2 * B[11] + A[i * 4 + 3];
    }
    return r;
}

export function affineApply(A: Affine, p: Vec3): Vec3
{
    return [
        A[0] * p[0] + A[1] * p[1] + A[2] * p[2] + A[3],
        A[4] * p[0] + A[5] * p[1] + A[6] * p[2] + A[7],
        A[8] * p[0] + A[9] * p[1] + A[10] * p[2] + A[11],
    ];
}

export function affineDeterminant(A: Affine): number
{
    return A[0] * (A[5] * A[10] - A[6] * A[9])
         - A[1] * (A[4] * A[10] - A[6] * A[8])
         + A[2] * (A[4] * A[9] - A[5] * A[8]);
}

/** Inverse, or null for a singular matrix (a zero scale). */
export function affineInverse(A: Affine): Affine | null
{
    const det = affineDeterminant(A);
    if (Math.abs(det) < 1e-300) return null;
    const [a, b, c, , d, e, f, , g, h, i] = A;
    const inv = [
        (e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
        (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
        (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det,
    ];
    const t: Vec3 = [A[3], A[7], A[11]];
    return [
        inv[0], inv[1], inv[2], -(inv[0] * t[0] + inv[1] * t[1] + inv[2] * t[2]),
        inv[3], inv[4], inv[5], -(inv[3] * t[0] + inv[4] * t[1] + inv[5] * t[2]),
        inv[6], inv[7], inv[8], -(inv[6] * t[0] + inv[7] * t[1] + inv[8] * t[2]),
    ];
}

export function translationMatrix(v: Vec3): Affine
{
    return [1, 0, 0, v[0], 0, 1, 0, v[1], 0, 0, 1, v[2]];
}

/** Rotation by `angleDeg` (right-handed) around a unit `axis` through `pivot` (Rodrigues). */
export function rotationMatrix(angleDeg: number, axis: Vec3, pivot: Vec3 = [0, 0, 0]): Affine
{
    const [x, y, z] = normalize(axis);
    const a = angleDeg * Math.PI / 180;
    const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
    const L = [
        c + x * x * t, x * y * t - z * s, x * z * t + y * s,
        y * x * t + z * s, c + y * y * t, y * z * t - x * s,
        z * x * t - y * s, z * y * t + x * s, c + z * z * t,
    ];
    return linearAbout(L, pivot);
}

export function scaleMatrix(f: Vec3, origin: Vec3 = [0, 0, 0]): Affine
{
    return linearAbout([f[0], 0, 0, 0, f[1], 0, 0, 0, f[2]], origin);
}

/** Reflection across the plane with unit `normal` through `origin`. */
export function mirrorMatrix(normal: Vec3, origin: Vec3 = [0, 0, 0]): Affine
{
    const [x, y, z] = normalize(normal);
    const L = [
        1 - 2 * x * x, -2 * x * y, -2 * x * z,
        -2 * y * x, 1 - 2 * y * y, -2 * y * z,
        -2 * z * x, -2 * z * y, 1 - 2 * z * z,
    ];
    return linearAbout(L, origin);
}

/** x' = L (x - p) + p, for a row-major 3x3 L. */
function linearAbout(L: number[], p: Vec3): Affine
{
    const Lp = [
        L[0] * p[0] + L[1] * p[1] + L[2] * p[2],
        L[3] * p[0] + L[4] * p[1] + L[5] * p[2],
        L[6] * p[0] + L[7] * p[1] + L[8] * p[2],
    ];
    return [
        L[0], L[1], L[2], p[0] - Lp[0],
        L[3], L[4], L[5], p[1] - Lp[1],
        L[6], L[7], L[8], p[2] - Lp[2],
    ];
}

export function stepMatrix(step: TransformStep): Affine
{
    switch (step.op)
    {
        case 'translate': return translationMatrix(step.v);
        case 'rotate': return rotationMatrix(step.angle, step.axis, step.pivot);
        case 'scale': return scaleMatrix(step.f, step.origin);
        case 'mirror': return mirrorMatrix(step.normal, step.origin);
    }
}

/** The matrix read as a local frame: where the local axes point, how long they are, and whether
 *  they are still perpendicular. A frame that is `orthogonal` is a rotation (possibly mirrored,
 *  `handedness` -1) times a per-axis scale, which is what every primitive can absorb into its
 *  own dimensions. */
export interface AffineFrame
{
    origin: Vec3
    axes: [Vec3, Vec3, Vec3]            // unit images of local x, y, z
    scales: Vec3                         // lengths of those images
    orthogonal: boolean
    handedness: 1 | -1
}

export function affineFrame(A: Affine, tolerance = 1e-9): AffineFrame
{
    const cols: [Vec3, Vec3, Vec3] = [[A[0], A[4], A[8]], [A[1], A[5], A[9]], [A[2], A[6], A[10]]];
    const scales = cols.map(length) as unknown as Vec3;
    const axes = cols.map(normalize) as [Vec3, Vec3, Vec3];
    const orthogonal = Math.abs(dot(axes[0], axes[1])) < tolerance
                    && Math.abs(dot(axes[0], axes[2])) < tolerance
                    && Math.abs(dot(axes[1], axes[2])) < tolerance;
    return {
        origin: [A[3], A[7], A[11]],
        axes,
        scales,
        orthogonal,
        handedness: affineDeterminant(A) < 0 ? -1 : 1,
    };
}

/** Unit quaternion [w, x, y, z] of a proper rotation given by three orthonormal axes. */
export function axesToQuaternion(axes: readonly [Vec3, Vec3, Vec3]): [number, number, number, number]
{
    // Row-major R with the axes as columns
    const m00 = axes[0][0], m01 = axes[1][0], m02 = axes[2][0];
    const m10 = axes[0][1], m11 = axes[1][1], m12 = axes[2][1];
    const m20 = axes[0][2], m21 = axes[1][2], m22 = axes[2][2];
    const trace = m00 + m11 + m22;
    let w: number, x: number, y: number, z: number;
    if (trace > 0)
    {
        const s = 0.5 / Math.sqrt(trace + 1);
        w = 0.25 / s; x = (m21 - m12) * s; y = (m02 - m20) * s; z = (m10 - m01) * s;
    }
    else if (m00 > m11 && m00 > m22)
    {
        const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
        w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s;
    }
    else if (m11 > m22)
    {
        const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
        w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s;
    }
    else
    {
        const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
        w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s;
    }
    const n = Math.hypot(w, x, y, z) || 1;
    return [w / n, x / n, y / n, z / n];
}

function dot(a: Vec3, b: Vec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function length(a: Vec3): number { return Math.hypot(a[0], a[1], a[2]); }
function normalize(a: Vec3): Vec3
{
    const l = length(a);
    return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}
function sub(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a: Vec3, b: Vec3): Vec3 { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale(a: Vec3, f: number): Vec3 { return [a[0] * f, a[1] * f, a[2] * f]; }

//// 3. CAPTURE TABLE ////

/** What a row does when its kernel method is called during a recording run.
 *
 *  - `leaf`     a constructor. Describes the primitive and where the kernel put it: either a
 *               `canonicalCenter` (measured against the result, so a change in the kernel's
 *               conventions shows up as an extra step rather than a wrong recipe) or explicit
 *               `then` steps from the kernel's documented conventions.
 *  - `step`     an op on `self`. Called BEFORE the kernel runs, so defaults that depend on the
 *               current geometry (a pivot at the centre) are read from the pre-state. Return
 *               PASS_THROUGH to record nothing here and let the rows it calls record.
 *  - `derive`   with `step`: the op leaves `self` alone and RETURNS the changed shape, which gets
 *               self's recipe plus the step (the brep kernel's _subtracted, _mirrored...).
 *  - `measuredTranslate`  an in-place pure translation whose amount is easiest to read off the
 *               bbox before and after (moveToCenter, place).
 *  - `copy`     the result is a clone of `self` and shares its recipe.
 *  - `after`    an in-place op whose effect is only known once the kernel has run (cutoff() keeps
 *               whichever piece is largest). `before` reads what `after` needs from the pre-state;
 *               `after` returns the step, PASS_THROUGH when the kernel left the shape alone, or
 *               `{ baked }`. Both run in a closed frame, so kernel calls they make record nothing.
 *
 *  A `leaf` also receives the receiver (`self`) as its last argument, for constructors that are
 *  instance methods (Polygon.extrude builds a new Mesh from the polygon it is called on).
 *
 *  `nested` lets rows called from inside this one record too. Leave it off unless the row records
 *  only part of what the method does (rotateQuaternion records the rotation; the re-centring
 *  moveTo inside it records itself). */
export interface OpRow<K = any>
{
    on: (k: K) => [owner: object, method: string]
    leaf?: (args: any[], result: any, k: K, self: any) => LeafCapture
    step?: (self: any, args: any[], k: K) => RecipeStep | typeof PASS_THROUGH
    before?: (self: any, args: any[], k: K) => any
    after?: (self: any, args: any[], k: K, before: any) => RecipeStep | typeof PASS_THROUGH | { baked: string }
    derive?: true
    measuredTranslate?: true
    copy?: true
    nested?: true
}

export type LeafCapture =
    | { step: LeafStep; canonicalCenter: Vec3 }
    | { step: LeafStep; then: RecipeStep[] }
    | { baked: string }

export const PASS_THROUGH = Symbol('recipe.passThrough');

const AXIS_VECTORS: Record<string, Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

const vec = (p: any): Vec3 => [p.x, p.y, p.z];
const axisOf = (axis: any, k: typeof meshup): Vec3 =>
    normalize(typeof axis === 'string' ? AXIS_VECTORS[axis] : vec(k.Point.from(axis)));

/** A PointLike from a kernel that is not loaded as meshup: [x,y,z], {x,y,z}, a string axis, or a default */
function pointLike(p: any, fallback: Vec3): Vec3
{
    if (Array.isArray(p)) return [Number(p[0] ?? 0), Number(p[1] ?? 0), Number(p[2] ?? 0)];
    if (p && typeof p === 'object' && 'x' in p) return [p.x ?? 0, p.y ?? 0, p.z ?? 0];
    if (typeof p === 'string' && AXIS_VECTORS[p]) return AXIS_VECTORS[p];
    return fallback;
}

/** Recipe of a boolean operand, or a baked stand-in when it was not recorded. */
function toolRecipe(tool: any): Recipe
{
    return recipeOf(tool) ?? bakedRecipe('tool was not recorded');
}

/** The members of a shape, collection or array */
function membersOf(value: any): any[]
{
    if (Array.isArray(value)) return value;
    if (value && typeof value.toArray === 'function' && !installed?.adapters.some(a => a.owns(value))) return value.toArray();
    return value ? [value] : [];
}

/** The meshup capture table. Every other public Mesh method is watched (section 4): it either
 *  composes these rows (move, moveTo, rotateX, align, alignByPoints, replicate...) or it changes
 *  the geometry unrecorded and kills the recipe with its own name as the reason. */
export const MESH_OPS: Readonly<Record<string, OpRow<typeof meshup>>> = {

    //// leaves: Box, Cube and Modeler.box() all end up in Cuboid or Cube ////

    'Mesh.Cuboid': {
        on: k => [k.Mesh, 'Cuboid'],
        leaf: ([w, d, h]) => ({ step: { op: 'box', size: [w, d ?? w, h ?? w] }, canonicalCenter: [0, 0, 0] }),
    },
    'Mesh.Cube': {
        on: k => [k.Mesh, 'Cube'],
        leaf: ([size]) => ({ step: { op: 'box', size: [size, size, size] }, canonicalCenter: [0, 0, 0] }),
    },
    'Mesh.Cylinder': {
        on: k => [k.Mesh, 'Cylinder'],
        leaf: ([radius, height]) => ({ step: { op: 'cylinder', radius, height }, canonicalCenter: [0, 0, height / 2] }),
    },
    'Mesh.Sphere': {
        on: k => [k.Mesh, 'Sphere'],
        leaf: ([radius]) => ({ step: { op: 'sphere', radius }, canonicalCenter: [0, 0, 0] }),
    },
    'Mesh.BoxBetween': {   // the spans between two corners, in any order; the measured centre is the move
        on: k => [k.Mesh, 'BoxBetween'],
        leaf: ([from, to], _result, k) =>
        {
            const a = vec(k.Point.from(from)), b = vec(k.Point.from(to));
            return { step: { op: 'box', size: [Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]), Math.abs(b[2] - a[2])] }, canonicalCenter: [0, 0, 0] };
        },
    },

    //// extrusions: line().extrude().extrude(), rect/polyline faces, collections and polygons() all end in Polygon.extrude ////

    'Polygon.extrude': {   // the prism of the outer ring along direction (default: the normal) × length
        on: k => [k.Polygon.prototype, 'extrude'],
        leaf: ([length, direction], _result, k, self) =>
        {
            if (self.hasHoles?.()) return { baked: 'extrude of a polygon with holes (the kernel drops the holes)' };
            return extrudeCapture(polygonRing(self.vertices().toArray()), direction ? vec(k.Vector.from(direction)) : vec(self.normal()), length);
        },
    },
    'Mesh.extrude': {   // a single-face surface sweeps into the same prism; a folded one does not
        on: k => [k.Mesh.prototype, 'extrude'],
        leaf: ([length, direction = [0, 0, 1]], _result, k, self) =>
        {
            const faces = self.polygons().toArray();
            if (faces.length !== 1) return { baked: `extrude of a surface with ${faces.length} faces` };
            return extrudeCapture(polygonRing(faces[0].vertices().toArray()), vec(k.Vector.from(direction)), length);
        },
    },

    //// in-place transforms ////

    'Mesh.translate': {
        on: k => [k.Mesh.prototype, 'translate'],
        step: (_self, [px, dy, dz], k) =>
        {
            const p = (typeof dy === 'number' && (typeof dz === 'number' || dz === undefined))
                ? k.Point.from(px, dy || 0, dz || 0)
                : k.Point.from(px);
            return { op: 'translate', v: vec(p) };
        },
    },
    'Mesh.rotate': {   // around an axis through the world origin
        on: k => [k.Mesh.prototype, 'rotate'],
        step: (_self, [angle, axis = 'z'], k) => ({ op: 'rotate', angle, axis: axisOf(axis, k), pivot: [0, 0, 0] }),
    },
    'Mesh.rotateAround': {   // pivot defaults to the centre of mass
        on: k => [k.Mesh.prototype, 'rotateAround'],
        step: (self, [angle, axis = 'z', pivot], k) => ({
            op: 'rotate', angle, axis: axisOf(axis, k), pivot: pivot ? vec(k.Point.from(pivot)) : vec(self.center()),
        }),
    },
    'Mesh.rotateQuaternion': {   // rotates about the origin, then the moveTo inside records the re-centring
        on: k => [k.Mesh.prototype, 'rotateQuaternion'],
        nested: true,
        step: (_self, [wOrObj, x, y, z]) =>
        {
            const q = typeof wOrObj === 'object'
                ? [wOrObj.w, wOrObj.x, wOrObj.y, wOrObj.z]
                : [wOrObj, x ?? 0, y ?? 0, z ?? 0];
            const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
            const [w, qx, qy, qz] = q.map(c => c / n);
            const s = Math.sqrt(Math.max(0, 1 - w * w));
            const angle = 2 * Math.acos(Math.max(-1, Math.min(1, w))) * 180 / Math.PI;
            const axis: Vec3 = s < 1e-12 ? [0, 0, 1] : [qx / s, qy / s, qz / s];
            return { op: 'rotate', angle, axis, pivot: [0, 0, 0] };
        },
    },
    'Mesh.scale': {   // origin defaults to the centre of mass
        on: k => [k.Mesh.prototype, 'scale'],
        step: (self, [factor, origin], k) =>
        {
            const f: Vec3 = typeof factor === 'number' ? [factor, factor, factor] : vec(k.Point.from(factor));
            return { op: 'scale', f, origin: origin ? vec(k.Point.from(origin)) : vec(self.center()) };
        },
    },
    'Mesh.mirror': {   // mirrors meshup's own plane resolution, Mesh.mirror()
        on: k => [k.Mesh.prototype, 'mirror'],
        step: (self, [dir, pos], k) =>
        {
            const isAxis = typeof dir === 'string';
            const raw: Vec3 = isAxis ? AXIS_VECTORS[dir] : vec(k.Point.from(dir));
            const normal = normalize(raw);
            let origin: Vec3;
            if (length(raw) - 1 > k.TOLERANCE && pos === undefined) origin = raw;   // vector encodes the position
            else if (pos) origin = (isAxis && typeof pos === 'number')
                ? [dir === 'x' ? pos : 0, dir === 'y' ? pos : 0, dir === 'z' ? pos : 0]
                : vec(k.Point.from(pos));
            else origin = vec(self.center());
            return { op: 'mirror', normal, origin };
        },
    },
    'Mesh.moveToCenter': { on: k => [k.Mesh.prototype, 'moveToCenter'], measuredTranslate: true },
    'Mesh.place': { on: k => [k.Mesh.prototype, 'place'], measuredTranslate: true },

    //// booleans: difference(), subtract(), add(), intersect() and intersection() all end up here ////

    'Mesh.union': {
        on: k => [k.Mesh.prototype, 'union'],
        step: (self, [other], k) => (other instanceof k.Mesh && other !== self)
            ? { op: 'fuse', tools: [toolRecipe(other)] }
            : PASS_THROUGH,
    },
    'Mesh._difference': {   // a collection recurses into one call per mesh, each recording itself
        on: k => [k.Mesh.prototype, '_difference'],
        step: (self, [other], k) => (other instanceof k.Mesh && other !== self)
            ? { op: 'cut', tools: [toolRecipe(other)] }
            : PASS_THROUGH,
    },
    'Mesh._intersection': {
        on: k => [k.Mesh.prototype, '_intersection'],
        step: (self, [other], k) => (other instanceof k.Mesh && other !== self)
            ? { op: 'common', tools: [toolRecipe(other)] }
            : PASS_THROUGH,
    },

    //// cuts that keep one piece: known only after the kernel has chosen ////

    'Mesh.cutoff': {   // an axis-aligned half-space; the kernel keeps the largest (or smallest) piece
        on: k => [k.Mesh.prototype, 'cutoff'],
        before: (self) => ({ volume: self.volume(), bbox: boundsOf(self), clone: self._detachedClone() }),
        after: (self, [axis, coord = 0], k, before) =>
        {
            const i = 'xyz'.indexOf(axis);
            const now = boundsOf(self);
            if (i < 0 || !before.bbox || !now) return PASS_THROUGH;
            const tol = 1e-6 * Math.max(1, length(sub(before.bbox.max, before.bbox.min)));
            if (Math.abs(self.volume() - before.volume) <= tol && sameBounds(now, before.bbox, tol)) return PASS_THROUGH;
            // the side the kernel kept, and the half-space box that removes the other side
            const keptPositive = now.min[i] >= coord - tol;
            const keptNegative = now.max[i] <= coord + tol;
            if (keptPositive === keptNegative) return { baked: `cutoff() at ${axis}=${coord} kept a piece on both sides` };
            const margin = 4 * length(sub(before.bbox.max, before.bbox.min)) + 1;
            const min = before.bbox.min.map(v => v - margin) as unknown as Vec3;
            const max = before.bbox.max.map(v => v + margin) as unknown as Vec3;
            const toolMin: [number, number, number] = [min[0], min[1], min[2]], toolMax: [number, number, number] = [max[0], max[1], max[2]];
            if (keptPositive) toolMax[i] = coord; else toolMin[i] = coord;
            // the kernel keeps one connected piece: a side that fell apart is not the half-space cut
            const expected = before.clone._difference(k.Mesh.BoxBetween(toolMin as any, toolMax as any)).volume();
            if (Math.abs(expected - self.volume()) > 1e-6 * Math.max(1, before.volume)) return { baked: `cutoff() at ${axis}=${coord} kept one piece of a side that fell apart` };
            return { op: 'cut', tools: [boxRecipe(toolMin, toolMax)] };
        },
    },
    'Mesh.cutoffBy': {   // a solid cutter: the kernel keeps the largest piece of this − cutter or this ∩ cutter
        on: k => [k.Mesh.prototype, 'cutoffBy'],
        before: (self) => ({ volume: self.volume(), snapshot: self._mesh, clone: self._detachedClone() }),
        after: (self, [other, keepSmallest = false], k, before) =>
        {
            if (self._mesh === before.snapshot) return PASS_THROUGH;
            if (!(other instanceof k.Mesh)) return { baked: 'cutoffBy() with a plane or polygon' };
            const kept = self.volume();
            const inside = before.clone._intersection(other).volume();
            const outside = before.volume - inside;
            const tol = 1e-6 * Math.max(1, before.volume);
            // on a tie the kernel keeps the outside for the largest, the inside for the smallest
            if (Math.abs(kept - outside) <= tol && !(keepSmallest && Math.abs(kept - inside) <= tol)) return { op: 'cut', tools: [toolRecipe(other)] };
            if (Math.abs(kept - inside) <= tol) return { op: 'common', tools: [toolRecipe(other)] };
            return { baked: 'cutoffBy() kept one piece of a side that fell apart' };
        },
    },

    //// copies: copy(), replicate(), row(), grid(), array() and intersection() clone through _copy ////

    'Mesh._copy': { on: k => [k.Mesh.prototype, '_copy'], copy: true },
};

/** A polygon's outer ring as a plain ring: positions only, without the closing duplicate. */
function polygonRing(vertices: any[]): Vec3[]
{
    const ring: Vec3[] = vertices.map(v => [v.x, v.y, v.z]);
    const [first, last] = [ring[0], ring[ring.length - 1]];
    if (ring.length > 1 && Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9 && Math.abs(first[2] - last[2]) < 1e-9) ring.pop();
    return ring;
}

/** An extrusion as the kernel builds it: the ring and the ring moved by normalize(direction) × length. */
function extrudeCapture(ring: Vec3[], direction: Vec3, amount: number): LeafCapture
{
    if (ring.length < 3) return { baked: 'extrude of a profile with fewer than three corners' };
    if (length(direction) < 1e-12) return { baked: 'extrude along a zero direction' };
    if (!Number.isFinite(amount) || Math.abs(amount) < 1e-12) return { baked: 'extrude by zero' };
    const vector = scale(normalize(direction), amount);
    const n = ringNormal(ring);
    if (Math.abs(dot(normalize(n), normalize(vector))) < 1e-9) return { baked: 'extrude parallel to its own profile' };
    return { step: { op: 'extrude', ring, vector }, then: [] };
}

/** Newell normal of a ring: its length is twice the area, its direction follows the winding */
function ringNormal(ring: readonly Vec3[]): Vec3
{
    const n: [number, number, number] = [0, 0, 0];
    ring.forEach((p, i) =>
    {
        const q = ring[(i + 1) % ring.length];
        n[0] += (p[1] - q[1]) * (p[2] + q[2]);
        n[1] += (p[2] - q[2]) * (p[0] + q[0]);
        n[2] += (p[0] - q[0]) * (p[1] + q[1]);
    });
    return n;
}

/** A box between two corners as a recipe, for tools the kernel builds out of sight */
function boxRecipe(min: Vec3, max: Vec3): Recipe
{
    return freezeRecipe([
        { op: 'box', size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] },
        { op: 'translate', v: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2] },
    ]);
}

function boundsOf(shape: any): Bounds | null
{
    const b = shape?.bbox?.();
    return b ? { min: vec(b.min()), max: vec(b.max()) } : null;
}

function sameBounds(a: Bounds, b: Bounds, tol: number): boolean
{
    return [0, 1, 2].every(i => Math.abs(a.min[i] - b.min[i]) <= tol && Math.abs(a.max[i] - b.max[i]) <= tol);
}

/** A brep cut: every shape among the arguments is a tool. subtract(a, b) takes its tools one by
 *  one, as a collection or as an array, and the kernel cuts them all. */
function brepCut(self: any, args: any[]): RecipeStep | typeof PASS_THROUGH
{
    const tools = args.flatMap(membersOf).filter(tool => tool !== self && adapterFor(tool)?.name === 'brep');
    return tools.length ? { op: 'cut', tools: tools.map(toolRecipe) } : PASS_THROUGH;
}

/** A mirror in the plane across a main axis, at a coordinate or (left out) at the shape's centre: brep mirrorX/Y/Z() */
function mirrorAt(self: any, axis: 0 | 1 | 2, at: unknown): RecipeStep
{
    const normal: [number, number, number] = [0, 0, 0];
    normal[axis] = 1;
    return { op: 'mirror', normal, origin: (typeof at === 'number') ? scale(normal, at) : vec(self.center()) };
}

/** Segments that follow each other, in any order and direction, as one closed ring of corners.
 *  Null when they leave a gap. */
function chainRing(segments: Array<[Vec3, Vec3]>): Vec3[] | null
{
    if (segments.length < 3) return null;
    const reach = Math.max(1, ...segments.flat().map(p => Math.max(Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]))));
    const meets = (a: Vec3, b: Vec3) => length(sub(a, b)) <= 1e-6 * reach;
    const chained = segments.slice(1).reduce<{ ring: Vec3[]; rest: Array<[Vec3, Vec3]> } | null>((chain) =>
    {
        if (!chain) return null;
        const end = chain.ring[chain.ring.length - 1];
        const next = chain.rest.find(s => meets(s[0], end) || meets(s[1], end));
        if (!next) return null;
        return { ring: [...chain.ring, meets(next[0], end) ? next[1] : next[0]], rest: chain.rest.filter(s => s !== next) };
    }, { ring: [segments[0][0], segments[0][1]], rest: segments.slice(1) });
    if (!chained || !meets(chained.ring[0], chained.ring[chained.ring.length - 1])) return null;
    return chained.ring.slice(0, -1);
}

/** The outline of a brep face as a plain ring, when it is one: flat, straight edges, no holes.
 *  Else the reason its extrusion is not a prism of a ring. */
function brepFaceRing(face: any): Vec3[] | { baked: string }
{
    if (!face.isPlanar()) return { baked: 'extrude of a face that is not flat' };
    if (face.innerWires().toArray().length > 0) return { baked: 'extrude of a face with holes' };
    const edges: any[] = face.outerWire().edges().toArray();
    const ends = (edge: any): [Vec3, Vec3] => [vec(edge.start()), vec(edge.end())];
    // straight by the kernel's word, or by where it runs: the edges of a face swept from a line
    // are splines, and straight
    const straight = (edge: any) =>
    {
        if (edge.edgeType?.() === 'Line') return true;
        const [from, to] = ends(edge);
        const along = normalize(sub(to, from));
        const reach = Math.max(1, length(sub(to, from)));
        // the kernel's own points on the curve (Edge.pointAt() rounds), by how far they are off the line
        return [0.25, 0.5, 0.75].every(at =>
        {
            const [x, y, z] = Array.from(edge._kShape.pointAt(at)) as number[];
            const off = sub([x, y, z], from);
            return length(sub(off, scale(along, dot(off, along)))) <= 1e-6 * reach;
        });
    };
    if (!edges.every(straight)) return { baked: 'extrude of a face with curved edges' };
    return chainRing(edges.map(ends)) ?? { baked: 'extrude of a face whose outline does not close' };
}

const fullTurn = (angle: unknown) => angle === undefined || angle === null || Math.abs(Number(angle) - 360) < 1e-9;

/** The brep kernel capture table. Moves and rotations need no rows: the Shape keeps them as a
 *  placement of the geometry they started from, which the brep adapter reads (section 4).Everything
 *  here replaces the geometry itself. Defaults mirror brep/constants.ts. */
export const BREP_OPS: Readonly<Record<string, OpRow<any>>> = {

    //// leaves: the kernel builds them in their own frames, the adapter adds the moves ////

    'Solid.makeBox': {   // made from its corner at the origin; makeBox then moves it in place
        on: b => [b.Solid.prototype, 'makeBox'],
        leaf: ([width, depth, height]) =>
        {
            const w = width ?? 50, d = depth || w, h = height || w;
            return { step: { op: 'box', size: [w, d, h] }, then: [{ op: 'translate', v: [w / 2, d / 2, h / 2] }] };
        },
    },
    'Solid.makeBoxBetween': {   // a box between two corners, already in place
        on: b => [b.Solid.prototype, 'makeBoxBetween'],
        leaf: ([from, to]) =>
        {
            const a = pointLike(from, [0, 0, 0]), c = pointLike(to, [0, 0, 0]);
            return {
                step: { op: 'box', size: [Math.abs(c[0] - a[0]), Math.abs(c[1] - a[1]), Math.abs(c[2] - a[2])] },
                then: [{ op: 'translate', v: [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2] }],
            };
        },
    },
    'Solid.makeCylinder': {   // base centre on the origin, axis +Z, then moved to its position
        on: b => [b.Solid.prototype, 'makeCylinder'],
        leaf: ([radius, height, , angle]) => fullTurn(angle)
            ? { step: { op: 'cylinder', radius: radius ?? 50, height: height ?? 50 }, then: [] }
            : { baked: `a ${angle}° cylinder segment` },
    },
    'Solid.makeCone': {
        on: b => [b.Solid.prototype, 'makeCone'],
        leaf: ([r1, r2, height, , angle]) => fullTurn(angle)
            ? { step: { op: 'cone', r1: r1 ?? 50, r2: r2 ?? 0, height: height ?? 50 }, then: [] }
            : { baked: `a ${angle}° cone segment` },
    },
    'Solid.makeSphere': {   // built around its position directly, no move
        on: b => [b.Solid.prototype, 'makeSphere'],
        leaf: ([radius, position, angle]) => fullTurn(angle)
            ? { step: { op: 'sphere', radius: radius ?? 50 }, then: [{ op: 'translate', v: pointLike(position, [0, 0, 0]) }] }
            : { baked: `a ${angle}° sphere segment` },
    },

    //// booleans: subtract() replaces its own geometry; the others return a new shape ////

    'Shape.subtract': { on: b => [b.Shape.prototype, 'subtract'], step: brepCut },
    'Shape._subtracted': { on: b => [b.Shape.prototype, '_subtracted'], derive: true, step: brepCut },
    // the cut of a collection's member: ShapeCollection.subtract() in brep mode (shapeAnnotations.ts)
    'Shape._subtractInPlace': { on: b => [b.Shape.prototype, '_subtractInPlace'], step: brepCut },
    'Shape.union': {   // in place, like subtract(): the receiver becomes the union (kernel-divergences item 2)
        on: b => [b.Shape.prototype, 'union'],
        step: (self, [other]) => (adapterFor(other)?.name === 'brep' && other !== self)
            ? { op: 'fuse', tools: [toolRecipe(other)] }
            : PASS_THROUGH,
    },
    'Shape._unioned': {   // a collection unions pairwise through a copy: left to the watchers
        on: b => [b.Shape.prototype, '_unioned'],
        derive: true,
        step: (self, [other]) => (adapterFor(other)?.name === 'brep' && other !== self)
            ? { op: 'fuse', tools: [toolRecipe(other)] }
            : PASS_THROUGH,
    },
    'Shape.intersect': {   // in place, like union(): the receiver becomes the common part
        on: b => [b.Shape.prototype, 'intersect'],
        step: (self, [other]) => (adapterFor(other)?.name === 'brep' && other !== self)
            ? { op: 'common', tools: [toolRecipe(other)] }
            : PASS_THROUGH,
    },
    'Shape._intersections': {
        on: b => [b.Shape.prototype, '_intersections'],
        derive: true,
        step: (self, [other]) => (adapterFor(other)?.name === 'brep' && other !== self)
            ? { op: 'common', tools: [toolRecipe(other)] }
            : PASS_THROUGH,
    },

    //// transforms that rebuild the geometry ////

    'Shape.scale': {   // pivot defaults to the centre
        on: b => [b.Shape.prototype, 'scale'],
        step: (self, [factor, pivot]) =>
        {
            const f = typeof factor === 'number' ? factor : 2;
            return { op: 'scale', f: [f, f, f], origin: pivot ? pointLike(pivot, [0, 0, 0]) : vec(self.center()) };
        },
    },
    'Shape._mirrored': {
        on: b => [b.Shape.prototype, '_mirrored'],
        derive: true,
        step: (_self, [origin, normal]) => ({ op: 'mirror', normal: normalize(pointLike(normal, [1, 0, 0])), origin: pointLike(origin, [0, 0, 0]) }),
    },
    // mirror() and mirrorX/Y/Z() are in place: they take over the geometry _mirrored() made
    'Shape.mirror': {
        on: b => [b.Shape.prototype, 'mirror'],
        step: (self, [dir, pos]) =>
        {
            const plane = inFrame(false, () => self._mirrorPlane(dir, pos));
            return { op: 'mirror', normal: normalize(vec(plane.normal)), origin: vec(plane.origin) };
        },
    },
    'Shape.mirrorX': { on: b => [b.Shape.prototype, 'mirrorX'], step: (self, [at]) => mirrorAt(self, 0, at) },
    'Shape.mirrorY': { on: b => [b.Shape.prototype, 'mirrorY'], step: (self, [at]) => mirrorAt(self, 1, at) },
    'Shape.mirrorZ': { on: b => [b.Shape.prototype, 'mirrorZ'], step: (self, [at]) => mirrorAt(self, 2, at) },

    //// extrusions: a face, or a closed outline the kernel makes a face of first, sweeps into a prism ////

    'Face._extruded': {   // extrude() and extruded() of a Face, a closed Wire and a closed Edge all end here
        on: b => [b.Face.prototype, '_extruded'],
        leaf: ([amount, direction], _result, _b, self) => inFrame(false, () =>
        {
            const ring = brepFaceRing(self);
            if (!Array.isArray(ring)) return ring;
            return extrudeCapture(ring, direction ? pointLike(direction, [0, 0, 1]) : vec(self.normal()), amount ?? 100);
        }),
    },

    //// copies: _copy() and copied variants go through copy() ////

    'Shape.copy': { on: b => [b.Shape.prototype, 'copy'], copy: true },
};

/** Methods not worth watching: pure queries on hot paths, and the kernels' own plumbing. */
const WATCH_SKIP: ReadonlySet<string> = new Set([
    'constructor', 'inner', 'update', 'from', 'bbox', 'center', 'volume', 'area', 'size',
    'positions', 'vertices', 'polygons', '_positionsIter', '_normalsIter', 'normals',
    'name', 'id', 'sid', 'setId', '_inheritSid', 'node', 'nodeString', 'subtype', 'toString',
    'is2D', 'is3D', 'isShapeClass', 'isSolid', 'isCurve', 'validate',
    'color', 'alpha', 'opacity', 'strokeWidth', 'wireframe', 'hide', 'show', 'resetStyle',
    'addMetaData', 'setMetaData', 'annotations', 'addAnnotations', 'tmp', 'dispose',
    'addToScene', 'removeFromScene',
    // brep plumbing
    '_fromKShape', '_fromKSolid', '_fromKFace', '_fromKEdge', '_fromKWire', '_fromKShell', '_fromKVertex',
    '_makeSpecificOcShape', '_getShapeTypeFromKShape', '_copyAttributes', '_updateFromKShape', '_updateAnnotations',
    'type', 'isEmpty', 'same', 'distance', 'toMeshShape', 'pointAtAlignment',
]);

//// 4. RECORDER ////

/** How the recorder sees one kernel's shapes.
 *
 *  meshup: every op returns a new MeshJs, so the inner mesh object is an exact fingerprint and
 *  every geometry change is visible by identity.
 *  brep: a Shape keeps its moves and rotations as a placement of the kernel shape they started
 *  from (Shape._placed); booleans and rebuilds start a new one. "Same geometry" is that starting
 *  shape, and a placement change since the last snapshot is recorded when the recipe is read. */
export interface KernelAdapter
{
    name: 'mesh' | 'brep'
    owns(o: unknown): boolean
    /** `fresh`: take the placement baseline as identity, for a primitive the kernel has already moved */
    snapshot(shape: any, fresh?: boolean): unknown
    sameGeometry(shape: any, snapshot: unknown): boolean
    placementSince?(shape: any, snapshot: unknown): Affine | null
    bounds(shape: any): Bounds | null
    /** Tolerance of a verification against this kernel's geometry */
    tolerance(node: RecipeNode, span: number): { outer: number; inner: number }
}

function meshAdapter(k: typeof meshup): KernelAdapter
{
    return {
        name: 'mesh',
        owns: o => o instanceof k.Mesh,
        snapshot: shape => shape._mesh,
        sameGeometry: (shape, snapshot) => shape._mesh === snapshot,
        bounds: shape =>
        {
            const b = shape?.bbox?.();
            return b ? { min: vec(b.min()), max: vec(b.max()) } : null;
        },
        tolerance: (node, span) =>
        {
            const eps = 1e-6 * Math.max(1, span);
            return { outer: eps, inner: chordTolerance(node) + eps };
        },
    };
}

function brepAdapter(b: any): KernelAdapter
{
    // A brep Shape keeps its moves and rotations as a placement of the kernel shape they
    // started from (Shape._placed): that shape is what "the same geometry" means here.
    const placed = (shape: any) => (shape._placed && shape._placed.now === shape._kShape) ? shape._placed : null;
    const base = (shape: any) => placed(shape)?.base ?? shape._kShape;
    const location = (shape: any): Affine => placed(shape)?.trsf ?? IDENTITY;
    return {
        name: 'brep',
        owns: o => !!o && typeof o === 'object' && !!(o as any)._kShape && typeof (o as any).toMeshShape === 'function',
        snapshot: (shape, fresh) => ({ ref: base(shape), location: fresh ? IDENTITY : location(shape) }),
        sameGeometry: (shape, snapshot: any) => !!shape._kShape && base(shape) === snapshot.ref,
        placementSince: (shape, snapshot: any) =>
        {
            const now = location(shape);
            const delta = affineCompose(now, affineInverse(snapshot.location) ?? IDENTITY);
            return delta.every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-12) ? null : delta;
        },
        bounds: shape =>
        {
            const b = shape._kShape?.bbox();
            if (!b || b.length < 6) return null;
            return { min: [b[0], b[1], b[2]], max: [b[3], b[4], b[5]] };
        },
        // Exact surfaces; the bound of 0.1 on a boolean's result is kept from the first brep kernel
        tolerance: (node, span) => ({ outer: node.kind === 'leaf' ? 1e-6 * Math.max(1, span) : 0.1 + 1e-6 * span, inner: 1e-6 * Math.max(1, span) }),
    };
}

interface RecipeState
{
    recipe: Recipe
    snapshot: unknown
    adapter: KernelAdapter
}

/** Per-shape state lives on the shape itself, under a non-enumerable symbol: it never shows up
 *  in metadata, serialisation or spreads, and a clone is a new object without it. */
const STATE = Symbol.for('archiyou.recipe.state');

function stateOf(shape: any): RecipeState | undefined
{
    return (shape && typeof shape === 'object') ? shape[STATE] : undefined;
}

function setRecipe(shape: any, recipe: Recipe, adapter: KernelAdapter, fresh = false): void
{
    Object.defineProperty(shape, STATE, {
        value: { recipe, snapshot: adapter.snapshot(shape, fresh), adapter } as RecipeState,
        configurable: true, writable: true, enumerable: false,
    });
}

let recording = false;
let installed: { kernels: Set<string>; restore: Array<() => void>; adapters: KernelAdapter[] } | null = null;
/** Row frames currently executing. A row records only when no frame is open, or the innermost
 *  open frame is `nested`. */
const frames: Array<{ nested: boolean; shape: unknown }> = [];
let watchDepth = 0;

function canRecord(): boolean
{
    return frames.length === 0 || frames[frames.length - 1].nested;
}

/** Inside a nested row the parent has already changed the geometry but not yet recorded its
 *  step, so its rows must not read that as an unrecorded change. */
function parentIsRecording(shape: unknown): boolean
{
    return frames.some(f => f.nested && f.shape === shape);
}

function inFrame<T>(nested: boolean, fn: () => T, shape: unknown = null): T
{
    frames.push({ nested, shape });
    try { return fn(); }
    finally { frames.pop(); }
}

function adapterFor(o: unknown): KernelAdapter | undefined
{
    return installed?.adapters.find(a => a.owns(o));
}

/** Bring a state up to date with its shape: a geometry change nobody recorded kills the recipe;
 *  a placement change (brep moves) is appended as a rotation plus a translation. */
function sync(shape: any, state: RecipeState): void
{
    if (!isRecipeLive(state.recipe) || parentIsRecording(shape)) return;
    if (!state.adapter.sameGeometry(shape, state.snapshot))
    {
        state.recipe = bakedRecipe('changed by an unrecorded operation', state.recipe);
        return;
    }
    const delta = state.adapter.placementSince?.(shape, state.snapshot);
    if (!delta) return;
    state.recipe = freezeRecipe([...state.recipe.steps, ...placementSteps(delta)]);
    state.snapshot = state.adapter.snapshot(shape);
}

/** A rigid placement as recipe steps: rotate about the origin, then translate. */
function placementSteps(M: Affine): RecipeStep[]
{
    const frame = affineFrame(M);
    if (!frame.orthogonal || frame.handedness < 0 || frame.scales.some(s => Math.abs(s - 1) > 1e-9))
    {
        return [{ op: 'baked', reason: 'placement is not a rotation plus translation' }];
    }
    const steps: RecipeStep[] = [];
    const [w, x, y, z] = axesToQuaternion(frame.axes);
    const s = Math.sqrt(Math.max(0, 1 - w * w));
    const angle = 2 * Math.acos(Math.max(-1, Math.min(1, w))) * 180 / Math.PI;
    if (s > 1e-12 && angle > 1e-12) steps.push({ op: 'rotate', angle, axis: [x / s, y / s, z / s], pivot: [0, 0, 0] });
    if (length(frame.origin) > 0) steps.push({ op: 'translate', v: frame.origin });
    return steps;
}

/** Recipe of a shape, or null when it was never recorded. A recipe whose shape has changed since
 *  its last recorded op comes back baked, so callers never see a stale description. */
export function recipeOf(shape: any): Recipe | null
{
    const state = stateOf(shape);
    if (!state) return null;
    sync(shape, state);
    return state.recipe;
}

export function isRecipeRecording(): boolean
{
    return recording && !!installed;
}

/** Turn recording on or off. Off costs one boolean check per watched call. */
export function setRecipeRecording(on: boolean): void
{
    recording = on;
}

export interface RecipeKernels
{
    mesh?: typeof meshup
    /** src/modeler/brep/index, when the brep kernel is loaded */
    brep?: any
}

/** Patch the kernels so recording can be switched on. Idempotent per kernel, so a brep kernel
 *  loaded later can be added by calling again. Returns the rows whose method no longer exists,
 *  which means a kernel renamed something the table relies on; the tests fail on it. */
export function installRecipeRecorder(kernels: RecipeKernels = { mesh: meshup }): { missingRows: string[] }
{
    installed ??= { kernels: new Set(), restore: [], adapters: [] };
    const state = installed;
    const missingRows: string[] = [];

    const patch = (owner: any, method: string, make: (orig: Function) => Function) =>
    {
        const hadOwn = Object.prototype.hasOwnProperty.call(owner, method);
        const previous = Object.getOwnPropertyDescriptor(owner, method);
        const orig = owner[method];
        Object.defineProperty(owner, method, {
            value: make(orig), configurable: true, writable: true, enumerable: previous?.enumerable ?? false,
        });
        state.restore.push(() =>
        {
            if (hadOwn && previous) Object.defineProperty(owner, method, previous);
            else delete owner[method];
        });
    };

    const patchRows = (table: Record<string, OpRow>, k: any, adapter: KernelAdapter) =>
    {
        const targets = new Map<object, Set<string>>();
        for (const [label, row] of Object.entries(table))
        {
            const [owner, method] = row.on(k);
            if (typeof (owner as any)[method] !== 'function') { missingRows.push(label); continue; }
            if (!targets.has(owner)) targets.set(owner, new Set());
            targets.get(owner)!.add(method);
            patch(owner, method, orig => wrapRow(label, row, orig, adapter, k));
        }
        return targets;
    };

    if (kernels.mesh && !state.kernels.has('mesh'))
    {
        const k = kernels.mesh;
        const adapter = meshAdapter(k);
        const targets = patchRows(MESH_OPS, k, adapter);
        // Watch every other method: installed as own methods on Mesh, so Curve and Polygon,
        // which share Shape, are untouched
        const watched = new Set<string>();
        for (let proto = k.Mesh.prototype; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto))
        {
            for (const method of Object.getOwnPropertyNames(proto))
            {
                if (watched.has(method) || WATCH_SKIP.has(method) || targets.get(k.Mesh.prototype)?.has(method)) continue;
                if (typeof Object.getOwnPropertyDescriptor(proto, method)?.value !== 'function') continue;
                watched.add(method);
                patch(k.Mesh.prototype, method, orig => wrapWatch(method, orig));
            }
        }
        for (const method of Object.getOwnPropertyNames(k.Mesh))
        {
            if (WATCH_SKIP.has(method) || targets.get(k.Mesh)?.has(method)) continue;
            if (typeof Object.getOwnPropertyDescriptor(k.Mesh, method)?.value !== 'function') continue;
            patch(k.Mesh, method, orig => wrapWatch(`Mesh.${method}`, orig));
        }
        state.adapters.push(adapter);
        state.kernels.add('mesh');
    }

    if (kernels.brep && !state.kernels.has('brep'))
    {
        const b = kernels.brep;
        const adapter = brepAdapter(b);
        const targets = patchRows(BREP_OPS, b, adapter);
        // Watch where each method is defined: every brep class shares Shape's methods
        for (const proto of [b.Solid.prototype, b.Shape.prototype])
        {
            for (const method of Object.getOwnPropertyNames(proto))
            {
                if (WATCH_SKIP.has(method) || targets.get(proto)?.has(method)) continue;
                if (typeof Object.getOwnPropertyDescriptor(proto, method)?.value !== 'function') continue;
                patch(proto, method, orig => wrapWatch(method, orig));
            }
        }
        state.adapters.push(adapter);
        state.kernels.add('brep');
    }

    return { missingRows };
}

/** Remove every patch. Recipes already recorded stay on their shapes. */
export function uninstallRecipeRecorder(): void
{
    if (!installed) return;
    installed.restore.reverse().forEach(undo => undo());
    installed = null;
    recording = false;
}

function wrapRow(label: string, row: OpRow, orig: Function, adapter: KernelAdapter, k: any): Function
{
    return function recorded(this: any, ...args: any[])
    {
        if (!recording || !canRecord()) return orig.apply(this, args);

        if (row.leaf)
        {
            const result = inFrame(false, () => orig.apply(this, args));
            if (!adapter.owns(result)) return result;
            const capture = row.leaf(args, result, k, this);
            if ('baked' in capture)
            {
                setRecipe(result, bakedRecipe(capture.baked), adapter);
                return result;
            }
            const steps: RecipeStep[] = [capture.step];
            if ('canonicalCenter' in capture)
            {
                const center = bboxCenter(result);
                if (center)
                {
                    const offset = sub(center, capture.canonicalCenter);
                    if (length(offset) > 1e-9 * Math.max(1, length(center))) steps.push({ op: 'translate', v: offset });
                }
                setRecipe(result, freezeRecipe(steps), adapter);
            }
            else
            {
                // Explicit placement in the primitive's own geometry; whatever the kernel moved
                // afterwards is picked up as a placement
                setRecipe(result, freezeRecipe([...steps, ...capture.then]), adapter, true);
            }
            return result;
        }

        if (row.copy)
        {
            const recipe = recipeOf(this);
            const result = inFrame(false, () => orig.apply(this, args));
            if (recipe && adapter.owns(result)) setRecipe(result, recipe, adapter);
            return result;
        }

        const state = stateOf(this);
        if (!state) return orig.apply(this, args);   // an untracked shape has nothing to extend
        sync(this, state);

        if (!isRecipeLive(state.recipe))   // a dead recipe stops growing
        {
            const result = orig.apply(this, args);
            if (row.derive) membersOf(result).filter(r => adapter.owns(r) && r !== this).forEach(r => setRecipe(r, state.recipe, adapter));
            else state.snapshot = adapter.snapshot(this);
            return result;
        }

        let step: RecipeStep | typeof PASS_THROUGH | null = null;
        let readError: unknown = null;
        let before: Vec3 | undefined;
        let pre: any;
        try
        {
            if (row.measuredTranslate) before = bboxCenter(this);
            else if (row.after) pre = inFrame(false, () => row.before?.(this, args, k));
            else if (row.step) step = row.step(this, args, k);
        }
        catch (e) { readError = e; }

        if (step === PASS_THROUGH) return orig.apply(this, args);

        const beforeSnapshot = adapter.snapshot(this);
        const result = inFrame(!!row.nested, () => orig.apply(this, args), this);

        if (row.derive)
        {
            const results = membersOf(result).filter(r => adapter.owns(r) && r !== this);
            results.forEach(r => setRecipe(r,
                readError ? bakedRecipe(`could not read the arguments of ${label}(): ${String(readError)}`, state.recipe)
                : results.length > 1 ? bakedRecipe(`${label}() returned ${results.length} separate shapes`, state.recipe)
                : appendStep(state.recipe, step as RecipeStep), adapter));
            return result;
        }

        // Nested rows may have appended steps meanwhile: build on the state as it is now,
        // but put this row's own step before theirs (it happened first).
        const now = stateOf(this) ?? state;
        if (!isRecipeLive(now.recipe)) return result;

        if (readError)
        {
            setRecipe(this, bakedRecipe(`could not read the arguments of ${label}(): ${String(readError)}`, state.recipe), adapter);
            return result;
        }
        if (row.after)
        {
            let outcome: RecipeStep | typeof PASS_THROUGH | { baked: string };
            try { outcome = inFrame(false, () => row.after!(this, args, k, pre)); }
            catch (e) { outcome = { baked: `could not read the result of ${label}(): ${String(e)}` }; }
            if (outcome === PASS_THROUGH)
            {
                if (!adapter.sameGeometry(this, beforeSnapshot)) setRecipe(this, bakedRecipe(`${label}() changed the shape in a way its row did not recognise`, state.recipe), adapter);
                return result;
            }
            if ('baked' in outcome)
            {
                setRecipe(this, bakedRecipe(outcome.baked, state.recipe), adapter);
                return result;
            }
            step = outcome;
        }
        if (row.measuredTranslate)
        {
            const after = bboxCenter(this);
            if (!before || !after)
            {
                setRecipe(this, bakedRecipe(`${label}() on a shape without a bounding box`, state.recipe), adapter);
                return result;
            }
            step = { op: 'translate', v: sub(after, before) };
        }
        // A boolean that failed and left the shape alone (brep returns the original) records nothing
        if (isBooleanStep(step as RecipeStep) && adapter.name === 'brep' && adapter.sameGeometry(this, beforeSnapshot))
        {
            return result;
        }

        const nestedSteps = now.recipe.steps.slice(state.recipe.steps.length);
        setRecipe(this, freezeRecipe([...state.recipe.steps, step as RecipeStep, ...nestedSteps]), adapter);
        return result;
    };
}

function wrapWatch(label: string, orig: Function): Function
{
    return function watched(this: any, ...args: any[])
    {
        if (!recording || frames.length > 0 || watchDepth > 0) return orig.apply(this, args);

        watchDepth++;
        let result: any;
        try { result = orig.apply(this, args); }
        finally { watchDepth--; }

        const selfState = stateOf(this);
        if (selfState && isRecipeLive(selfState.recipe) && !selfState.adapter.sameGeometry(this, selfState.snapshot))
        {
            setRecipe(this, bakedRecipe(`${label}() is not recorded`, selfState.recipe), selfState.adapter);
        }

        // New shapes that came out without a recipe of their own: say where they came from
        const source = selfState ? recipeOf(this) : null;
        for (const shape of membersOf(result))
        {
            if (shape === this || stateOf(shape)) continue;
            const adapter = adapterFor(shape);
            if (adapter) setRecipe(shape, bakedRecipe(`made by ${label}()`, isRecipeLive(source) ? source : null), adapter);
        }
        return result;
    };
}

function bboxCenter(shape: any): Vec3 | undefined
{
    const bbox = shape?.bbox?.();
    return bbox ? vec(bbox.center()) : undefined;
}

//// 5. RESOLVE + VERIFY ////

/** Resolve a recipe into the tree exporters map. Transforms are pushed down to the leaves, which
 *  is exact for every transform we record (they are all bijective affine maps), and consecutive
 *  booleans of the same kind merge into one node with several tools. */
export function resolveRecipe(recipe: Recipe): RecipeNode
{
    let node: RecipeNode | null = null;
    for (const step of recipe.steps)
    {
        if (step.op === 'baked') return { kind: 'baked', reason: step.reason };
        if (isLeafStep(step))
        {
            if (node) return { kind: 'baked', reason: `a second primitive (${step.op}) inside one recipe` };
            node = { kind: 'leaf', step, matrix: IDENTITY };
            continue;
        }
        if (!node) return { kind: 'baked', reason: `recipe starts with ${step.op} instead of a primitive` };
        if (isTransformStep(step))
        {
            node = transformNode(node, stepMatrix(step));
            continue;
        }
        const tools = step.tools.map(resolveRecipe);
        node = (node.kind === 'boolean' && node.op === step.op)
            ? { ...node, tools: [...node.tools, ...tools] }
            : { kind: 'boolean', op: step.op, base: node, tools };
    }
    return node ?? { kind: 'baked', reason: 'empty recipe' };
}

function transformNode(node: RecipeNode, M: Affine): RecipeNode
{
    switch (node.kind)
    {
        case 'leaf': return { ...node, matrix: affineCompose(M, node.matrix) };
        case 'boolean': return { ...node, base: transformNode(node.base, M), tools: node.tools.map(t => transformNode(t, M)) };
        case 'baked': return node;
    }
}

export interface Bounds { min: Vec3; max: Vec3 }

/** World bounds of a node: exact for a leaf, an upper bound for a boolean. */
export function nodeBounds(node: RecipeNode): Bounds | null
{
    switch (node.kind)
    {
        case 'baked': return null;
        case 'leaf': return leafBounds(node);
        case 'boolean':
        {
            const base = nodeBounds(node.base);
            if (!base) return null;
            if (node.op === 'cut') return base;
            const tools = node.tools.map(nodeBounds);
            if (tools.some(t => !t)) return node.op === 'common' ? base : null;
            return (tools as Bounds[]).reduce((acc, t) => node.op === 'fuse'
                ? { min: [0, 1, 2].map(i => Math.min(acc.min[i], t.min[i])) as unknown as Vec3, max: [0, 1, 2].map(i => Math.max(acc.max[i], t.max[i])) as unknown as Vec3 }
                : { min: [0, 1, 2].map(i => Math.max(acc.min[i], t.min[i])) as unknown as Vec3, max: [0, 1, 2].map(i => Math.min(acc.max[i], t.max[i])) as unknown as Vec3 }, base);
        }
    }
}

function leafBounds(node: LeafNode): Bounds
{
    const M = node.matrix;
    const rowNorm2 = (i: number, cols: number[]) => cols.reduce((s, c) => s + M[i * 4 + c] ** 2, 0);
    const disk = (center: Vec3, r: number): Bounds =>
    {
        const h = [0, 1, 2].map(i => r * Math.sqrt(rowNorm2(i, [0, 1])));
        return { min: [center[0] - h[0], center[1] - h[1], center[2] - h[2]], max: [center[0] + h[0], center[1] + h[1], center[2] + h[2]] };
    };
    const merge = (a: Bounds, b: Bounds): Bounds => ({
        min: [Math.min(a.min[0], b.min[0]), Math.min(a.min[1], b.min[1]), Math.min(a.min[2], b.min[2])],
        max: [Math.max(a.max[0], b.max[0]), Math.max(a.max[1], b.max[1]), Math.max(a.max[2], b.max[2])],
    });
    const step = node.step;
    switch (step.op)
    {
        case 'box':
        {
            const [w, d, h] = step.size.map(s => s / 2);
            const corners: Vec3[] = [];
            for (const x of [-w, w]) for (const y of [-d, d]) for (const z of [-h, h]) corners.push(affineApply(M, [x, y, z]));
            return corners.reduce<Bounds>((b, c) => merge(b, { min: c, max: c }), { min: corners[0], max: corners[0] });
        }
        case 'sphere':
        {
            const c = affineApply(M, [0, 0, 0]);
            const h = [0, 1, 2].map(i => step.radius * Math.sqrt(rowNorm2(i, [0, 1, 2])));
            return { min: [c[0] - h[0], c[1] - h[1], c[2] - h[2]], max: [c[0] + h[0], c[1] + h[1], c[2] + h[2]] };
        }
        case 'cylinder':
            return merge(disk(affineApply(M, [0, 0, 0]), step.radius), disk(affineApply(M, [0, 0, step.height]), step.radius));
        case 'cone':
            return merge(disk(affineApply(M, [0, 0, 0]), step.r1), disk(affineApply(M, [0, 0, step.height]), step.r2));
        case 'extrude':
        {
            const corners = [...step.ring, ...step.ring.map(p => add(p, step.vector))].map(p => affineApply(M, p));
            return corners.reduce<Bounds>((b, c) => merge(b, { min: c, max: c }), { min: corners[0], max: corners[0] });
        }
    }
}

export interface RecipeVerification
{
    ok: boolean
    /** What was compared, for explain and the report */
    checked: string
    reason?: string
}

/** Cross-check a recipe against the shape's actual geometry. A leaf must match the mesh bounds
 *  within the tessellation's chord error; a boolean must contain them. This catches recorder bugs
 *  (a wrong pivot, a flipped rotation) rather than user mistakes, so a failure means the exporter
 *  should bake and someone should look at the capture table. */
export function verifyRecipe(shape: any, recipe: Recipe | null = recipeOf(shape)): RecipeVerification
{
    if (!recipe) return { ok: false, checked: 'nothing', reason: 'shape has no recipe' };
    const node = resolveRecipe(recipe);
    if (node.kind === 'baked') return { ok: true, checked: 'nothing (baked)' };

    const expected = nodeBounds(node);
    const adapter = stateOf(shape)?.adapter ?? adapterFor(shape);
    const actual = adapter?.bounds(shape) ?? null;
    if (!expected || !actual) return { ok: true, checked: 'nothing (no bounds)' };

    const span = length(sub(expected.max, expected.min));
    const { outer, inner } = adapter!.tolerance(node, span);

    for (let i = 0; i < 3; i++)
    {
        // The geometry never pokes out of the recipe's shape...
        if (actual.min[i] < expected.min[i] - outer || actual.max[i] > expected.max[i] + outer)
        {
            return { ok: false, checked: 'bounds', reason: `geometry extends past the recipe along ${'xyz'[i]}: [${fmt(actual.min[i])}, ${fmt(actual.max[i])}] vs recipe [${fmt(expected.min[i])}, ${fmt(expected.max[i])}]` };
        }
        // ...and a lone primitive fills it, up to facets cutting corners off curved surfaces
        if (node.kind === 'leaf' && (actual.min[i] > expected.min[i] + inner || actual.max[i] < expected.max[i] - inner))
        {
            return { ok: false, checked: 'bounds', reason: `geometry is smaller than the recipe along ${'xyz'[i]}: [${fmt(actual.min[i])}, ${fmt(actual.max[i])}] vs recipe [${fmt(expected.min[i])}, ${fmt(expected.max[i])}]` };
        }
    }
    return { ok: true, checked: node.kind === 'leaf' ? 'bounds (exact)' : 'bounds (contained)' };
}

function chordTolerance(node: RecipeNode): number
{
    if (node.kind !== 'leaf' || node.step.op === 'box' || node.step.op === 'extrude') return 0;
    const quality: any = (meshup as any).getQuality?.() ?? {};
    const segments = Math.max(3, Math.min(quality.cylinderSegmentsRadial ?? 16, quality.sphereSegmentsWidth ?? 16, quality.sphereSegmentsHeight ?? 16));
    const scale = Math.max(...affineFrame(node.matrix).scales);
    const step = node.step;
    const radius = step.op === 'cone' ? Math.max(step.r1, step.r2) : step.op === 'cylinder' || step.op === 'sphere' ? step.radius : 0;
    // Between rings a sphere's facets also sag inwards, so allow two chord depths
    return 2 * radius * scale * (1 - Math.cos(Math.PI / segments));
}

//// 6. MATCH HELPERS ////

/** Every leaf of a tree, depth first, base before tools. */
export function leafNodes(node: RecipeNode): LeafNode[]
{
    switch (node.kind)
    {
        case 'leaf': return [node];
        case 'boolean': return [...leafNodes(node.base), ...node.tools.flatMap(leafNodes)];
        case 'baked': return [];
    }
}

/** For every leaf: the boolean it is a tool of (the nearest one whose tools it sits under), or 'base' for
 *  the leaves the shape itself is built from. */
export function toolOpsOf(root: RecipeNode): Map<LeafNode, BooleanOp | 'base'>
{
    const result = new Map<LeafNode, BooleanOp | 'base'>();
    const visit = (node: RecipeNode, role: BooleanOp | 'base') =>
    {
        if (node.kind === 'leaf') result.set(node, role);
        if (node.kind !== 'boolean') return;
        visit(node.base, role);
        node.tools.forEach(tool => visit(tool, node.op));
    };
    visit(root, 'base');
    return result;
}

/** The flat faces of a leaf in world space, as outward normals with a point on each face. Curved
 *  surfaces (the side of a cylinder or cone, a sphere) have none. */
export function leafPlanes(leaf: LeafNode): Array<{ normal: Vec3, point: Vec3 }>
{
    const M = leaf.matrix;
    const flip = affineDeterminant(M) < 0; // a mirror turns the winding, so the normals too
    const face = (corners: Vec3[]) =>
    {
        const world = corners.map(p => affineApply(M, p));
        const n = world.reduce<Vec3>((acc, a, i) =>
        {
            const b = world[(i + 1) % world.length];
            return [acc[0] + (a[1] - b[1]) * (a[2] + b[2]), acc[1] + (a[2] - b[2]) * (a[0] + b[0]), acc[2] + (a[0] - b[0]) * (a[1] + b[1])];
        }, [0, 0, 0]);
        const unit = normalize(n);
        return { normal: (flip ? [-unit[0], -unit[1], -unit[2]] : unit) as Vec3, point: world[0] };
    };
    const step = leaf.step;
    switch (step.op)
    {
        case 'box':
        {
            const [w, d, h] = step.size.map(s => s / 2);
            return [
                face([[w, -d, -h], [w, d, -h], [w, d, h], [w, -d, h]]),
                face([[-w, -d, -h], [-w, -d, h], [-w, d, h], [-w, d, -h]]),
                face([[-w, d, -h], [-w, d, h], [w, d, h], [w, d, -h]]),
                face([[-w, -d, -h], [w, -d, -h], [w, -d, h], [-w, -d, h]]),
                face([[-w, -d, h], [w, -d, h], [w, d, h], [-w, d, h]]),
                face([[-w, -d, -h], [-w, d, -h], [w, d, -h], [w, -d, -h]]),
            ];
        }
        case 'cylinder':
        {
            const axis = normalize([M[2], M[6], M[10]]); // image of the local +z
            return [
                { normal: [-axis[0], -axis[1], -axis[2]], point: affineApply(M, [0, 0, 0]) },
                { normal: axis, point: affineApply(M, [0, 0, step.height]) },
            ];
        }
        case 'extrude':
        {
            // the ring's own winding decides which cap faces out; the swept vector says which way
            const ring = step.ring;
            const along = dot(normalize(ring.reduce<Vec3>((acc, a, i) =>
            {
                const b = ring[(i + 1) % ring.length];
                return [acc[0] + (a[1] - b[1]) * (a[2] + b[2]), acc[1] + (a[2] - b[2]) * (a[0] + b[0]), acc[2] + (a[0] - b[0]) * (a[1] + b[1])];
            }, [0, 0, 0])), step.vector) > 0;
            const bottom = along ? [...ring].reverse() : [...ring];
            const top = (along ? [...ring] : [...ring].reverse()).map(p => add(p, step.vector));
            const sides = ring.map((a, i) =>
            {
                const b = ring[(i + 1) % ring.length];
                return along
                    ? face([a, b, add(b, step.vector), add(a, step.vector)])
                    : face([b, a, add(a, step.vector), add(b, step.vector)]);
            });
            return [face(bottom), face(top), ...sides];
        }
        default:
            return [];
    }
}

export interface Cuboid
{
    /** Edge lengths along the local axes, after scaling */
    size: Vec3
    /** Centre and right-handed unit axes (a mirrored box is the same box with one axis flipped) */
    center: Vec3
    axes: [Vec3, Vec3, Vec3]
}

/** A box leaf whose frame is still rectangular: any rotation, mirror and axis-aligned scale. */
export function asCuboid(node: RecipeNode): Cuboid | null
{
    if (node.kind !== 'leaf' || node.step.op !== 'box') return null;
    const frame = affineFrame(node.matrix);
    if (!frame.orthogonal || frame.scales.some(s => s < 1e-12)) return null;
    const axes: [Vec3, Vec3, Vec3] = [frame.axes[0], frame.axes[1], frame.axes[2]];
    if (frame.handedness < 0) axes[0] = [-axes[0][0], -axes[0][1], -axes[0][2]];
    const size = node.step.size;
    return {
        size: [size[0] * frame.scales[0], size[1] * frame.scales[1], size[2] * frame.scales[2]],
        center: frame.origin,
        axes,
    };
}

//// 7. CLASSIFICATION ////

export interface Classification
{
    /** Namespaced tag, 'ifc:slab' or 'btlx:sawCut' */
    tag: string
    origin: 'explicit' | 'derived'
    params: Record<string, unknown>
    /** One human sentence on why, shown by explain and in the report */
    evidence: string
    rule?: string
}

/** A rule that gives a node a meaning. `on` names the node kinds it looks at ('shape' is the root,
 *  whatever its kind). `derive` computes the format-facing parameters once, from the same
 *  evidence, so a mapping row only formats what it is handed. */
export interface ClassificationRule<Ctx = unknown>
{
    tag: string
    rule: string
    on?: 'shape' | NodeKey | ReadonlyArray<'shape' | NodeKey>
    when: (node: RecipeNode, shape: any, ctx: Ctx) => boolean
    derive?: (node: RecipeNode, shape: any, ctx: Ctx) => Record<string, unknown>
    evidence?: (node: RecipeNode, shape: any, ctx: Ctx) => string
}

export type Classifications = Map<RecipeNode, Classification[]>

/** Run rules over a resolved tree. Rules run in table order and the first match per namespace
 *  wins, so specific rules go above general ones. Explicit classifications (from `.is()` or a
 *  joinery operation) are attached to the root and switch off the rules of their namespace. */
export function classify<Ctx>(
    root: RecipeNode,
    shape: any,
    rules: ReadonlyArray<ClassificationRule<Ctx>>,
    ctx: Ctx,
    explicit: ReadonlyArray<Omit<Classification, 'origin'>> = [],
): Classifications
{
    const result: Classifications = new Map();
    const add = (node: RecipeNode, c: Classification) =>
    {
        if (!result.has(node)) result.set(node, []);
        result.get(node)!.push(c);
    };
    const explicitNamespaces = new Set(explicit.map(c => namespaceOf(c.tag)));
    explicit.forEach(c => add(root, { ...c, origin: 'explicit' }));

    const visit = (node: RecipeNode, isRoot: boolean) =>
    {
        const taken = new Set<string>();
        for (const rule of rules)
        {
            const ns = namespaceOf(rule.tag);
            if (taken.has(ns) || (isRoot && explicitNamespaces.has(ns))) continue;
            const targets = rule.on === undefined ? ['shape'] : ([] as Array<'shape' | NodeKey>).concat(rule.on);
            const applies = targets.some(t => (t === 'shape' && isRoot) || t === nodeKey(node));
            if (!applies || !rule.when(node, shape, ctx)) continue;
            add(node, {
                tag: rule.tag,
                origin: 'derived',
                rule: rule.rule,
                params: rule.derive?.(node, shape, ctx) ?? {},
                evidence: rule.evidence?.(node, shape, ctx) ?? rule.rule,
            });
            taken.add(ns);
        }
        if (node.kind === 'boolean') [node.base, ...node.tools].forEach(child => visit(child, false));
    };
    visit(root, true);
    return result;
}

function namespaceOf(tag: string): string
{
    const i = tag.indexOf(':');
    return i < 0 ? '' : tag.slice(0, i);
}

//// 8. MAPPING ////

export interface MapContext<Out>
{
    readonly subject: string
    /** Map a child node through the same table */
    map(node: RecipeNode): Out
    /** Give up on the procedural form. The whole shape falls back to the exporter's baked form. */
    bake(reason: string): never
    /** Record a decision worth reading in the report ("mirror folded into rotation") */
    note(message: string): void
    classificationsOf(node: RecipeNode): readonly Classification[]
}

export type MappingRow<Out> = (node: any, ctx: MapContext<Out>, classification?: Classification) => Out

/** One exporter's answer per node kind or tag. Lookup order for a node: a row for one of its
 *  tags, then a row for its kind, then '*', then bake. A missing 'baked' row bakes. */
export type RecipeMapping<Out> = Partial<Record<NodeKey | '*' | `${string}:${string}`, MappingRow<Out>>>

class RecipeBake extends Error
{
    constructor(readonly reason: string) { super(reason); }
}

export interface RecipeReportEntry
{
    subject: string
    status: 'mapped' | 'baked'
    reason?: string
    notes: string[]
    tags: string[]
}

/** What an export did with every shape, and why. Printed for the user and embedded in the file. */
export class RecipeReport
{
    readonly entries: RecipeReportEntry[] = [];

    add(entry: RecipeReportEntry): void { this.entries.push(entry); }

    get mapped(): number { return this.entries.filter(e => e.status === 'mapped').length; }
    get baked(): number { return this.entries.filter(e => e.status === 'baked').length; }

    summary(): string
    {
        return `${this.mapped} of ${this.entries.length} shapes exported procedurally, ${this.baked} baked`;
    }

    toString(): string
    {
        const lines = [this.summary()];
        for (const e of this.entries)
        {
            const tags = e.tags.length ? ` [${e.tags.join(', ')}]` : '';
            lines.push(`  ${e.status === 'mapped' ? '✓' : '·'} ${e.subject}${tags}${e.reason ? `: ${e.reason}` : ''}`);
            e.notes.forEach(n => lines.push(`      ${n}`));
        }
        return lines.join('\n');
    }

    toJSON(): { summary: string; entries: RecipeReportEntry[] }
    {
        return { summary: this.summary(), entries: this.entries };
    }
}

export interface MapRecipeOptions<Out>
{
    subject: string
    /** The exporter's baked form of the whole shape */
    fallback: (reason: string) => Out
    classifications?: Classifications
    report?: RecipeReport
}

/** Map a recipe (or an already resolved tree) through a mapping table. Any bake aborts to the
 *  exporter's fallback for the whole shape, and every outcome is recorded in the report. */
export function mapRecipe<Out>(input: Recipe | RecipeNode | null, mapping: RecipeMapping<Out>, options: MapRecipeOptions<Out>): Out
{
    const notes: string[] = [];
    const classifications = options.classifications ?? new Map();
    const root: RecipeNode = !input
        ? { kind: 'baked', reason: 'shape was not recorded' }
        : ('steps' in input ? resolveRecipe(input) : input);
    const tagsOf = (node: RecipeNode) => classifications.get(node) ?? [];

    const ctx: MapContext<Out> = {
        subject: options.subject,
        map: (node: RecipeNode): Out =>
        {
            for (const c of tagsOf(node))
            {
                const row = mapping[c.tag as `${string}:${string}`];
                if (row) return row(node, ctx, c);
            }
            const key = nodeKey(node);
            if (key === 'baked') return (mapping.baked ?? (() => ctx.bake((node as BakedNode).reason)))(node, ctx);
            const row = mapping[key] ?? mapping['*'];
            if (!row) return ctx.bake(`no mapping for ${key}`);
            return row(node, ctx);
        },
        bake: (reason: string): never => { throw new RecipeBake(reason); },
        note: (message: string) => { notes.push(message); },
        classificationsOf: tagsOf,
    };

    const allTags = [...classifications.values()].flat().map(c => c.tag);
    try
    {
        const out = ctx.map(root);
        options.report?.add({ subject: options.subject, status: 'mapped', notes, tags: allTags });
        return out;
    }
    catch (e)
    {
        if (!(e instanceof RecipeBake)) throw e;
        options.report?.add({ subject: options.subject, status: 'baked', reason: e.reason, notes, tags: allTags });
        return options.fallback(e.reason);
    }
}

//// 9. EXPLAIN ////

export function fmt(n: number): string
{
    if (!Number.isFinite(n)) return String(n);
    if (Math.abs(n) < 1e-9) return '0';
    return String(Number(n.toFixed(6)));
}

const fmtVec = (v: Vec3) => `[${v.map(fmt).join(', ')}]`;

function explainStep(step: RecipeStep): string
{
    switch (step.op)
    {
        case 'box': return `box(size=${fmtVec(step.size)})`;
        case 'cylinder': return `cylinder(radius=${fmt(step.radius)}, height=${fmt(step.height)})`;
        case 'sphere': return `sphere(radius=${fmt(step.radius)})`;
        case 'cone': return `cone(r1=${fmt(step.r1)}, r2=${fmt(step.r2)}, height=${fmt(step.height)})`;
        case 'extrude': return `extrude(${step.ring.length} corners, vector=${fmtVec(step.vector)})`;
        case 'translate': return `translate${fmtVec(step.v).replace('[', '(').replace(']', ')')}`;
        case 'rotate': return `rotate(${fmt(step.angle)}°, axis=${fmtVec(step.axis)}, pivot=${fmtVec(step.pivot)})`;
        case 'scale': return `scale(${fmtVec(step.f)}, origin=${fmtVec(step.origin)})`;
        case 'mirror': return `mirror(normal=${fmtVec(step.normal)}, origin=${fmtVec(step.origin)})`;
        case 'cut': case 'fuse': case 'common': return step.op;
        case 'baked': return `baked: ${step.reason}`;
    }
}

/** What the script did to a shape, step by step. Pass the shape itself to also get its name and
 *  the verification against its geometry.
 *
 *      box
 *        box(size=[100, 50, 20])
 *        rotate(30°, axis=[0, 0, 1], pivot=[0, 0, 0])
 *        cut
 *          └ cylinder(radius=5, height=40)
 *            translate(10, 0, -10)
 *        [verified: bounds (contained)]
 */
export function explainRecipe(input: Recipe | any, indent = ''): string
{
    const isRecipe = input && Array.isArray(input.steps);
    const recipe: Recipe | null = isRecipe ? input : recipeOf(input);
    const lines: string[] = [];
    if (!isRecipe)
    {
        const name = typeof input?.name === 'function' ? input.name() : undefined;
        lines.push(`${indent}${name ?? 'shape'} (${input?.constructor?.name ?? 'unknown'})`);
        indent += '  ';
    }
    if (!recipe)
    {
        lines.push(`${indent}no recipe (recipes are recorded only in runs that request a procedural export such as ${SCRIPT_OUTPUT_RECIPE_FORMATS.join(', ')})`);
        return lines.join('\n');
    }
    for (const step of recipe.steps)
    {
        lines.push(`${indent}${explainStep(step)}`);
        if (isBooleanStep(step))
        {
            step.tools.forEach(tool =>
            {
                const toolLines = explainRecipe(tool, `${indent}    `).split('\n');
                toolLines[0] = `${indent}  └ ${toolLines[0].trimStart()}`;
                lines.push(...toolLines);
            });
        }
    }
    if (!isRecipe)
    {
        const v = verifyRecipe(input, recipe);
        lines.push(`${indent}[${v.ok ? 'verified' : 'verification failed'}: ${v.checked}${v.reason ? `, ${v.reason}` : ''}]`);
    }
    return lines.join('\n');
}

/** What an exporter sees: the resolved tree, with one frame per primitive and any tags. */
export function explainNode(node: RecipeNode, classifications?: Classifications, indent = ''): string
{
    const tags = (classifications?.get(node) ?? [])
        .map(c => `  ⇒ ${c.tag} (${c.origin}${c.rule ? `, rule '${c.rule}'` : ''}: ${c.evidence})`)
        .join('');
    switch (node.kind)
    {
        case 'baked': return `${indent}baked: ${node.reason}${tags}`;
        case 'leaf':
        {
            const f = affineFrame(node.matrix);
            const frame = `origin=${fmtVec(f.origin)} x=${fmtVec(f.axes[0])} z=${fmtVec(f.axes[2])}`
                + (f.scales.every(s => Math.abs(s - 1) < 1e-9) ? '' : ` scale=${fmtVec(f.scales)}`)
                + (f.handedness < 0 ? ' mirrored' : '')
                + (f.orthogonal ? '' : ' sheared');
            return `${indent}${explainStep(node.step)} @ ${frame}${tags}`;
        }
        case 'boolean':
        {
            const lines = [`${indent}${node.op}${tags}`];
            const children: Array<[string, RecipeNode]> = [['base', node.base], ...node.tools.map(t => ['tool', t] as [string, RecipeNode])];
            children.forEach(([role, child], i) =>
            {
                const last = i === children.length - 1;
                const [first, ...rest] = explainNode(child, classifications).split('\n');
                lines.push(`${indent}  ${last ? '└' : '├'} ${role}: ${first}`, ...rest.map(l => `${indent}  ${last ? ' ' : '│'} ${l}`));
            });
            return lines.join('\n');
        }
    }
}

/** The read side of recipes that script modules get as `ay.recipes` (manifest `recipes: true`):
 *  a module cannot import this file, which pulls in the whole mesh kernel, so the Runner hands it
 *  these functions instead. Recording itself stays with the Runner. */
export const recipeApi = Object.freeze({
    recipeOf, resolveRecipe, classify, toolOpsOf, leafPlanes, affineFrame, affineApply, nodeBounds,
});
export type RecipeApi = typeof recipeApi;
