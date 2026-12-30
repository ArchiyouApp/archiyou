/**
 * scad.test.ts — the OpenSCAD exporter on small scenes (mesh kernel, recipe recording on).
 *
 * OpenSCAD itself is not available to this test run (the round trip through the OpenSCAD WASM build is
 * a separate suite), so the emitted geometry is checked by reading it back here:
 *
 *  - an extrusion's `translate(..) rotate(..) ... linear_extrude(height = h) polygon(P)` is expanded
 *    into its prism corners, with a reading of the transforms written here, apart from the
 *    exporter's; they must be exactly the mesh's vertices;
 *  - a `polyhedron(points, faces)` must enclose the mesh's volume with every face clockwise from
 *    outside, as OpenSCAD requires.
 *
 * The rest are text contracts: primitives, placement, booleans, names, colours, the PART switch, 2D
 * parts, the header. One representative scene is kept as a file snapshot for reading.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import * as meshup from '@archiyou/meshup'
import * as brep from '../../../src/modeler/brep/index'

import { Modeler } from '../../../src/modeler/Modeler'
import type { ArchiyouModules } from '../../../src/types'
import { installRecipeRecorder, uninstallRecipeRecorder, setRecipeRecording } from '../../../src/modeler/Recipe'
import { buildSCAD, scadNumber, scadVector, scadComment, placed, SCADNames, SCADValueError } from '../../../src/exporters/SCADExporter'
import { affineCompose, type Affine } from '../../../src/modeler/Recipe'

type V3 = [number, number, number]

/** The body of one module */
function moduleBody(text: string, name: string): string
{
    const start = text.indexOf(`module ${name}() {`)
    expect(start, `module ${name} in\n${text}`).toBeGreaterThanOrEqual(0)
    let depth = 0
    for (let i = text.indexOf('{', start); i < text.length; i++)
    {
        if (text[i] === '{') depth++
        if (text[i] === '}' && --depth === 0) return text.slice(text.indexOf('{', start) + 1, i)
    }
    throw new Error(`unterminated module ${name}`)
}

type M4 = number[][]

const IDENTITY: M4 = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]
const times = (A: M4, B: M4): M4 => A.map(row => [0, 1, 2, 3].map(c => row.reduce((sum, a, k) => sum + a * B[k][c], 0)))

/** One OpenSCAD transform as a matrix, read from the OpenSCAD manual and not from the exporter */
function transformMatrix(name: string, args: string): M4
{
    const v = JSON.parse(args) as number[] | number[][]
    if (name === 'multmatrix') return v as number[][]
    const [x, y, z] = v as number[]
    if (name === 'translate') return [[1, 0, 0, x], [0, 1, 0, y], [0, 0, 1, z], [0, 0, 0, 1]]
    if (name === 'scale') return [[x, 0, 0, 0], [0, y, 0, 0], [0, 0, z, 0], [0, 0, 0, 1]]
    if (name === 'mirror')
    {
        // a reflection in the plane through the origin with normal [x, y, z]
        const l = Math.hypot(x, y, z), n = [x / l, y / l, z / l]
        return [...[0, 1, 2].map(r => [...[0, 1, 2].map(c => (r === c ? 1 : 0) - 2 * n[r] * n[c]), 0]), [0, 0, 0, 1]]
    }
    // rotate([a, b, c]): about x, then about y, then about z
    const about = (axis: number, degrees: number): M4 =>
    {
        const [s, c] = [Math.sin(degrees * Math.PI / 180), Math.cos(degrees * Math.PI / 180)]
        const [i, j] = [(axis + 1) % 3, (axis + 2) % 3]
        const R = IDENTITY.map(row => [...row])
        R[i][i] = c; R[i][j] = -s; R[j][i] = s; R[j][j] = c
        return R
    }
    return times(about(2, z), times(about(1, y), about(0, x)))
}

/** The matrix of a row of transforms, `translate(..) rotate(..) mirror(..)`: the leftmost applies last */
function chainMatrix(chain: string): M4
{
    return [...chain.matchAll(/(translate|rotate|mirror|scale|multmatrix)\(([^)]*)\)/g)]
        .reduce((M, call) => times(M, transformMatrix(call[1], call[2])), IDENTITY)
}

