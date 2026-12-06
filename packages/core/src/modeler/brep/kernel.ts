/**
 *  kernel.ts — the B-rep kernel under Archiyou's brep classes.
 *
 *  The kernel is cadrs (pure Rust, https://github.com/netrondev/cadrs) compiled to WebAssembly
 *  in the workspace package `@archiyou/cadrs-wasm`. Its unit is a `KShape`: an immutable
 *  vertex, edge, wire, face, shell, solid or compound. Every brep Shape holds one in
 *  `_kShape`; an operation makes a new KShape and the Shape takes it.
 *
 *  This module is the only place that imports the wasm package. Everything else reaches the
 *  kernel through `getKernel()` (the classes keep it in `this._k`), and builds its
 *  placements with the transform helpers below: the kernel takes a transform as 12 numbers,
 *  the rows of a 3x4 matrix.
 */

import type { Kernel as CadrsKernel, KShape, KMesh } from '@archiyou/cadrs-wasm'

export type { KShape, KMesh }

/** The kernel namespace, plus the tolerance Archiyou's brep layer works with. */
export type Kernel = CadrsKernel & {
    /** Points nearer than this (model units) count as one. The kernel itself is exact to
     *  1e-6: this is the looser distance the brep classes compare and round with. */
    SHAPE_TOLERANCE: number
}

/** A transform: the rows of a 3x4 matrix `[m00 m01 m02 tx, m10 m11 m12 ty, m20 m21 m22 tz]`. */
export type Trsf = [number, number, number, number, number, number, number, number, number, number, number, number]

type Vec3 = [number, number, number] | Array<number>

export const SHAPE_TOLERANCE = 0.001

let _kernel: Kernel | null = null

/** Load the kernel's WebAssembly (once). */
export async function loadKernel(): Promise<Kernel>
{
    if (_kernel){ return _kernel }
    const { init } = await import('@archiyou/cadrs-wasm')
    const k = await init()
    _kernel = Object.assign(Object.create(null), k, { SHAPE_TOLERANCE }) as Kernel
    return _kernel
}

/** The loaded kernel. Throws when `init()` of the brep module has not finished. */
export function getKernel(): Kernel
{
    if (!_kernel)
    {
        throw new Error('getKernel(): the brep kernel is not initialized. Call `await init()` first!')
    }
    return _kernel
}

/** Whether a value is a live kernel shape. */
export function isKShape(o: any): o is KShape
{
    return !!o && !!_kernel && o instanceof _kernel.KShape
}

//// TRANSFORMS ////

export function trsfIdentity(): Trsf
{
    return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]
}

export function trsfTranslation(v: Vec3): Trsf
{
    return [1, 0, 0, v[0], 0, 1, 0, v[1], 0, 0, 1, v[2]]
}

/** `a` after `b`: the transform that applies `b` first, then `a`. */
export function trsfMultiply(a: Trsf, b: Trsf): Trsf
{
    const row = (r: number) => [0, 1, 2, 3].map(c =>
        a[r*4]*b[c] + a[r*4 + 1]*b[4 + c] + a[r*4 + 2]*b[8 + c] + (c === 3 ? a[r*4 + 3] : 0))
    return [...row(0), ...row(1), ...row(2)] as Trsf
}

/** A linear map (rows of a 3x3 matrix) about a fixed point. */
function trsfAbout(m: Array<number>, pivot: Vec3): Trsf
{
    const t = [0, 1, 2].map(r => pivot[r] - (m[r*3]*pivot[0] + m[r*3 + 1]*pivot[1] + m[r*3 + 2]*pivot[2]))
    return [m[0], m[1], m[2], t[0], m[3], m[4], m[5], t[1], m[6], m[7], m[8], t[2]]
}

/** A rotation of `angle` radians about the axis through `origin` along `axis` (right-handed). */
export function trsfRotation(origin: Vec3, axis: Vec3, angle: number): Trsf
{
    const l = Math.hypot(axis[0], axis[1], axis[2])
    if (l === 0){ return trsfIdentity() }
    const [x, y, z] = [axis[0]/l, axis[1]/l, axis[2]/l]
    const [c, s] = [Math.cos(angle), Math.sin(angle)]
    const t = 1 - c
    return trsfAbout([
        t*x*x + c,   t*x*y - s*z, t*x*z + s*y,
        t*x*y + s*z, t*y*y + c,   t*y*z - s*x,
        t*x*z - s*y, t*y*z + s*x, t*z*z + c,
    ], origin)
}

