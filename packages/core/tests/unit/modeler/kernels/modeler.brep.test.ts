/**
 *  Modeler with the BREP (cadrs) kernel.
 *
 *  The same Modeler API, the same scene and the same layer semantics as mesh mode — only the
 *  shapes underneath are cadrs ones. What is asserted here is the wiring: primitives
 *  build, they land in the scene at the active layer, and the app-level methods reach through.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { Modeler } from '../../../../src/modeler/Modeler'

describe('Modeler — brep mode', () =>
{
    let m: Modeler

    // Loading the cadrs WASM is slow and global, so do it once.
    beforeAll(async () => { await new Modeler('brep').load() }, 60000)

    beforeEach(async () =>
    {
        m = new Modeler('brep')
        await m.load()
    })

    it('reports brep as the active kernel', () =>
    {
        expect(m.mode()).toBe('brep')
        expect(m.kernel()).toBeTruthy()
    })

    describe('primitives', () =>
    {
        it('box() builds an OpenCascade Solid with the requested size', () =>
        {
            const box = m.box(10, 20, 30) as any
            expect(box.type).toBe('Solid')
            expect(box.bbox().width()).toBe(10)
            expect(box.bbox().depth()).toBe(20)
            expect(box.bbox().height()).toBe(30)
        })

        it('sphere() and cylinder() build Solids', () =>
        {
            expect((m.sphere(25) as any).type).toBe('Solid')
            expect((m.cylinder(10, 40) as any).type).toBe('Solid')
        })

        it('cone() is brep-only and builds a Solid', () =>
        {
            expect((m.cone(30, 0, 60) as any).type).toBe('Solid')
        })

        it('line() and arc() build Edges', () =>
        {
            expect((m.line([0, 0, 0], [100, 0, 0]) as any).type).toBe('Edge')
            expect((m.arc([0, 0, 0], [50, 20, 0], [100, 0, 0]) as any).type).toBe('Edge')
        })

        it('circle() and rect() build OUTLINES, plane() builds a surface', () =>
        {
            // Same split as the mesh kernel: circle/rect give you the curve, plane the surface
            expect((m.circle(40) as any).type).toBe('Edge')
            expect((m.rect(100, 50) as any).type).toBe('Wire')
            expect((m.plane(100, 50) as any).type).toBe('Face')
        })

        it('helix() and spiral() build Wires', () =>
        {
            expect((m.helix(20, 100, 720) as any).type).toBe('Wire')
            expect((m.spiral(10, 40, 720) as any).type).toBe('Wire')
        })

        it('brep-only primitives refuse to run in mesh mode, with a clear message', () =>
        {
            const mesh = new Modeler('mesh')
            expect(() => mesh.cone()).toThrow(/only available in brep mode/)
            expect(() => mesh.spiral()).toThrow(/only available in brep mode/)
        })
    })

    describe('sweep along a helix', () =>
    {
        const tooth = (mm: Modeler) => (mm as any).polyline([4.1, 0, -0.7], [5, 0, 0], [4.1, 0, 0.7], [4.1, 0, -0.7])
        // Pappus with an axial profile: area 0.63 at radius 4.4, ten turns
        const exact = 0.63 * 2 * Math.PI * 4.4 * 10

        it('with up = the axis gives a valid thread whose profile stays axial', () =>
        {
            const thread = tooth(m).sweep(m.helix(5, 15, 3600), true, false, null, [0, 0, 1]) as any
            expect(thread.type).toBe('Solid')
            expect(thread.valid()).toBe(true)
            expect(thread.volume()).toBeCloseTo(exact, 1)
            expect(thread.bbox().minZ()).toBeCloseTo(-0.7, 3)
            expect(thread.bbox().maxZ()).toBeCloseTo(15.7, 3)
        })

        it('without up the profile stays axial too (OpenCascade twisted it: why up exists)', () =>
        {
            const thread = tooth(m).sweep(m.helix(5, 15, 3600), true, false) as any
            expect(thread.valid()).toBe(true)
            expect(thread.volume()).toBeCloseTo(exact, 1)
        })

        it('alignToPath reaches the sweep', () =>
        {
            const square = (m as any).polyline([10, 10, 0], [12, 10, 0], [12, 12, 0], [10, 12, 0], [10, 10, 0])
            const swept = square.sweep(m.line([0, 0, 0], [0, 0, 5]), true, false, 'center') as any
            expect(swept.bbox().center().distance([0, 0, 2.5])).toBeLessThan(1e-6)
        })

        it('starts and ends where the mesh helix does, about any axis and on a cone', () =>
        {
            const mesh = new Modeler('mesh')
            const cases: Array<[number, number, number, number[], number[], boolean, number?]> = [
                [5, 15, 3600, [0, 0, 0], [0, 0, 1], false],
                [2, 4, 270, [1, 1, 1], [1, 0, 0], false],
                [3, 6, 450, [0, 0, 0], [1, 2, 3], true],
                [5, 15, 720, [0, 0, 0], [0, 0, 1], false, 10],
            ]
            cases.forEach(c =>
            {
                const b = (m.helix as any)(...c)
                const h = (mesh.helix as any)(...c)
                expect(b.start().distance(h.start().toArray())).toBeLessThan(1e-6)
                expect(b.end().distance(h.end().toArray())).toBeLessThan(1e-6)
            })
        })
    })

    describe('scene', () =>
    {
        it('adopts every primitive into the scene', () =>
        {
            expect(m.all().length).toBe(0)
            m.box(10)
            m.sphere(10)
            expect(m.all().length).toBe(2)
        })

        it('puts shapes on the active layer', () =>
        {
            m.layer('parts')
            const box = m.box(10) as any
            expect(box.node()).not.toBeNull()
            expect(box.node().parent().name).toBe('parts')
        })

        it('exposes the scene graph the navigator reads', () =>
        {
            m.layer('frame')
            m.box(10)
            const graph = m.toGraph()
            expect(JSON.stringify(graph)).toContain('frame')
        })

        it('boolean results replace the operand in the scene', () =>
        {
            const box = m.box(100) as any
            const cutter = m.sphere(60) as any
            expect(m.all().length).toBe(2)

            const result = box.subtracted(cutter)
            expect(result).toBeTruthy()
            // subtracted() is @sceneAdd: the result joins the scene
            expect(m.all().length).toBeGreaterThan(2)
        })

        it('intersection() adds its result to the scene, like intersections()', () =>
        {
            const l1 = m.line([0,0,0],[100,0,0]) as any
            const l2 = m.line([50,-50,0],[50,50,0]) as any
            const before = m.all().length

            const v = l1.intersection(l2)
            expect(v).toBeTruthy()
            expect(v.type).toBe('Vertex')
            // the intersection Vertex is a new Shape in the scene; both operands stay
            expect(m.all().toArray()).toContain(v)
            expect(m.all().length).toBe(before + 1)
            expect(m.all().toArray()).toContain(l1)
        })

        it('an intersection() result carries the modeler, so addToScene() works on it', () =>
        {
            const l1 = m.line([0,0,0],[100,0,0]) as any
            const l2 = m.line([50,-50,0],[50,50,0]) as any

            const v = l1.intersection(l2)
            expect(v._modeler).toBe(m)

            m.layer('connectors')
            v.addToScene() // re-adding moves it to the active layer, it does not duplicate
            const n = m.all().toArray().filter((s:any) => s === v).length
            expect(n).toBe(1)
            expect(v._node.parent().name).toBe('connectors')
        })
    })

    describe('app methods', () =>
    {
        it('are patched onto brep Shapes once the kernel loads', () =>
        {
            const box = m.box(10) as any
            expect(box.mode).toBe('brep')
            expect(typeof box.dim).toBe('function')
            expect(typeof box.material).toBe('function')
            expect(typeof box.onClick).toBe('function')
        })

        it('styling goes through the shared Style model', () =>
        {
            const box = m.box(10) as any
            box.color('blue')
            expect(box.getColor()).toBe(255)
        })
    })

    it('sketch() draws with the mesh kernel Sketch in both modes', () =>
    {
        // brep/Sketch.ts was dropped; the drawing happens in meshup.Sketch …
        const sketch = m.sketch('xy')
        expect(sketch).toBeTruthy()
        expect(sketch.constructor.name).toBe('Sketch')
    })

    /*  The contracts a script relies on when it is switched from mesh to brep. Each of these
        used to be a pinned divergence (kernel-divergences.test.ts) and was found by running the
        cadscripts on both kernels (tests/execution/kernel.parity.test.ts). */
    describe('mesh-kernel contracts on brep shapes', () =>
    {
        it('… but what a sketch hands back in brep mode is brep geometry', () =>
        {
            const outline = m.sketch('xy').moveTo(0, 0).lineTo(100, 0).lineTo(100, 50).end() as any
            expect(['Edge', 'Wire']).toContain(outline.type)
            expect(outline.bbox().width()).toBeCloseTo(100, 3)
            expect(outline.bbox().depth()).toBeCloseTo(50, 3)
            expect(outline.length()).toBeCloseTo(150, 3)

            // and it is usable against the rest of the brep model
            const cutter = m.line([50, -10, 0], [50, 100, 0]) as any
            expect(() => outline.intersects(cutter)).not.toThrow()
        })

        it('collection(a, b) holds brep shapes passed one by one, and copy() keeps them', () =>
        {
            const a = m.box(10) as any
            const b = (m.box(20) as any).move(50)
            const c = m.collection(a, b)
            expect(c.length).toBe(2)
            expect(c.copy().length).toBe(2)
            expect(m.all().length).toBe(4)     // the two copies joined the scene
        })

        it('mirror(direction, position) reads its arguments like the mesh kernel', () =>
        {
            const box = () => (m.box(100, 50, 20) as any).move(100, 0, 0)

            // an axis and a coordinate
            expect(box().mirror('x', 0).bbox().center().x).toBeCloseTo(-100, 3)
            // a normal vector and a point on the plane
            expect(box().mirror([1, 0, 0], [0, 0, 0]).bbox().center().x).toBeCloseTo(-100, 3)
            // a non-unit vector alone: the plane sits at its end point (mirror([250]) ⇒ x = 250)
            expect(box().mirror([250]).bbox().center().x).toBeCloseTo(400, 3)
            // no position: the shape's own centre, so it stays put
            expect(box().mirror('y').bbox().center().x).toBeCloseTo(100, 3)
        })

        it('mirror() works in place, also on a collection', () =>
        {
            const box = (m.box(100, 50, 20) as any).move(100, 0, 0)
            expect(box.mirror([250])).toBe(box)
            expect(box.bbox().center().x).toBeCloseTo(400, 3)

            // the plane of the arguments, not one through the collection's centre
            const pair = m.collection((m.box(10) as any).move(5, 0, 0), (m.box(10) as any).move(55, 0, 0)) as any
            const copied = pair.copy().mirror([100])
            expect(copied.toArray().map((s: any) => Math.round(s.bbox().center().x))).toEqual([195, 145])
            expect(pair.toArray().map((s: any) => Math.round(s.bbox().center().x))).toEqual([5, 55])
            // no position: about the centre of the collection, so it keeps its place
            expect(pair.mirror('x').bbox().center().x).toBeCloseTo(30, 3)
        })

        it('Vector.rotate(axis, angle) takes the axis first, like the mesh kernel', () =>
        {
            const v = m.vector(1, 0, 0) as any
            v.rotate([0, 0, 1], 90)
            expect(v.x).toBeCloseTo(0, 6)
            expect(v.y).toBeCloseTo(1, 6)
            expect((m.vector(1, 0, 0) as any).rotated([0, 1, 0], -90).z).toBeCloseTo(1, 6)
        })

        it('toMesh() is a no-op on brep shapes, so `.toMesh().edges()` scripts run', () =>
        {
            const face = m.plane(100, 50) as any
            expect(face.toMesh()).toBe(face)
            expect(face.toMesh().edges().length).toBe(4)
            expect(m.collection(face).toMesh().length).toBe(1)
        })

        it('row(), grid() and array() name their copies like the mesh kernel', () =>
        {
            const names = (col: any) => col.toArray().map((s: any) => s.name())
            expect(names((m.box(10) as any).name('stud').row(3, 5))).toEqual(['stud1', 'stud2', 'stud3'])
            expect(names((m.box(10) as any).name('post').grid(2, 2, 1, 5))).toEqual(['post11', 'post21', 'post12', 'post22'])
            expect(names((m.box(10) as any).name('tile').array([2, 1, 1]))).toEqual(['tile11', 'tile21'])
            // array() without offsets places the copies side by side, as meshup does
            expect((m.box(10) as any).array([2, 1, 1]).bbox().width()).toBeCloseTo(20, 3)
        })

        it('a collection selects across its members as a whole, like the mesh kernel', () =>
        {
            const edges = (m.plane(100, 50) as any).edges()
            const left = edges.select('E||left')
            expect(left.type).toBe('Edge')                       // one hit → the shape itself
            expect(left.bbox().max().x).toBeCloseTo(-50, 3)      // the left-most OF THE FOUR
            expect(edges.select('E||left and E||right').length).toBe(2)
            // meshup collections holding brep shapes answer the same way
            expect((m.collection(edges) as any).select('E||left').type).toBe('Edge')
        })

        it('extrudes a straight edge into the coordinate plane the mesh kernel picks, facing the same way', () =>
        {
            // a vertical line: the XZ plane (y normal), not +x
            const face = (m.line([600, 0, 0], [600, 0, 650]) as any).extrude(50)
            expect(face.bbox().max().y).toBeCloseTo(50, 3)
            expect(face.bbox().width()).toBeCloseTo(0, 3)
            // its normal is (edge direction × extrusion) = −x, so the next default extrude goes −x
            expect(face.normal().x).toBeCloseTo(-1, 6)
            const solid = face.extrude(25)
            expect(solid.bbox().min().x).toBeCloseTo(575, 3)
            expect(solid.bbox().max().x).toBeCloseTo(600, 3)
            // a horizontal line in the XY plane goes up
            expect((m.line([0, 0, 0], [100, 0, 0]) as any).extrude(50).bbox().max().z).toBeCloseTo(50, 3)
        })

        it('an operation that rebuilds the shape keeps its name in the scene', () =>
        {
            const box = (m.box(100, 50, 20) as any).name('crate')
            box.mirror([250])
            expect(box.name()).toBe('crate')
            const paths = m.scene().descendants().filter((n: any) => n.shape()).map((n: any) => decodeURIComponent(n.path()))
            expect(paths).toContain('Scene/crate')
        })

        it('union() makes the receiver the union and returns it, like subtract() and the mesh kernel', () =>
        {
            const a = m.box(100) as any
            const returned = a.union((m.box(60) as any).move(30, 0, 0))
            expect(returned).toBe(a)
            expect(a.volume()).toBeCloseTo(1036000, 0)
            // a collection fuses into one Shape and hands it back
            const fused = (m.collection(m.box(100), (m.box(60) as any).move(30, 0, 0)) as any).union()
            expect(fused.type).toBe('Solid')
            expect(fused.volume()).toBeCloseTo(1036000, 0)
        })

        it('a collection\'s union() puts the fused Shape in the scene in place of its Shapes, as the mesh kernel', () =>
        {
            const a = m.box(100) as any
            const b = (m.box(60) as any).move(30, 0, 0)
            const inScene = (s: any) => m.scene().descendants().some((n: any) => n.shape() === s)
            const fused = (m.collection(a, b) as any).union()
            expect([inScene(fused), inScene(a), inScene(b)]).toEqual([true, false, false])
            expect(a.volume()).toBeCloseTo(1000000, 0) // the Shapes themselves are left as they were
            // hidden parts, as `.hide().union()` in a script: the fused Shape still shows up
            const parts = (m.collection(m.box(10), (m.box(10) as any).move(5, 0, 0)) as any).hide()
            expect(inScene(parts.union())).toBe(true)
        })

        it('scale() keeps the shape its specific type', () =>
        {
            const line = m.line([0, 0, 0], [100, 0, 0]) as any
            line.scale(3)
            expect(line.length()).toBeCloseTo(300, 3)
            expect(line.edgeType()).toBe('Line')
        })

        it('extend() follows the edge as it lies now, not as it was built', () =>
        {
            const line = (m.line([0, 0, 0], [100, 0, 0]) as any).rotateZ(37, [0, 0, 0])
            line.extend(50)
            expect(line.length()).toBeCloseTo(150, 2)      // brep rounds coordinates to 3 decimals
            expect(line.bbox().width()).toBeCloseTo(119.795, 2)
            expect(line.bbox().depth()).toBeCloseTo(90.272, 2)
        })

        it('Solid.center() is the centre of mass', () =>
        {
            const s = m.box(100) as any
            s.subtract((m.box(60) as any).move(30, 0, 0))
            expect(s.center().x).toBeCloseTo(-5.4878, 3)   // −(25·180000)/820000
        })

        it('a closed outline extrudes into a capped solid, +z like the mesh kernel', () =>
        {
            const solid = (m.rect(100, 50) as any).extrude(50)
            expect(solid.type).toBe('Solid')
            expect(solid.volume()).toBeCloseTo(250000, 0)
            expect(solid.bbox().min().z).toBeCloseTo(0, 3)
            expect(solid.bbox().max().z).toBeCloseTo(50, 3)
        })

        it('a closed outline answers normal() toward the positive axis, the way extrude() goes', () =>
        {
            /*  ur_house_sketch centres its wall cutters with extrude(1000).move(normal().reverse()
                .scale(500)): a rect drawn from +y to −y answered −x, the cutter went +x, and the
                holes in two of the four walls landed a metre outside them */
            const [right, back] = [[[4000, 1000, 0], [4000, 2000, 1000]], [[3000, 5000, 0], [2000, 5000, 1000]]]
                .map(([from, to]) => m.rectBetween(from, to) as any)
            const axis = (v: any) => v.toArray().map((c: number) => Math.round(c) + 0)
            expect(axis(right.normal())).toEqual([1, 0, 0])
            expect(axis(back.normal())).toEqual([0, 1, 0])
            expect(right.copy().extrude(1000).bbox().min().x).toBeCloseTo(4000, 3)
        })

        it('Vector.rotationBetween() and Bbox.containsBbox() answer like the mesh kernel', () =>
        {
            const q = (m.vector(1, 0, 0) as any).rotationBetween([0, 1, 0])
            expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 6)
            const turned = (m.box(100, 10, 10) as any).rotateQuaternion(q)
            expect(turned.bbox().depth()).toBeCloseTo(100, 3)
            const big = (m.box(100) as any).bbox(), small = (m.box(10) as any).bbox()
            expect(big.containsBbox(small)).toBe(true)
            expect(small.containsBbox(big)).toBe(false)
            expect(big.contains(small)).toBe(true)
        })

        it('cutoffBy() reads a straight line through a face as a full cut, like the mesh kernel', () =>
        {
            // the line's ends sit ON the boundary (mid-left to mid-bottom): a chord, not a spike
            const face = m.planeBetween([0, 0, 0], [100, 50, 0]) as any
            face.cutoffBy(m.line([0, 25, 0], [50, 0, 0]))
            expect(face.area()).toBeCloseTo(5000 - 625, 1)   // the corner triangle is gone
            expect(face.bbox().width()).toBeCloseTo(100, 3)
        })

        it('layflat() turns the face normal onto +z along the shortest arc and keeps the in-plane orientation', () =>
        {
            const face = (m.planeBetween([0, 0, 0], [100, 0, 50]) as any).rotateY(20, [0, 0, 0])
            face.layflat()
            expect(face.bbox().minZ()).toBeCloseTo(0, 6)
            expect(face.bbox().height()).toBeCloseTo(0, 6)
            // tilted in its own plane by 20°, so NOT squared to 100 × 50
            expect(face.bbox().width()).toBeCloseTo(111.07, 1)
            expect(face.bbox().depth()).toBeCloseTo(81.19, 1)
        })

        it('pointAt()/middle() walk by arc length, like the mesh kernel', () =>
        {
            // 100 + 50 + 60 = 210 long: halfway is 105 along, i.e. 5 up the second segment
            const pl = m.polyline([[0, 0, 0], [100, 0, 0], [100, 50, 0], [160, 50, 0]]) as any
            expect(pl.middle().x).toBeCloseTo(100, 2)
            expect(pl.middle().y).toBeCloseTo(5, 2)
            expect(pl.pointAt(0.25).x).toBeCloseTo(52.5, 2)
        })

        it('a closed outline ends where it starts, and encloses an area', () =>
        {
            const rect = m.rect(100, 50) as any
            expect(rect.start().toArray()).toEqual(rect.end().toArray())
            expect(rect.area()).toBeCloseTo(5000, 3)
            expect((m.circle(40) as any).area()).toBeCloseTo(Math.PI * 1600, 0)
            expect((m.line([0, 0, 0], [10, 0, 0]) as any).area()).toBeUndefined()
        })

        it('subtract() that severs the solid keeps both pieces, like a mesh does', () =>
        {
            const s = m.box(100, 50, 20) as any
            s.subtract(m.box(60, 60, 40))            // wider and taller: cuts it clean in two
            expect(s.volume()).toBeCloseTo(40000, 0) // 100·50·20 − 60·50·20
            expect(s.bbox().width()).toBeCloseTo(100, 3)
            expect(s.solids().length).toBe(2)
        })

        it('bbox() is exact, before and after the shape has been meshed for export', () =>
        {
            const line = m.line([0, 0, 0], [100, 0, 0]) as any
            expect(line.bbox().depth()).toBe(0)
            line.toMeshShape?.({ linearDeflection: 0.1, angularDeflection: 0.5, tolerance: 1e-6, edgeMinimalPoints: 2, edgeMinimalLength: 1e-3 })
            expect(line.bbox().depth()).toBe(0)
            expect(line.bbox().width()).toBe(100)
        })
    })

    describe('projections of a collection, with the API of meshup', () =>
    {
        // The Edges a group of a drawing draws: lines come joined end to end into Wires, as the
        // mesh kernel's polylines, so a square is one closed Wire of four Edges
        const edgesIn = (c:any, group:string) => c.group(group)?.toArray().reduce((n:number, s:any) => n + ((s.type === 'Wire') ? s.edges().length : 1), 0) ?? 0
        const twoBoxes = () => m.collection(m.box(10, 10, 10), m.box(10, 10, 10).move(20, 5, 0)) as any
        // the second box half behind the first: its edges behind the first are hidden. (An edge
        // right behind a visible one is not drawn again as hidden.)
        const boxBehindBox = () => m.collection(m.box(10, 10, 10), m.box(10, 10, 10).move(3, 20, 3)) as any

        it('elevation(from, options) gives the visible edges, and the hidden ones when asked', () =>
        {
            const plain = twoBoxes().elevation('front')
            expect(edgesIn(plain, 'visible')).toBeGreaterThan(0)
            expect(plain.group('hidden')).toBeFalsy()
            expect(edgesIn(boxBehindBox().elevation('front', { hiddenLines: true }), 'hidden')).toBeGreaterThan(0)
            expect(boxBehindBox().elevation('front').group('hidden')).toBeFalsy()
        })

        it('project(from, options) draws every edge, with nothing hidden', () =>
        {
            const projected = twoBoxes().project('left')
            expect(projected.group('hidden')).toBeFalsy()
            expect(projected.length).toBe(twoBoxes().elevation('left', { hiddenLines: true }).length)
            expect(projected.length).toBeGreaterThan(twoBoxes().elevation('left').length)
        })

        it('takes meshup plane names and a direction', () =>
        {
            expect(edgesIn(twoBoxes().elevation('xy'), 'visible')).toBe(edgesIn(twoBoxes().elevation('top'), 'visible'))
            expect(edgesIn(twoBoxes().elevation([1, -1, 0]), 'visible')).toBeGreaterThan(0)
        })

        it('isometry(cam, options) draws the brep shapes, the hidden ones when asked', () =>
        {
            expect(twoBoxes().iso([-1, -1, 1]).length).toBeGreaterThan(0)
            expect(edgesIn(twoBoxes().iso([-1, -1, 1], { hiddenLines: true }), 'hidden')).toBeGreaterThan(0)
        })

        it('refuses the earlier call forms, on a collection and on a single shape', () =>
        {
            expect(() => twoBoxes().elevation('front', true)).toThrow(/\{ hiddenLines: true \}/)
            expect(() => twoBoxes().project('front', true)).toThrow(/options object/)
            expect(() => twoBoxes().iso([-1, -1, 1], true)).toThrow(/options object/)
            expect(() => (m.box(10, 10, 10) as any).elevation('front', true)).toThrow(/options object/)
            expect(() => (m.box(10, 10, 10) as any).iso([-1, -1, 1], 'exact')).toThrow(/\{ method: 'exact' \}/)
        })

        it('toScreen(point) says where a point lands in a projection, also after a move', () =>
        {
            const block = () => m.collection(m.boxBetween([10, 20, 30], [50, 40, 90])) as any
            const drawn = (d:any) => d.toArray().flatMap((e:any) => e.points().map((p:any) => [p.x, p.y]))
            const lands = (d:any, point:Array<number>) =>
            {
                const at = d.toScreen(point)
                // points() rounds to 3 decimals
                return drawn(d).some(([x, y]:Array<number>) => Math.hypot(x - at.x, y - at.y) < 1e-2)
            }
            const drawings = [
                block().elevation('front'), block().elevation('right'), block().elevation([1, -1, 0]),
                block().iso([-1, -1, 1]), block().elevation('back').move(300, -200, 0),
            ]
            drawings.forEach((d, i) =>
            {
                expect(lands(d, [10, 20, 30]), `drawing ${i}`).toBe(true)
                expect(lands(d, [50, 40, 90]), `drawing ${i}`).toBe(true)
            })
            // a section: the corners of the cut
            const plan = block().section([0, 0, 60]).move(100, -50, 0)
            expect(lands(plan, [10, 20, 60])).toBe(true)
            expect(lands(plan, [50, 40, 60])).toBe(true)
            expect(lands(block().section([0, 30, 0], 'front'), [10, 30, 90])).toBe(true)

            expect(block().toScreen([0, 0, 0])).toBeNull() // not a projection
            expect(plan.groupNames()).toEqual(expect.arrayContaining(['cut', 'visible']))
        })

        it('a rect() outline is a Rect, like on the mesh kernel, and still selects as PlanarClosed', () =>
        {
            const r = m.rect(200, 100) as any
            expect(r.subtype()).toBe('Rect')
            expect(m.rectBetween([0, 0, 0], [100, 0, 50]).subtype()).toBe('Rect')
            expect((m.polyline([0, 0], [100, 0], [150, 80], [0, 80], [0, 0]) as any).subtype()).toBe('PlanarClosed')
            const outlines = () => new (m as any).classes.ShapeCollection(r, m.rect(10, 10).moveZ(50))
            expect(r._selectorOfsubtype(outlines(), 'PlanarClosed').length).toBe(2)
            expect(r._selectorOfsubtype(outlines(), 'Rect').length).toBe(2)
        })

        it('elevation(from, options) and isometry(cam, options) on a single shape', () =>
        {
            const box = () => m.box(10, 10, 10) as any
            expect(edgesIn(box().elevation('front', { hiddenLines: true }), 'visible')).toBeGreaterThan(0)
            expect(box().isometry([-1, -1, 1]).length).toBeGreaterThan(0)
        })

        describe('section(pivot, normal, options)', () =>
        {
            // A 10 box at the origin and a small marker box toward +x, +y and up
            const boxAndMarker = () => m.collection(m.box(10, 10, 10), m.box(2, 2, 2).move(10, 10, 3)) as any
            /** Where the marker lands in a drawing, as signs of x and y from the drawing's centre */
            const markerIn = (drawing:any) =>
            {
                const marker = drawing.toArray().filter((e:any) => Math.max(e.bbox().width(), e.bbox().depth()) <= 2)
                const [c, mc] = [drawing.bbox().center(), m.collection(...marker).bbox().center()]
                return [Math.sign(Math.round(mc.x - c.x)), Math.sign(Math.round(mc.y - c.y))]
            }

            it('draws the cut and what lies beyond it, flat on XY: a plan seen from above', () =>
            {
                const plan = boxAndMarker().section([0, 0, 3])
                expect(edgesIn(plan, 'cut')).toBe(8) // a square through each box
                expect(edgesIn(plan, 'visible')).toBeGreaterThan(0)
                expect(plan.group('hidden')).toBeFalsy()
                expect(plan.bbox().height()).toBe(0)
                expect(markerIn(plan)).toEqual([1, 1])
            })

            it('takes a side as the normal, with world up as screen up', () =>
            {
                expect(markerIn(boxAndMarker().section([0, 0, 0], 'front'))).toEqual([1, 1]) // +x right, +z up
                expect(markerIn(boxAndMarker().section([0, 0, 0], 'left'))).toEqual([-1, 1]) // from -x: +y is to the left
                expect(edgesIn(boxAndMarker().section([0, 0, 3], 'xy'), 'cut')).toBe(8)
            })

            it('draws only what lies beyond the cut, and the hidden lines when asked', () =>
            {
                const below = boxAndMarker().section([0, 0, 6]) // all of it beyond the cut: drawn, not cut
                expect(edgesIn(below, 'cut')).toBe(0)
                expect(below.length).toBeGreaterThan(0)
                expect(boxAndMarker().section([0, 0, -6]).length).toBe(0) // all of it in front of the cut
                // a small box under the big one is hidden by it, seen from above
                const boxOverBox = m.collection(m.box(10, 10, 10), m.box(4, 4, 2).move(0, 0, -8)) as any
                expect(edgesIn(boxOverBox.section([0, 0, 3], 'top', { hiddenLines: true }), 'hidden')).toBeGreaterThan(0)
            })

            it('of everything lands in a section layer, leaving the lines of other drawings out', () =>
            {
                m.box(10, 10, 10)
                m.all().elevation('front') // lines lying flat at z = 0, below the cut
                const plan = m.all().section([0, 0, 3]) as any
                expect(edgesIn(plan, 'cut')).toBe(4)
                expect(plan.length).toBe(2) // the cut square, and the box's top face seen beyond it: a closed Wire each
                expect(plan.first().node().parent().name).toBe('section')
            })

            it('on a single shape, and refuses an invalid plane', () =>
            {
                expect(edgesIn((m.box(10, 10, 10) as any).section([0, 0, 0]), 'cut')).toBe(4)
                expect(() => boxAndMarker().section([0, 0, 0], 'sideways')).toThrow(/Invalid plane/)
                expect(() => boxAndMarker().section([0, 0, 0], 'top', true)).toThrow(/options object/)
            })
        })
    })
})