/** Corners of every `<transforms> linear_extrude(height = h) polygon(P)` in a body */
function extrusionCorners(body: string): V3[]
{
    const re = /((?:(?:translate|rotate|mirror|scale|multmatrix)\([^)]*\)\s*)*)linear_extrude\(height = ([^)]*)\)\s*polygon\((\[\[.*?\]\])\);/g
    return [...body.matchAll(re)].flatMap(m =>
    {
        const M = chainMatrix(m[1])
        const h = Number(m[2])
        const apply = (x: number, y: number, z: number): V3 => [0, 1, 2].map(r => M[r][0] * x + M[r][1] * y + M[r][2] * z + M[r][3]) as V3
        return (JSON.parse(m[3]) as number[][]).flatMap(([x, y]) => [apply(x, y, 0), apply(x, y, h)])
    })
}

/** Corners of every `<transforms> cube(size, center = true)` in a body */
function cubeCorners(body: string): V3[]
{
    const re = /((?:(?:translate|rotate|mirror|scale|multmatrix)\([^)]*\)\s*)*)cube\((\[[^\]]*\]), center = true\);/g
    return [...body.matchAll(re)].flatMap(m =>
    {
        const M = chainMatrix(m[1])
        const [w, d, h] = JSON.parse(m[2]) as number[]
        const signs = [-1, 1]
        return signs.flatMap(i => signs.flatMap(j => signs.map((k): V3 =>
            [0, 1, 2].map(r => M[r][0] * i * w / 2 + M[r][1] * j * d / 2 + M[r][2] * k * h / 2 + M[r][3]) as V3)))
    })
}

/** Points, faces and six times the signed volume of a polyhedron in a body */
function polyhedronOf(body: string): { points: V3[]; faces: number[][]; volume6: number }
{
    const m = /polyhedron\(\s*points = (\[.*?\]\]),\s*faces = (\[.*?\]\])\s*\);/s.exec(body)
    expect(m, body).not.toBeNull()
    const points: V3[] = JSON.parse(m![1])
    const faces: number[][] = JSON.parse(m![2])
    let volume6 = 0
    for (const f of faces) for (let i = 1; i < f.length - 1; i++)
    {
        const [a, b, c] = [points[f[0]], points[f[i]], points[f[i + 1]]]
        volume6 += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])
    }
    return { points, faces, volume6 }
}

const key = (p: ArrayLike<number>) => Array.from(p).map(v => Math.round(v * 1e4) / 1e4 + 0).join(',')

