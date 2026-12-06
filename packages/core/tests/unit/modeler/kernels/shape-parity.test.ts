/**
 *  Mesh ↔ brep RESULT parity for solids and linear shapes.
 *
 *  parity.test.ts pins the *vocabulary* — that both kernels answer to the same method names.
 *  This file pins the *answers*: build the same shape from the same Modeler call on both
 *  kernels, then apply one operation at a time and, after every single step, measure both
 *  shapes and compare. A script must not silently change meaning when the kernel is switched,
 *  and a chain is the only way to catch an operation that is fine in isolation but leaves the
 *  two kernels drifting apart once something else is stacked on top of it.
 *
 *  How a step is judged
 *  --------------------
 *  See parity-measure.ts for the measurements and the tolerance formula (EXACT for analytic
 *  primitives, TESSELATED for anything through meshup's triangulation, FLOOR for "should be 0").
 *  The same helper drives tests/cadscripts/kernel.parity.test.ts, which does this for every
 *  shape a whole cadscript leaves behind.
 *
 *  A step that blows past ABORT stops the whole chain right there: once the two kernels are
 *  modelling different objects, every later step reports noise, so there is nothing to learn
 *  from continuing.
 *
 *  What is deliberately NOT compared here is inventoried in kernel-divergences.test.ts — the
 *  places where the two kernels genuinely answer differently today. This file routes around
 *  those (explicit rotation pivots, rebinding boolean results, open curves for start/end) so
 *  that a failure here means a NEW drift, not a known one.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { Modeler } from '../../../../src/modeler/Modeler'
import { EXACT, TESSELATED, KernelDivergence, compareOrDiverge, type Family, type CompareOptions } from './parity-measure'

//// ==== COMPARING ==== ////

/**
 *  Compare every metric both kernels could answer. Returns nothing; throws on mismatch —
 *  a KernelDivergence when the gap is gross (ending the chain), a plain assertion otherwise.
 */
function compare(where: string, meshShape: any, brepShape: any, tol: number,
                 family: Family, opts: CompareOptions = {}): void
{
    expect(compareOrDiverge(where, meshShape, brepShape, tol, family, opts), where).toEqual([])
}

//// ==== THE CHAIN RUNNER ==== ////

interface Step
{
    name: string
    /** Applied to the shape of each kernel. Return a shape to rebind (booleans, segment(),
     *  extrude() hand back a NEW shape on brep), or nothing to keep mutating in place. */
    op: (shape: any, modeler: Modeler) => any
    /** Override the tolerance band from this step on (e.g. once a curved cutter is involved). */
    tol?: number
    /** Metric keys to stop comparing from this step on. */
    ignore?: Array<string>
}

interface Chain
{
    family: Family
    make: (m: Modeler) => any
    steps: Array<Step>
    tol?: number
    topology?: boolean
    ends?: boolean
}

/** Build on both kernels, then walk the steps, comparing after each one. */
function runChain(title: string, chain: Chain, modelers: () => { mesh: Modeler, brep: Modeler }): void
{
    it(title, () =>
    {
        const { mesh, brep } = modelers()
        let tol = chain.tol ?? EXACT
        const ignore: Array<string> = []
        const opts = () => ({ topology: chain.topology, ends: chain.ends, ignore })

        let a = chain.make(mesh)
        let b = chain.make(brep)
        compare(`${title} — after make()`, a, b, tol, chain.family, opts())

        chain.steps.forEach((step, i) =>
        {
            if (step.tol !== undefined) { tol = step.tol }
            if (step.ignore) { ignore.push(...step.ignore) }

            const ra = step.op(a, mesh)
            const rb = step.op(b, brep)
            if (ra && typeof ra === 'object') { a = ra }
            if (rb && typeof rb === 'object') { b = rb }

            compare(`${title} — step ${i + 1}/${chain.steps.length} "${step.name}"`,
                a, b, tol, chain.family, opts())
        })
    }, 180_000)
}

//// ==== THE SUITES ==== ////