/** The rotation of a unit quaternion `[x, y, z, w]` about a pivot. */
export function trsfQuaternion(q: Array<number>, pivot: Vec3 = [0, 0, 0]): Trsf
{
    const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1
    const [x, y, z, w] = [q[0]/l, q[1]/l, q[2]/l, q[3]/l]
    return trsfAbout([
        1 - 2*(y*y + z*z), 2*(x*y - z*w),     2*(x*z + y*w),
        2*(x*y + z*w),     1 - 2*(x*x + z*z), 2*(y*z - x*w),
        2*(x*z - y*w),     2*(y*z + x*w),     1 - 2*(x*x + y*y),
    ], pivot)
}

/** A uniform scale about a pivot. */
export function trsfScale(factor: number, pivot: Vec3 = [0, 0, 0]): Trsf
{
    return trsfAbout([factor, 0, 0, 0, factor, 0, 0, 0, factor], pivot)
}

/** A scale along the three axes about a pivot. */
export function trsfScaleAxes(factors: Vec3, pivot: Vec3 = [0, 0, 0]): Trsf
{
    return trsfAbout([factors[0], 0, 0, 0, factors[1], 0, 0, 0, factors[2]], pivot)
}

/** The reflection in the plane through `origin` with `normal`. */
export function trsfMirror(origin: Vec3, normal: Vec3): Trsf
{
    const l = Math.hypot(normal[0], normal[1], normal[2])
    if (l === 0){ return trsfIdentity() }
    const n = [normal[0]/l, normal[1]/l, normal[2]/l]
    const m = [0, 1, 2].flatMap(r => [0, 1, 2].map(c => (r === c ? 1 : 0) - 2*n[r]*n[c]))
    return trsfAbout(m, origin)
}

/** The half-turn about the axis through `origin` along `axis` (OCCT's mirror about an axis). */
export function trsfMirrorAxis(origin: Vec3, axis: Vec3): Trsf
{
    return trsfRotation(origin, axis, Math.PI)
}

/** The point reflection through `origin`. */
export function trsfMirrorPoint(origin: Vec3): Trsf
{
    return trsfScale(-1, origin)
}

/** The rigid map that takes the frame (origin, x, y, z) onto the world's axes at the origin. */
export function trsfToLocal(origin: Vec3, x: Vec3, y: Vec3, z: Vec3): Trsf
{
    const t = [x, y, z].map(a => -(a[0]*origin[0] + a[1]*origin[1] + a[2]*origin[2]))
    return [x[0], x[1], x[2], t[0], y[0], y[1], y[2], t[1], z[0], z[1], z[2], t[2]]
}

/** The rigid map that takes the world's axes at the origin onto the frame (origin, x, y, z). */
export function trsfToWorld(origin: Vec3, x: Vec3, y: Vec3, z: Vec3): Trsf
{
    return [x[0], y[0], z[0], origin[0], x[1], y[1], z[1], origin[1], x[2], y[2], z[2], origin[2]]
}

/** A point under a transform. */
export function trsfApply(m: Trsf, p: Vec3): [number, number, number]
{
    return [0, 1, 2].map(r => m[r*4]*p[0] + m[r*4 + 1]*p[1] + m[r*4 + 2]*p[2] + m[r*4 + 3]) as [number, number, number]
}

/** A direction under a transform (no translation). */
export function trsfApplyDir(m: Trsf, v: Vec3): [number, number, number]
{
    return [0, 1, 2].map(r => m[r*4]*v[0] + m[r*4 + 1]*v[1] + m[r*4 + 2]*v[2]) as [number, number, number]
}

//// ARRAYS ////

/** Flat `[x, y, z, x, y, z, ...]` numbers as triples. */
export function triples(flat: ArrayLike<number>): Array<[number, number, number]>
{
    return Array.from({ length: Math.floor(flat.length / 3) }, (_, i) =>
        [flat[i*3], flat[i*3 + 1], flat[i*3 + 2]] as [number, number, number])
}