describe('OpenSCAD text helpers', () =>
{
    it('writes numbers without float noise or negative zero', () =>
    {
        expect(scadNumber(0.1 + 0.2)).toBe('0.3')
        expect(scadNumber(-0)).toBe('0')
        expect(scadNumber(1e-12)).toBe('0')
        expect(scadNumber(1237.5)).toBe('1237.5')
        expect(scadVector([1, -2.5, 0])).toBe('[1, -2.5, 0]')
    })

    it('refuses a value that is not a number, where 0 would hide it', () =>
    {
        expect(() => scadNumber(NaN)).toThrow(SCADValueError)
        expect(() => scadVector([1, Infinity, 0])).toThrow(SCADValueError)
    })

    it('keeps a comment on one line, whatever the text holds', () =>
    {
        expect(scadComment('line one\nsphere(1000);')).toBe('// line one sphere(1000);')
        expect(scadComment('a\r\n\u2028b\tc')).toBe('// a b c')
        expect(scadComment('  indented')).toBe('//   indented')
    })

    it('makes names unique identifiers that never shadow a builtin', () =>
    {
        const names = new SCADNames()
        expect(names.allocate('top length')).toBe('top_length')
        expect(names.allocate('top length')).toBe('top_length_2')
        expect(names.allocate('cube')).toBe('cube_part')
        expect(names.allocate('3d print')).toBe('part_3d_print')
        expect(names.allocate('')).toBe('part')
        expect(names.allocate('Wand über')).toBe('Wand_uber')
    })

    it('places a body by nothing, or by translate(), rotate(), mirror() and scale()', () =>
    {
        expect(placed([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], 'cube(1);')).toBe('cube(1);')
        expect(placed([1, 0, 0, 5, 0, 1, 0, 6, 0, 0, 1, 7], 'cube(1);')).toBe('translate([5, 6, 7]) cube(1);')
        expect(placed([0, -1, 0, 1, 1, 0, 0, 2, 0, 0, 1, 3], 'cube(1);')).toBe('translate([1, 2, 3]) rotate([0, 0, 90]) cube(1);')
        expect(placed([1, 0, 0, 0, 0, -1, 0, 553, 0, 0, 1, 0], 'cube(1);')).toBe('translate([0, 553, 0]) mirror([0, 1, 0]) cube(1);')
        expect(placed([2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0], 'cube(1);')).toBe('scale([2, 2, 2]) cube(1);')
        // half a turn about y is one turn, not two
        expect(placed([-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0], 'cube(1);')).toBe('rotate([0, 180, 0]) cube(1);')
    })

    it('leaves a mirror out along an axis the body is its own mirror image in', () =>
    {
        const mirroredY: Affine = [1, 0, 0, 0, 0, -1, 0, 553, 0, 0, 1, 0]
        const mirroredZ: Affine = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 40]
        expect(placed(mirroredY, 'cube(1);', [true, true, true])).toBe('translate([0, 553, 0]) cube(1);')
        // a cylinder stands on z = 0: upside down is another place, flipped sideways is not
        expect(placed(mirroredZ, 'cylinder(1);', [true, true, false])).toBe('translate([0, 0, 40]) rotate([0, 180, 0]) cylinder(1);')
        expect(placed(mirroredY, 'cylinder(1);', [true, true, false])).toBe('translate([0, 553, 0]) cylinder(1);')
        expect(placed(mirroredZ, 'part();')).toBe('translate([0, 0, 40]) mirror([0, 0, 1]) part();')
    })

    it('writes a shear, and only a shear, as a multmatrix', () =>
    {
        expect(placed([1, 0, 0.5, 0, 0, 1, 0, 0, 0, 0, 1, 0], 'cube(1);')).toBe('multmatrix([[1, 0, 0.5, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]) cube(1);')
    })

    it('writes a placement that is the affine it was given', () =>
    {
        const turn = (axis: number, degrees: number): Affine =>
        {
            const [sin, cos] = [Math.sin(degrees * Math.PI / 180), Math.cos(degrees * Math.PI / 180)]
            const [i, j] = [(axis + 1) % 3, (axis + 2) % 3]
            const M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]
            M[i * 4 + i] = cos; M[i * 4 + j] = -sin; M[j * 4 + i] = sin; M[j * 4 + j] = cos
            return M as unknown as Affine
        }
        const sized = (x: number, y: number, z: number): Affine => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0]
        const moved = (x: number, y: number, z: number): Affine => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z]
        const angles = [0, 30, 45, 90, -90, 180, 123.456, -17.25, 270, 89.999999]
        const rotations = angles.flatMap((a, i) => angles.map((b, j) => affineCompose(turn(2, angles[(i + j) % angles.length]), affineCompose(turn(1, b), turn(0, a)))))
        const sizes = [sized(1, 1, 1), sized(-1, 1, 1), sized(1, -1, 1), sized(1, 1, -1), sized(2, 3, 0.5), sized(-2, 3, 0.5), sized(1.5, 1.5, 1.5)]
        const cases = rotations.flatMap(R => sizes.flatMap(S => [affineCompose(R, S), affineCompose(S, R)])).map(L => affineCompose(moved(1200.5, -37, 0.125), L))

        const written = cases.map(M => ({ M, text: placed(M, 'cube(1);') }))
        // every one of these is a rotation with a scale along the shape's axes or the world's: none needs a matrix
        expect(written.filter(w => w.text.includes('multmatrix')).map(w => w.text)).toEqual([])
        const worst = Math.max(...written.map(({ M, text }) =>
        {
            const read = chainMatrix(text.replace('cube(1);', ''))
            return Math.max(...[0, 1, 2].flatMap(r => [0, 1, 2, 3].map(c => Math.abs(read[r][c] - M[r * 4 + c]))))
        }))
        expect(worst).toBeLessThan(1e-8)
        expect(cases.length).toBe(1400)
    })
})