describe('mesh ↔ brep parity', () =>
{
    let mesh: Modeler
    let brep: Modeler

    // Loading the brep (cadrs) WASM is slow and global — do it once for the file.
    beforeAll(async () =>
    {
        mesh = new Modeler('mesh')
        await mesh.load()
        brep = new Modeler('brep')
        await brep.load()
    }, 120_000)

    const modelers = () => ({ mesh, brep })

    describe('solids (meshup Mesh ↔ brep Solid)', () =>
    {
        /*  Rotations pass an explicit pivot throughout. Both kernels now DEFAULT that pivot to the
            shape's own centre (meshup Curve used to default to the world origin — that divergence
            is fixed and gone), but the two disagree on where the centre of a solid IS: brep reports
            the surface centroid rather than the centre of mass, which is still pinned. An explicit
            pivot keeps that out of the rotation steps, and keeps the solid and linear chains
            reading the same way. Boolean results are rebound (`s = s.union(o)`) because brep's
            union()/intersection() hand back a new Shape instead of mutating — also pinned in
            kernel-divergences.test.ts. */

        runChain('box: move → rotate → scale → mirror → booleans', {
            family: 'solid',
            topology: true,
            make: m => m.box(100, 50, 20),
            steps: [
                { name: 'move(10,20,30)', op: s => s.move(10, 20, 30) },
                { name: 'moveX/Y/Z', op: s => { s.moveX(5); s.moveY(-5); s.moveZ(15) } },
                { name: 'moveTo(0,0,0)', op: s => s.moveTo(0, 0, 0) },
                { name: 'rotateZ(30) about origin', op: s => s.rotateZ(30, [0, 0, 0]) },
                { name: 'rotateX(90) about origin', op: s => s.rotateX(90, [0, 0, 0]) },
                { name: 'rotateY(45) about origin', op: s => s.rotateY(45, [0, 0, 0]) },
                { name: 'scale(2) about origin', op: s => s.scale(2, [0, 0, 0]) },
                { name: 'mirrorX(0)', op: s => s.mirrorX(0) },
                { name: 'moveTo(0,0,0)', op: s => s.moveTo(0, 0, 0) },

                /*  Booleans against boxes only: the result stays all-planar, so even the edge and
                    face counts have to line up. Each cutter leaves the solid in ONE connected
                    piece — a cut that severs it in two throws on brep (pinned as a divergence),
                    and a disjoint union answers with a ShapeCollection rather than a Shape.

                    center() drops out from here on: brep reports the SURFACE centroid rather than
                    the centre of mass, which only starts to show once the solid loses symmetry. */
                {
                    name: 'subtract(box 100³ at +x — takes a bite out of one end)',
                    op: (s, m) => s.subtract(m.box(100, 100, 100).move(150, 0, 0)),
                    // …and the oriented bbox, which is a FITTED box: the two fitters land on
                    // slightly different orientations once the solid stops being a cuboid.
                    ignore: ['center.x', 'center.y', 'center.z',
                             'obbox.extent[0]', 'obbox.extent[1]', 'obbox.extent[2]'],
                },
                { name: 'union(box 80³ at −x)', op: (s, m) => s.union(m.box(80, 80, 80).move(-120, 0, 0)) },
                { name: 'intersection(box 180×180×180)', op: (s, m) => s.intersection(m.box(180, 180, 180)) },
                { name: 'move(40,0,0)', op: s => s.move(40, 0, 0) },
            ],
        }, modelers)

        runChain('boxBetween: two corners → transforms', {
            family: 'solid',
            topology: true,
            make: m => m.boxBetween([0, 0, 0], [120, 60, 40]),
            steps: [
                { name: 'moveTo(0,0,0)', op: s => s.moveTo(0, 0, 0) },
                { name: 'scale(0.5) about origin', op: s => s.scale(0.5, [0, 0, 0]) },
                { name: 'rotateZ(90) about origin', op: s => s.rotateZ(90, [0, 0, 0]) },
                { name: 'mirrorY(10)', op: s => s.mirrorY(10) },
                { name: 'mirrorZ(0)', op: s => s.mirrorZ(0) },
            ],
        }, modelers)

        /*  Curved solids: meshup triangulates, brep keeps the exact surface, so volume and area
            differ by a percent or two by construction. The bounding box, on the other hand, still
            has to be exact — a tessellation may lose volume but it may not overshoot the shape. */
        runChain('cylinder: transforms and a planar cut (tessellated)', {
            family: 'solid',
            tol: TESSELATED,
            make: m => m.cylinder(30, 80),
            steps: [
                { name: 'moveTo(0,0,0)', op: s => s.moveTo(0, 0, 0) },
                { name: 'move(5,5,5)', op: s => s.move(5, 5, 5) },
                { name: 'rotateY(90) about origin', op: s => s.rotateY(90, [0, 0, 0]) },
                { name: 'moveTo(0,0,0)', op: s => s.moveTo(0, 0, 0) },
                {
                    name: 'subtract(box 200×200×100 above z=10)',
                    op: (s, m) => s.subtract(m.box(200, 200, 100).move(0, 0, 60)),
                    ignore: ['center.x', 'center.y', 'center.z'],
                },
                { name: 'scale(2) about origin', op: s => s.scale(2, [0, 0, 0]) },
            ],
        }, modelers)

        runChain('sphere: transforms and a planar cut (tessellated)', {
            family: 'solid',
            tol: TESSELATED,
            make: m => m.sphere(50),
            steps: [
                { name: 'move(10,0,0)', op: s => s.move(10, 0, 0) },
                { name: 'moveTo(0,0,0)', op: s => s.moveTo(0, 0, 0) },
                {
                    name: 'subtract(box 200×200×50 above z=40)',
                    op: (s, m) => s.subtract(m.box(200, 200, 50).move(0, 0, 40)),
                    ignore: ['center.x', 'center.y', 'center.z'],
                },
                { name: 'mirrorZ(0)', op: s => s.mirrorZ(0) },
                { name: 'scale(1.5) about origin', op: s => s.scale(1.5, [0, 0, 0]) },
            ],
        }, modelers)
    })

    describe('linear shapes (meshup Curve ↔ brep Edge/Wire)', () =>
    {
        /*  A closed outline is seamed differently by the two kernels — brep's rect starts at a
            different corner and runs the other way round — so start()/end()/middle() are left out
            (`ends` stays off) and only the whole-shape measurements are compared. */
        runChain('rect outline: move → rotate → scale → mirror → offset', {
            family: 'linear',
            topology: true,      // an all-straight outline: 4 edges and 4 spans on both kernels
            make: m => m.rect(100, 50),
            steps: [
                { name: 'move(10,20,0)', op: s => s.move(10, 20, 0) },
                { name: 'moveTo(0,0,0)', op: s => s.moveTo(0, 0, 0) },
                { name: 'rotateZ(45) about origin', op: s => s.rotateZ(45, [0, 0, 0]) },
                { name: 'rotateX(30) about origin', op: s => s.rotateX(30, [0, 0, 0]) },
                { name: 'scale(2) about origin', op: s => s.scale(2, [0, 0, 0]) },
                { name: 'mirrorX(0)', op: s => s.mirrorX(0) },
                { name: 'moveTo(0,0,0)', op: s => s.moveTo(0, 0, 0) },
                { name: 'offset(10)', op: s => s.offset(10) },
                { name: 'offset(-5)', op: s => s.offset(-5) },
            ],
        }, modelers)

        /*  Open curves keep their start and end, so those are compared too — and they are the
            sharpest test there is that the two kernels ran the same transform in the same order. */
        runChain('polyline: move → rotate → scale → segment', {
            family: 'linear',
            ends: true,
            topology: true,
            make: m => m.polyline([[0, 0, 0], [100, 0, 0], [100, 50, 0], [160, 50, 0]]),
            steps: [
                { name: 'move(0,0,10)', op: s => s.move(0, 0, 10) },
                { name: 'rotateZ(90) about origin', op: s => s.rotateZ(90, [0, 0, 0]) },
                { name: 'rotateY(20) about origin', op: s => s.rotateY(20, [0, 0, 0]) },
                { name: 'scale(2) about origin', op: s => s.scale(2, [0, 0, 0]) },
                { name: 'moveTo(0,0,0)', op: s => s.moveTo(0, 0, 0) },
                { name: 'segment(0) — first edge only', op: s => s.segment(0) },
                { name: 'move(10,10,10)', op: s => s.move(10, 10, 10) },
            ],
        }, modelers)

        /*  Two ordering constraints, both from brep bugs pinned in kernel-divergences.test.ts:
            extend() has to come BEFORE any rotation (brep extends along the underlying curve's
            ORIGINAL direction, ignoring the transform the edge has picked up), and scale() has to
            come LAST (brep's scale() leaves the shape as an untyped TopoDS_Shape, so the next
            curve-specific call throws). */
        runChain('line: an atomic segment through every transform', {
            family: 'linear',
            ends: true,
            topology: true,
            make: m => m.line([0, 0, 0], [100, 0, 0]),
            steps: [
                { name: 'move(0,50,0)', op: s => s.move(0, 50, 0) },
                { name: 'extend(50)', op: s => s.extend(50) },
                { name: 'rotateZ(37) about origin', op: s => s.rotateZ(37, [0, 0, 0]) },
                { name: 'mirrorY(0)', op: s => s.mirrorY(0) },
                { name: 'moveTo(0,0,0)', op: s => s.moveTo(0, 0, 0) },
                { name: 'scale(3) about origin', op: s => s.scale(3, [0, 0, 0]) },
            ],
        }, modelers)

        /*  arc(start, mid, end) is a three-point arc on both kernels now (kernel-divergences
            item 1 retired): the curve passes through mid, so ends, length and bbox line up. */
        runChain('arc: three points → transforms → extend', {
            family: 'linear',
            tol: TESSELATED,
            ends: true,
            make: m => m.arc([0, 0, 0], [50, 20, 0], [100, 0, 0]),
            steps: [
                { name: 'move(10,0,0)', op: s => s.move(10, 0, 0) },
                { name: 'rotateZ(30) about origin', op: s => s.rotateZ(30, [0, 0, 0]) },
                { name: 'mirrorY(0)', op: s => s.mirrorY(0) },
            ],
        }, modelers)

        /*  A circle is one analytic curve on brep and two arc spans on meshup, so `segments`
            drops out — but length and the bounding box are exact on both, and they are what a
            script actually reads. */
        runChain('circle outline: transforms (tessellated bbox)', {
            family: 'linear',
            tol: TESSELATED,
            make: m => m.circle(40),
            steps: [
                { name: 'move(10,0,0)', op: s => s.move(10, 0, 0) },
                { name: 'scale(2) about origin', op: s => s.scale(2, [0, 0, 0]) },
                {
                    name: 'rotateX(90) about origin',
                    op: s => s.rotateX(90, [0, 0, 0]),
                    // meshup's Curve.is2D()/Mesh.is2D() test the bbox extents with `=== 0` instead
                    // of the tolerant Bbox.is2D() sitting right next to them, so the float residue
                    // of rotating a tessellated circle onto the XZ plane reads as 3D.
                    ignore: ['is2D'],
                },
                { name: 'moveTo(0,0,0)', op: s => s.moveTo(0, 0, 0) },
                { name: 'mirrorZ(0)', op: s => s.mirrorZ(0) },
            ],
        }, modelers)
    })

    describe('surfaces (meshup Polygon ↔ brep Face)', () =>
    {
        /*  layflat() turns the face's normal onto +z along the shortest arc and drops it onto
            z = 0 — and leaves the in-plane orientation alone (kernel-divergences item 34: brep used
            to square the face up to the axes as well). The bbox after the drop tells both. */
        runChain('planeBetween: tilt → layflat', {
            family: 'surface' as any,
            make: m => m.planeBetween([0, 0, 0], [100, 0, 50]),
            steps: [
                { name: 'rotateY(20) about origin', op: s => s.rotateY(20, [0, 0, 0]) },
                { name: 'layflat()', op: s => s.layflat() },
                { name: 'move(10,20,0)', op: s => s.move(10, 20, 0) },
            ],
        }, modelers)
    })

    describe('drawings', () =>
    {
        /*  Both kernels draw what the viewer sees (divergence 38, retired in part): a 100 box at
            the origin and a 20 marker at +x, +y and up, and the side of the drawing the marker
            lands on. meshup drew every view but 'front' mirrored before. */
        const markerIn = (modeler: Modeler, draw: (c: any) => any) =>
        {
            const drawing = draw((modeler as any).collection(modeler.box(100), modeler.box(20).move(100, 100, 30)))
            const marker = drawing.toArray().filter((s: any) => Math.max(s.bbox().width(), s.bbox().depth()) <= 21)
            const [c, mc] = [drawing.bbox().center(), (modeler as any).collection(...marker).bbox().center()]
            return [Math.sign(Math.round(mc.x - c.x)), Math.sign(Math.round(mc.y - c.y))]
        }

        it('a floor plan (horizontal section) is seen from above: +x right, +y up', () =>
        {
            const plan = (c: any) => c.section([0, 0, 35])
            expect(markerIn(mesh, plan)).toEqual([1, 1])
            expect(markerIn(brep, plan)).toEqual([1, 1])
        }, 60_000)

        it.each([
            ['front', [1, 1]],   // from -y: +x right, +z up
            ['right', [1, 1]],   // from +x: +y right
            ['back', [-1, 1]],   // from +y: +x left
            ['left', [-1, 1]],   // from -x: +y left
        ])('elevation %s: both kernels draw the view from that side', (view, expected) =>
        {
            const elevation = (c: any) => c.elevation(view)
            expect(markerIn(mesh, elevation)).toEqual(expected)
            expect(markerIn(brep, elevation)).toEqual(expected)
        }, 60_000)
    })

    describe('placing by contact: moveUntil()', () =>
    {
        /*  One implementation for both kernels (meshup's moveUntilTouching, driven by each kernel's
            exact distance): a bar pushed up under a seat tilted 12°, and a bar slid forward against
            a board leaning 26°, land in the same place on both. */
        const seat = (m: Modeler) => (m.boxBetween([-250, 0, -15], [250, 450, 0]) as any).rotateX(-12, [0, 0, 0]).moveZ(400)
        const back = (m: Modeler) => (m.boxBetween([-200, -12, 0], [200, 0, 800]) as any).rotateX(-26, [0, 0, 0]).move(0, 300, 100)

        it('a bar pushed up under a tilted seat stops against its underside', () =>
        {
            const theta = 12 * Math.PI / 180
            const expected = 400 - 15 * Math.cos(theta) - (130 + 15 * Math.sin(theta)) * Math.tan(theta)
            const tops = [mesh, brep].map(m => (m.boxBetween([-280, 100, 0], [280, 130, 30]) as any).moveUntil(seat(m), 'up').bbox().max().z)
            tops.forEach(top => expect(top).toBeCloseTo(expected, 3))
        }, 60_000)

        it('a bar slid forward against a leaning board, and a collection moved down', () =>
        {
            const fronts = [mesh, brep].map(m => (m.boxBetween([-280, 900, 500], [280, 930, 530]) as any).moveUntil(back(m), 'front').bbox().min().y)
            expect(fronts[1]).toBeCloseTo(fronts[0], 3)
            const lows = [mesh, brep].map(m =>
            {
                const floor = m.boxBetween([-500, -500, -10], [500, 500, 0])
                const pair = (m as any).collection(m.boxBetween([0, 0, 300], [100, 100, 400]), m.boxBetween([200, 0, 250], [300, 100, 350]))
                return pair.moveUntil(floor, 'down', 5).bbox().min().z
            })
            lows.forEach(low => expect(low).toBeCloseTo(5, 4))
        }, 60_000)
    })

    describe('filling a span: rowFill()', () =>
    {
        /*  One placement for both kernels (meshup's rowFillOffsets): studs on a 600 grid with a
            closing stud, joists in equal bays up to a wall, and a row along a minus axis. */
        const minAlong = (col: any, axis: 'x' | 'y') => col.toArray().map((s: any) => +s.bbox().min()[axis].toFixed(6))

        it('studs on the grid, joists in equal bays up to a wall, a row along -x', () =>
        {
            [mesh, brep].forEach(m =>
            {
                const studs = (m.boxBetween([0, 0, 0], [38, 140, 2400]) as any).name('stud').rowFill(3000, 600)
                expect(minAlong(studs, 'x')).toEqual([0, 600, 1200, 1800, 2400, 2962])
                expect(studs.toArray().map((s: any) => s.name())).toEqual(['stud1', 'stud2', 'stud3', 'stud4', 'stud5', 'stud6'])

                const wallB = m.boxBetween([0, 2000, 0], [3000, 2140, 300])
                const joists = (m.boxBetween([0, 0, 0], [3000, 50, 200]) as any).rowFill(wallB, 400, 'y', 'even', false)
                expect(minAlong(joists, 'y')).toEqual([0, 390, 780, 1170, 1560])

                const back = (m.boxBetween([-38, 0, 0], [0, 140, 2400]) as any).rowFill(1000, 400, '-x')
                expect(minAlong(back, 'x')).toEqual([-38, -438, -838, -1000])
                expect(() => (m.boxBetween([0, 0, 0], [38, 140, 2400]) as any).rowFill(3000, 20)).toThrow(/overlap/)
            })
        }, 60_000)
    })

    describe('the chain runner itself', () =>
    {
        it('aborts a chain instead of reporting noise once the kernels diverge grossly', () =>
        {
            const a = mesh.box(100, 50, 20)
            const b = brep.box(100, 50, 20).scale(3)     // deliberately not the same shape

            expect(() => compare('deliberate mismatch', a, b, EXACT, 'solid'))
                .toThrow(KernelDivergence)
        })

        it('passes a shape against itself', () =>
        {
            const a = mesh.box(100, 50, 20)
            expect(() => compare('self', a, a, EXACT, 'solid', { topology: true })).not.toThrow()
        })
    })
})