describe('OpenSCAD export', () =>
{
    let modeler: Modeler

    beforeAll(async () =>
    {
        modeler = new Modeler()
        await modeler.load()
        modeler.setArchiyou({ modeler } as unknown as ArchiyouModules)
        installRecipeRecorder()
    })

    afterAll(() => uninstallRecipeRecorder())

    beforeEach(() =>
    {
        modeler.reset()
        modeler.units('mm')
        setRecipeRecording(true)
    })

    const exportScene = (opts = {}) =>
    {
        const result = buildSCAD(modeler.scene(), { units: modeler.units(), ...opts })
        expect(result).not.toBeNull()
        return result!
    }
    const box = (...a: Parameters<Modeler['box']>) => modeler.box(...a) as meshup.Mesh

    it('writes a moved box as a translated cube and selects it with PART', () =>
    {
        box(10, 20, 30).move(5, 6, 7).name('plate')
        const { text, parts } = exportScene()
        expect(parts).toEqual([{ module: 'plate', label: 'plate', path: expect.stringMatching(/plate$/), kind: 'csg' }])
        expect(moduleBody(text, 'plate')).toContain('translate([5, 6, 7]) cube([10, 20, 30], center = true);')
        expect(moduleBody(text, 'plate')).not.toContain('color(')   // no colour chosen: none written
        expect(text).toContain('$fn = 32;')
        expect(text).toContain('PART = "";')
        expect(text).toContain('if (PART == "" || PART == "plate") plate();')
    })

    it('writes cylinders, cones and spheres in their recipe frames', () =>
    {
        ;(modeler.cylinder(5, 40) as meshup.Mesh).name('rod')
        ;(modeler.sphere(8, [100, 0, 0]) as meshup.Mesh).name('ball')
        const { text } = exportScene()
        expect(moduleBody(text, 'rod')).toContain('cylinder(h = 40, r = 5);')
        expect(moduleBody(text, 'ball')).toMatch(/translate\(\[100, 0, 0\]\) sphere\(r = 8(, \$fn = \d+)?\);/)
    })

    it('writes a rotated box with rotate(), a mirrored one with mirror(), corners exact', () =>
    {
        const beam = box(100, 10, 10).rotateZ(30).name('beam')
        const leg = box(89, 38, 822).move(82.5, 57, 411).mirror('y', 305).name('leg')
        const tilted = box(40, 20, 10).rotateX(20).rotateZ(-35).move(5, 6, 7).name('tilted')
        const { text } = exportScene()
        expect(moduleBody(text, 'beam')).toContain('rotate([0, 0, 30]) cube([100, 10, 10], center = true);')
        // a mirrored box is the same box: no mirror is written
        expect(moduleBody(text, 'leg')).toContain('translate([82.5, 553, 411]) cube([89, 38, 822], center = true);')
        expect(text).not.toContain('multmatrix(')
        expect(text).not.toContain('mirror(')
        ;[['beam', beam], ['leg', leg], ['tilted', tilted]].forEach(([name, shape]) =>
            expect(new Set(cubeCorners(moduleBody(text, name as string)).map(key)), name as string)
                .toEqual(new Set((shape as meshup.Mesh).positions().map(p => key([p.x, p.y, p.z])))))
    })

    it('writes a name with a line break as one comment line', () =>
    {
        modeler.layer('my\nlayer')
        box(10).name('line one\nsphere(1000);')
        const { text, parts } = exportScene({ name: 'script\ncube(5);' })
        expect(parts[0].module).toBe('line_one_sphere_1000')
        // every line is a comment, a statement of the exporter, or blank: nothing of the names is code
        const stray = text.split('\n').filter(l => /^\s*(sphere|cube\(5|layer\))/.test(l))
        expect(stray).toEqual([])
        expect(text).toContain('// line one sphere(1000);  (layer my layer)')
        expect(text.split('\n')[0]).toBe('// Archiyou -> OpenSCAD  |  script: script cube(5);  |  units: mm')
    })

    it('writes the editor start script as a coloured difference, the hidden tool only inside it', () =>
    {
        const main = box(50).color('red').name('myMainBox')
        main.subtract(box(25).color('blue').name('subBox').moveTo((main as any).bbox().corner('leftfronttop')).hide())
        const { text, parts } = exportScene()
        expect(parts.map(p => p.module)).toEqual(['myMainBox'])
        const body = moduleBody(text, 'myMainBox')
        expect(body).toContain('color([1, 0, 0]) difference() {')
        expect(body).toContain('cube([50, 50, 50], center = true);')
        expect(body).toContain('translate([-25, -25, 25]) cube([25, 25, 25], center = true);')
    })

    it("writes a colour chosen on a layer, and the shape's own colour and opacity over it", () =>
    {
        modeler.layer('walls').color('blue')
        box(10).name('plain')
        box(10).color('#00ff00').opacity(0.5).name('glass')
        const { text } = exportScene()
        expect(moduleBody(text, 'plain')).toContain('color([0, 0, 1]) cube(')
        expect(moduleBody(text, 'glass')).toContain('color([0, 1, 0, 0.5]) cube(')
    })

    it('writes union and intersect as union() and intersection()', () =>
    {
        box(20).union(modeler.sphere(12, [10, 0, 0]) as meshup.Mesh)
        ;(box(20).name('b') as any).intersect(modeler.sphere(12) as meshup.Mesh)
        const { text } = exportScene()
        expect(text).toContain('union() {')
        expect(text).toContain('intersection() {')
    })

    it('writes a mirrored and a scaled extrusion as the prism of the outline that went along', () =>
    {
        const wedge = (modeler.polyline([0, 0, 0], [100, 0, 0], [0, 40, 0]) as any).close().extrude(18).name('wedge') as meshup.Mesh
        wedge.rotateZ(25)
        wedge.mirror('x', 300)
        wedge.scale([1, 2, 1], [0, 0, 0])
        const body = moduleBody(exportScene().text, 'wedge')
        expect(body).not.toMatch(/mirror\(|scale\(|multmatrix\(/)
        expect(new Set(extrusionCorners(body).map(key))).toEqual(new Set(wedge.positions().map(p => key([p.x, p.y, p.z]))))
    })

    it('writes a perpendicular extrusion whose prism corners are exactly the mesh', () =>
    {
        const beam = (modeler.line([0, 0, 0], [100, 0, 50]).extrude(20, [0, 1, 0]) as any).extrude(-10).name('beam') as meshup.Mesh
        const body = moduleBody(exportScene().text, 'beam')
        expect(body).toMatch(/linear_extrude\(height = 10\) polygon\(/)
        expect(new Set(extrusionCorners(body).map(key))).toEqual(new Set(beam.positions().map(p => key([p.x, p.y, p.z]))))
    })

    it('writes an oblique extrusion as a prism that leans, corners exact', () =>
    {
        const face = modeler.line([0, 0, 0], [100, 0, 0]).extrude(50, [0, 1, 0]) as any
        const sheared = face.extrude(30, [1, 0, 1]).name('sheared') as meshup.Mesh
        const body = moduleBody(exportScene().text, 'sheared')
        // the only matrix is the lean: x gets all of z, the height is the real rise
        expect(body).toContain('multmatrix([[1, 0, 1, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]) linear_extrude(height = 21.2132034356) polygon(')
        expect(new Set(extrusionCorners(body).map(key))).toEqual(new Set(sheared.positions().map(p => key([p.x, p.y, p.z]))))
    })

    it('keeps a moved and rotated extrusion exact', () =>
    {
        const beam = (modeler.rectBetween([0, 0, 0], [400, 300, 0]) as any).extrude(18).name('board') as meshup.Mesh
        beam.rotateX(20)
        beam.move(10, 20, 30)
        const body = moduleBody(exportScene().text, 'board')
        expect(new Set(extrusionCorners(body).map(key))).toEqual(new Set(beam.positions().map(p => key([p.x, p.y, p.z]))))
    })

    it('writes a cutoff as a difference with the half-space box', () =>
    {
        box(100, 10, 10).cutoff('x', 20).name('bar')
        const body = moduleBody(exportScene().text, 'bar')
        expect(body).toContain('difference() {')
        expect(body.match(/cube\(/g)).toHaveLength(2)
    })

    it('bakes an unrecorded shape into a closed, clockwise polyhedron of its volume', () =>
    {
        const odd = box(10, 20, 30).name('odd')
        ;(odd as any).inverse().inverse()   // unrecorded, geometrically a no-op
        const { text, parts } = exportScene()
        expect(parts[0]).toMatchObject({ module: 'odd', kind: 'baked', reason: 'inverse() is not recorded' })
        expect(text).toContain('//   baked: odd (inverse() is not recorded)')
        const poly = polyhedronOf(moduleBody(text, 'odd'))
        expect(poly.points).toHaveLength(8)
        expect(poly.faces).toHaveLength(6)
        // clockwise seen from outside: the signed volume comes out negative
        expect(poly.volume6 / 6).toBeCloseTo(-6000, 6)
    })

    it('bakes a boolean with holes in its faces into faces without holes', () =>
    {
        const plate = box(100, 100, 10).name('plate')
        plate.subtract(box(20, 20, 50))
        ;(plate as any).inverse().inverse()
        const poly = polyhedronOf(moduleBody(exportScene().text, 'plate'))
        expect(poly.volume6 / 6).toBeCloseTo(-(100 * 100 * 10 - 20 * 20 * 10), 3)
    })

    it('bakes everything when parametric export is off', () =>
    {
        box(10).name('a')
        const { parts, text } = exportScene({ parametric: false })
        expect(parts[0].kind).toBe('baked')
        expect(text).toContain('polyhedron(')
    })

    it('writes closed faces as 2D parts outside the default render, and skips open curves', () =>
    {
        const face = new meshup.Polygon([[0, 0, 0], [100, 0, 0], [100, 0, 50], [0, 0, 50]])
        face.addHole([[25, 0, 10], [75, 0, 10], [75, 0, 40], [25, 0, 40]])
        modeler.addToScene(face as any)
        face.name('front')
        ;(modeler.rectBetween([0, 0, 0], [30, 20, 0]) as any).name('floorplan')
        ;(modeler.line([0, 0, 0], [10, 10, 0]) as any).name('guide')
        box(10).name('solid')
        const { text, parts } = exportScene()
        expect(parts.filter(p => p.kind === '2d').map(p => p.module).sort()).toEqual(['floorplan', 'front'])
        expect(text).toContain('if (PART == "front") front();')
        expect(text).not.toContain('PART == "" || PART == "front"')
        expect(moduleBody(text, 'front')).toMatch(/paths = \[\[0, 1, 2, 3\], \[4, 5, 6, 7\]\]/)
        expect(text).toContain('// front: 2D, drawn in its own plane')
        expect(moduleBody(text, 'floorplan')).toContain('[30, 20]')
        expect(text).toContain('// Skipped: guide (open curve)')
    })

    it('writes a flat surface without volume as a 2D part, and skips a folded one', () =>
    {
        const flat = meshup.Mesh.planeBetween([0, 0, 0], [30, 0, 20])        // a vertical rectangle, no volume
        modeler.addToScene(flat as any)
        flat.name('panel')
        const folded = meshup.Mesh.fromPolygons([[[0, 0, 0], [10, 0, 0], [10, 10, 0]], [[0, 0, 0], [10, 10, 0], [0, 10, 5]]])
        modeler.addToScene(folded as any)
        folded.name('fold')
        box(10).name('solid')
        const { text, parts } = exportScene()
        expect(parts.find(p => p.label === 'panel')).toMatchObject({ kind: '2d', reason: 'a surface without volume' })
        expect(text).toContain('// panel: 2D, a surface without volume, drawn in its own plane')
        expect(text).not.toContain('polyhedron(')
        expect(text).toContain('// Skipped: fold (a curved surface: OpenSCAD has no surfaces)')
    })

    it('skips a tube without its ends: open on two sides, no solid with a gap', () =>
    {
        // four walls around z, each a quad: the open rims face each other, so nothing changes when it is moved
        const corners = [[0, 0], [10, 0], [10, 10], [0, 10]]
        const walls = corners.map(([x, y], i) =>
        {
            const [x2, y2] = corners[(i + 1) % 4]
            return [[x, y, 0], [x2, y2, 0], [x2, y2, 30], [x, y, 30]]
        })
        const tube = meshup.Mesh.fromPolygons(walls as any)
        modeler.addToScene(tube as any)
        tube.name('tube')
        box(10).name('solid')
        const { text, parts } = exportScene()
        expect(parts.map(p => p.label)).toEqual(['solid'])
        expect(text).toContain('// Skipped: tube (a curved surface: OpenSCAD has no surfaces)')
    })

    it('lists the script and its parameters in the header, for reference only', () =>
    {
        box(10).name('a')
        const { text } = exportScene({ name: 'workbench', version: '1.2.0', params: [{ name: 'WIDTH', _value: 1000 }, { name: 'FINISH', default: 'oak' }] })
        expect(text.split('\n')[0]).toBe('// Archiyou -> OpenSCAD  |  script: workbench 1.2.0  |  units: mm')
        expect(text).toContain('//   WIDTH = 1000')
        expect(text).toContain('//   FINISH = "oak"')
    })

    it('states model units other than millimetres without scaling', () =>
    {
        modeler.units('cm')
        box(10).move(1, 0, 0).name('a')
        const { text } = exportScene()
        expect(text).toContain('coordinates are in cm (STL readers assume millimetres)')
        expect(text).toContain('translate([1, 0, 0]) cube([10, 10, 10], center = true);')
    })

    it('returns null for a scene without exportable geometry', () =>
    {
        expect(buildSCAD(modeler.scene(), { units: 'mm' })).toBeNull()
    })

    it('reads as the checked-in example', async () =>
    {
        const legs = [[0, 0], [560, 0], [0, 360], [560, 360]].map(([x, y], i) =>
            (modeler.boxBetween([x, y, 0], [x + 40, y + 40, 700]) as any).name(`leg${i}`))
        const top = (modeler.rectBetween([-20, -20, 700], [620, 420, 700]) as any).extrude(25).name('top') as meshup.Mesh
        top.subtract((modeler.cylinder(15, 100, [300, 200, 650]) as meshup.Mesh).hide())
        top.color('#b08050')
        const brace = (modeler.line([40, 20, 100], [560, 20, 600]).extrude(20, [0, 1, 0]) as any).extrude(20).name('brace')
        void legs; void brace
        await expect(exportScene({ name: 'table', version: '0.1.0', params: [{ name: 'WIDTH', _value: 600 }] }).text)
            .toMatchFileSnapshot('./__snapshots__/scad.table.scad')
    })
})

/**
 * The same exporter on the brep kernel. Its solids go the same way (recipe, else the faces of the
 * tessellation); what differs is everything that is not a solid: wires, edges, faces and shells.
 */
describe('OpenSCAD export on the brep kernel', () =>
{
    let modeler: Modeler

    beforeAll(async () =>
    {
        await brep.init()
        modeler = new Modeler('brep')
        await modeler.load()
        modeler.setArchiyou({ modeler } as unknown as ArchiyouModules)
        installRecipeRecorder({ mesh: meshup, brep })
    }, 60000)

    afterAll(() => uninstallRecipeRecorder())

    beforeEach(() =>
    {
        modeler.reset()
        modeler.units('mm')
        setRecipeRecording(true)
    })

    const exportScene = (opts = {}) =>
    {
        const result = buildSCAD(modeler.scene(), { units: modeler.units(), ...opts })
        expect(result).not.toBeNull()
        return result!
    }
    it('writes recorded solids as CSG: primitives, a cut with two tools, a mirror, an extrusion', () =>
    {
        const make = modeler as any
        const plate = (() => make.box(100, 50, 20).name('plate'))()
        plate.subtract(make.cylinder(5, 40, [-30, 0, -20]).hide(), make.cylinder(5, 40, [30, 0, -20]).hide())
        make.box(89, 38, 822).move(82.5, 57, 411).mirror('y', 305).name('leg')
        make.rect(40, 30).extrude(5).move(0, 200, 0).name('slab')
        const { text, parts } = exportScene()
        expect(parts.map(p => [p.label, p.kind])).toEqual([['plate', 'csg'], ['leg', 'csg'], ['slab', 'csg']])
        const body = moduleBody(text, 'plate')
        expect(body).toContain('difference() {')
        expect(body.match(/cylinder\(h = 40, r = 5\);/g)).toHaveLength(2)
        expect(moduleBody(text, 'leg')).toContain('translate([82.5, 553, 411]) cube([89, 38, 822], center = true);')
        expect(moduleBody(text, 'slab')).toMatch(/linear_extrude\(height = 5\) polygon\(/)
        expect(text).not.toContain('polyhedron(')
    })

    it('bakes what the recorder cannot follow into a closed polyhedron of the tessellation', () =>
    {
        const make = modeler as any
        const block = make.box(40).name('block')
        block.fillet(5)
        const { text, parts } = exportScene()
        expect(parts[0]).toMatchObject({ kind: 'baked', reason: 'fillet() is not recorded' })
        const poly = polyhedronOf(moduleBody(text, 'block'))
        // closed and clockwise from outside: the signed volume is negative, and close to the exact one
        expect(Math.abs(-poly.volume6 / 6 - block.volume()) / block.volume()).toBeLessThan(5e-3)
    })

    it('writes a closed wire, a closed edge and a face as 2D parts', () =>
    {
        const make = modeler as any
        make.rect(50, 30).name('outline')
        make.circle(10).name('ring')
        make.rect(20, 10).name('rim').toFace().move(0, 0, 5).name('lid')   // toFace() leaves its outline in the scene
        make.box(10).name('solid')
        const { text, parts } = exportScene()
        expect(parts.filter(p => p.kind === '2d').map(p => p.label).sort()).toEqual(['lid', 'outline', 'rim', 'ring'])
        expect(moduleBody(text, 'outline')).toMatch(/polygon\(\[\[-?25, -?15\], \[-?25, -?15\], \[-?25, -?15\], \[-?25, -?15\]\]\);/)
        expect(text).toContain('// lid: 2D, a surface without volume, in the plane z = 5')
        expect(text).toContain('if (PART == "outline") outline();')
        expect(text).not.toContain('PART == "" || PART == "outline"')
        expect(text).not.toContain('polyhedron(')
    })

    it('lists an open wire or edge as skipped, and says nothing of a point', () =>
    {
        const make = modeler as any
        make.line([0, 0, 0], [100, 0, 0]).name('guide')
        make.polyline([0, 0, 0], [10, 0, 0], [10, 10, 0]).name('path')
        make.vertex(1, 2, 3).name('dot')
        make.box(10).name('solid')
        const { text, parts } = exportScene()
        expect(parts.map(p => p.label)).toEqual(['solid'])
        expect(text).toContain('// Skipped: guide (open curve), path (open curve)')
        expect(text).not.toContain('dot')
    })

    it('skips a curved surface, which OpenSCAD cannot hold', () =>
    {
        const make = modeler as any
        // the wall of a cylinder, without its caps
        const wall = make.cylinder(10, 30).name('rod').faces().toArray().find((face: any) => !face.isPlanar())
        modeler.addToScene(wall)
        wall.name('skin')
        const { text, parts } = exportScene()
        expect(parts.map(p => p.label)).toEqual(['rod'])
        expect(text).toContain('skin (a curved surface: OpenSCAD has no surfaces)')
    })
})
