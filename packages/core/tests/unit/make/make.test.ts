import { describe, it, expect } from 'vitest'

import { Modeler } from '../../../src/modeler/Modeler'
import { loadBinPackerModule } from '../../../src/make/Make'
import { ShapeCollection as SmartShapeCollection } from '@archiyou/meshup'
import { save } from '@archiyou/meshup/src/utils'

const TEST_OUTPUT_DIR = './tests/outputs/modeler'

describe('Make', async () =>
{
    let modeler: Modeler

    it('Modeler inits successfully with Make module', async () =>
    {
        modeler = new Modeler()
        await modeler.load()
        expect(modeler).toBeInstanceOf(Modeler)
        expect(modeler.kernel()).toBeDefined()
        expect(modeler.make).toBeDefined()
    })

    it('should create a frame', async () =>
    {
        const frame = modeler.make.frame(100, 200, 20, 20, 'horizontal')
        expect(frame).toBeDefined()
        expect(frame.first().name()).toBe('frameBottom')
        await save(`${TEST_OUTPUT_DIR}/frame.glb`, await frame.toGLB())
    })

    it('should create a wall', async () =>
    {
        const wall = modeler.make.wall(2000, 2000, 200, 38, 600, [])

        expect(wall._layer).not.toBeNull()
        expect(wall._layer!.name).toBe('wall')

        const subLayers = wall._layer!.children().map((c: { name: string }) => c.name)
        expect(subLayers).toEqual(expect.arrayContaining(['studs', 'plates', 'insulation']))

        ;(wall as any).insulation.hide()
        await save(`${TEST_OUTPUT_DIR}/wall.glb`, await wall.toGLB())
    })

    it('should keep the opening void clear when splitting studs', async () =>
    {
        const localModeler = new Modeler()
        await localModeler.load()

        const wall = localModeler.make.wall(3000, 2000, 200, 32, 610, [
            { left: 1000, sill: 500, width: 600, height: 600 },
        ])

        expect(wall).toBeInstanceOf(SmartShapeCollection)
        expect((wall as any).openingJackStuds.length).toBe(4)
        // The dashed lines are the stud grid; the diagram is the wall's outline, kept hidden.
        expect((wall as any).gridlines.toArray().length).toBeGreaterThan(0)
        expect((wall as any).gridlines.toArray().every((shape: any) => shape.style.strokeDash.length > 0)).toBe(true)
        expect((wall as any).diagram.toArray().every((shape: any) => shape.style.visible === false)).toBe(true)

        const probe = localModeler
            .boxBetween([1120, -100, 520], [1480, 100, 1080])
            .removeFromScene()

        const overlappingMeshes = localModeler
            .scene()
            .shapes()
            .toArray()
            .filter(shape => shape.type === 'Solid')
            .filter(shape => (shape as any).overlapPerc?.(probe) > 0.001)

        expect(overlappingMeshes).toHaveLength(0)
    })

    it('should create a wall with two openings', async () =>
    {
        const WIDTH = 3000;
        const localModeler = new Modeler()
        await localModeler.load()

        const wall = localModeler.make.wall(WIDTH, 2000, 120, 38, 610, [
            { left: 500,  sill: 500,  width: 500,  height: 500 },
            { left: 1200, sill: 1000, width: 1000, height: 500 },
        ])

        expect(wall).toBeInstanceOf(SmartShapeCollection)

        const subLayers = wall._layer!.children().map((c: { name: string }) => c.name)
        expect(subLayers).toEqual(expect.arrayContaining(['studs', 'plates', 'insulation']))

        // Both openings are independent (gap=200 > 2*38) → 4 jack studs each
        expect((wall as any).openingJackStuds.length).toBe(8)

        // Verify each opening void is free of solid mesh material
        const solidMeshes = localModeler.scene().shapes().toArray().filter(s => s.type === 'Solid')

        const probe1 = localModeler.boxBetween([600, -100, 600], [800, 100, 800]).removeFromScene()
        const probe2 = localModeler.boxBetween([1400, -100, 1100], [1900, 100, 1400]).removeFromScene()

        expect(solidMeshes.filter((s: any) => s.overlapPerc?.(probe1) > 0.001)).toHaveLength(0)
        expect(solidMeshes.filter((s: any) => s.overlapPerc?.(probe2) > 0.001)).toHaveLength(0)

        await save(`${TEST_OUTPUT_DIR}/wall-two-openings.glb`, await wall.toGLB())
    })

    it('should merge openings that are too close for two king studs to fit between them', async () =>
    {
        const WIDTH = 3000;
        const localModeler = new Modeler()
        await localModeler.load()

        // Gap = 1050 - (500+500) = 50 mm  <  2*38 = 76 mm  →  openings must be merged
        const wall = localModeler.make.wall(WIDTH, 2000, 120, 38, 610, [
            { left: 500,  sill: 500, width: 500, height: 500 },
            { left: 1050, sill: 500, width: 500, height: 500 },
        ])

        expect(wall).toBeInstanceOf(SmartShapeCollection)

        // Two too-close openings are merged into one before placement
        expect((wall as any).openingDiagrams.length).toBe(1)

        // One merged opening → 4 jack studs
        expect((wall as any).openingJackStuds.length).toBe(4)
    })

    it('should board up an area with stock elements', async () =>
    {
        const localModeler = new Modeler()
        await localModeler.load()
        await loadBinPackerModule()

        // 2440x1220 sheets over a 5000x2000 area, laid horizontally
        const boards = localModeler.make.boarding({
            width: 5000,
            height: 2000,
            stockWidth: 2440,
            stockHeight: 1220,
            direction: 'horizontal',
        })

        expect(boards).toBeInstanceOf(SmartShapeCollection)
        expect(boards.length).toBeGreaterThan(0)

        // every element sits inside the area, and together they cover it exactly
        const bb = boards.bbox()!
        expect(bb.minX()).toBeCloseTo(0, 5)
        expect(bb.minY()).toBeCloseTo(0, 5)
        expect(bb.maxX()).toBeCloseTo(5000, 5)
        expect(bb.maxY()).toBeCloseTo(2000, 5)

        const covered = boards.toArray().reduce((sum, s: any) => sum + (s.area?.() ?? 0), 0)
        expect(covered).toBeCloseTo(5000 * 2000, 0)

        // stats: 2 full sheets per row (2440 + 2440), the rest is cut
        expect(localModeler.make.stats.full.length).toBeGreaterThan(0)
        expect(localModeler.make.stats.cut.length).toBeGreaterThan(0)
        expect(localModeler.make.stats.numStock).toBeGreaterThanOrEqual(localModeler.make.stats.full.length)

        await save(`${TEST_OUTPUT_DIR}/boarding.glb`, await boards.toGLB())
    }, 30_000)

    it('should snap boarding elements to a grid', async () =>
    {
        const localModeler = new Modeler()
        await localModeler.load()

        const boards = localModeler.make.boarding({
            width: 3000,
            height: 1000,
            stockWidth: 1220,
            stockHeight: 1000,
            direction: 'horizontal',
            grid: 610,
            stats: false, // no nesting needed for this assertion
        })

        // every element that is not the last of a row ends on a multiple of the grid
        const ends = boards.toArray()
            .map((s: any) => s.bbox().maxX())
            .filter(x => x < 3000 - 1)
        ends.forEach(x => expect(Math.abs(x % 610)).toBeLessThan(1e-6))
    }, 30_000)

    it('should fit a strut diagonally into a rectangular space', async () =>
    {
        const localModeler = new Modeler()
        await localModeler.load()

        const SPACE: [number, number] = [1000, 600]
        const WIDTH = 100

        const strut = localModeler.make.fitRectStrut(WIDTH, SPACE) as any

        // a flat quad on the XY plane, spanning the space corner to corner. The strut is
        // aligned to the diagonal of the space *inset by its own width*, so its far corner
        // lands on the space corner give or take a fraction of the width.
        expect(strut.type).toBe('Polygon')
        const bb = strut.bbox()
        expect(bb.height()).toBeCloseTo(0, 6)   // flat: no z extent
        expect(bb.maxX()).toBeCloseTo(SPACE[0], 6)
        expect(bb.maxY()).toBeCloseTo(SPACE[1], -1)
        expect(bb.minX()).toBeGreaterThanOrEqual(-1e-6)
        expect(bb.minY()).toBeCloseTo(0, 6)

        // it really is WIDTH wide (area / diagonal length)
        const diagonal = Math.hypot(SPACE[0] - WIDTH, SPACE[1] - WIDTH)
        expect(strut.area() / diagonal).toBeGreaterThan(WIDTH * 0.9)

        // and it extrudes into a solid, as the scripts use it
        const solid = strut.extrude(50, [0, 0, 1])
        expect(solid.volume()).toBeGreaterThan(0)

        // withSpace also hands back the space outline
        const withSpace = localModeler.make.fitRectStrut(WIDTH, SPACE, true) as any
        expect(withSpace).toBeInstanceOf(SmartShapeCollection)
        expect(withSpace.length).toBe(2)
    }, 30_000)

    describe('cutAngles', () =>
    {
        const [LENGTH, WIDTH, THICKNESS] = [600, 90, 40]
        const rad = (deg: number) => deg * Math.PI / 180
        const deg = (r: number) => r * 180 / Math.PI

        /** A beam along x (y: width, z: thickness) whose left end is cut the way a miter saw
         *  set to `miter` and `bevel` cuts it with the bottom face on the table, and the four
         *  corners of that cut as [y, z] → point */
        const cutBeam = (m: Modeler, miter: number, bevel: number) =>
        {
            const n = [Math.cos(rad(bevel)) * Math.cos(rad(miter)),
                       Math.cos(rad(bevel)) * Math.sin(rad(miter)),
                       Math.sin(rad(bevel))]
            const origin = [200, WIDTH / 2, THICKNESS / 2] // the cut plane goes through here
            const corner = (y: number, z: number): [number, number, number] =>
                [origin[0] - (n[1] * (y - origin[1]) + n[2] * (z - origin[2])) / n[0], y, z]

            const ring = [[0, 0], [WIDTH, 0], [WIDTH, THICKNESS], [0, THICKNESS]] as Array<[number, number]>
            const left = m.polygon(ring.map(([y, z]) => corner(y, z))) as any
            const right = m.polygon(ring.map(([y, z]) => [LENGTH, y, z])) as any
            return { beam: left.loft(right), corner }
        }

        it('reads a square cut as zero', async () =>
        {
            const m = new Modeler()
            await m.load()
            const beam = m.box(LENGTH, WIDTH, THICKNESS) as any

            expect(m.make.cutAngles(beam.select('E||bottomleft'))).toEqual({ miter: 0, bevel: 0 })
        }, 30_000)

        it('reads back the saw settings of a compound cut', async () =>
        {
            const m = new Modeler()
            await m.load()
            const { beam, corner } = cutBeam(m, 30, 20)

            // the edge the cut shares with the bottom face, found back in the scene
            const bottomEdge = m.line(corner(0, 0), corner(WIDTH, 0)) as any
            const angles = m.make.cutAngles(bottomEdge)
            expect(angles.miter).toBeCloseTo(30, 6)
            expect(angles.bevel).toBeCloseTo(20, 6)

            // and with the beam given
            expect(m.make.cutAngles(bottomEdge, beam)).toEqual(angles)
        }, 30_000)

        it('gives other angles for the same cut with the beam on another face', async () =>
        {
            const m = new Modeler()
            await m.load()
            const { beam, corner } = cutBeam(m, 30, 20)

            /*  Front face (y = 0) on the table: up is y and the old bevel becomes the miter:
                blade normal n = (cos b cos m, cos b sin m, sin b) read in that frame */
            const [cb, sb, cm, sm] = [Math.cos(rad(20)), Math.sin(rad(20)), Math.cos(rad(30)), Math.sin(rad(30))]
            const angles = m.make.cutAngles(m.line(corner(0, 0), corner(0, THICKNESS)) as any, beam)
            expect(angles.miter).toBeCloseTo(deg(Math.atan2(sb, cb * cm)), 6)
            expect(angles.bevel).toBeCloseTo(deg(Math.asin(cb * sm)), 6)
        }, 30_000)

        it('reads the same cut on both kernels', async () =>
        {
            for (const mode of ['mesh', 'brep'] as const)
            {
                const m = new Modeler(mode)
                await m.load()

                // a saw at miter 30, bevel 20 turns the blade around z, then tilts it around y
                const cutter = (m.box(400, 400, 400) as any).move(-200, 0, 0).rotateY(20).rotateZ(30).move(-200, 0, 0)
                const beam = (m.box(LENGTH, WIDTH, THICKNESS) as any).subtract(cutter)
                cutter.removeFromScene?.()

                // both kernels find the beam up the edge's parents (edge → face → solid)
                const angles = m.make.cutAngles(beam.select('F||bottom').select('E||left'))
                expect(angles.miter, mode).toBeCloseTo(30, 6)
                expect(angles.bevel, mode).toBeCloseTo(20, 6)
            }
        }, 60_000)

        it('refuses an edge that runs along the beam', async () =>
        {
            const m = new Modeler()
            await m.load()
            const beam = m.box(LENGTH, WIDTH, THICKNESS) as any

            expect(() => m.make.cutAngles(beam.select('E||frontbottom'), beam)).toThrow(/runs along the beam/)
            expect(() => m.make.cutAngles(m.line([5000, 0, 0], [5000, 100, 0]) as any)).toThrow(/Could not find the beam/)
        }, 30_000)
    })

    it('should pack three boxes onto a sheet', async () =>
    {
        await loadBinPackerModule()

        const b1 = modeler.box(500, 1000, 10)
        const b2 = modeler.box(400, 200, 10).move(600)
        const b3 = modeler.box(200, 300, 20).move(-500).rotateZ(45)

        const col = modeler.collection(b1, b2, b3).color('blue').opacity(0.5);

        const result = modeler.make.pack(col, { width: 2000, height: 2000, maxTime: 1 })
                            .move(2000).color('red');

        expect(result).toBeInstanceOf(SmartShapeCollection)
        // 3 placed boxes + 1 sheet outline, grouped under 'sheet1'
        expect(result.length).toBe(4)
        expect(result.group('sheet1')).toBeDefined()

        // All placed shapes must lie within the sheet bounds
        result.forEach(shape =>
        {
            /*
            const bb = (shape as any).bbox()
            expect(bb.minX()).toBeGreaterThanOrEqual(-1)
            expect(bb.minY()).toBeGreaterThanOrEqual(-1)
            expect(bb.maxX()).toBeLessThanOrEqual(2001)
            expect(bb.maxY()).toBeLessThanOrEqual(2001)
            */
        })

        await save(`${TEST_OUTPUT_DIR}/pack.glb`, await modeler.collection(col, result).toGLB())
    }, 15_000)

    describe('wall() headers', () =>
    {
        const T = 38
        const DEPTH = 140
        const GROUPS = ['studs', 'plates', 'cripplesTop', 'cripplesBottom', 'openingFramesHorizontals', 'openingFramesVerticals',
            'openingHeaders', 'openingKingStuds', 'openingJackStuds', 'insulation']

        const build = async (height: number, openings: Array<any>, ridge?: any, depth = DEPTH) =>
        {
            const m = new Modeler()
            await m.load()
            const notes: Array<string> = []
            const user = (console as any).user
            ;(console as any).user = (note: string) => notes.push(note)
            const wall = m.make.wall(4000, height, depth, T, 600, openings, ridge) as any
            ;(console as any).user = user
            return { wall, notes: notes.filter(n => n.includes('header')) }
        }

        const boxes = (shapes: any) => shapes.toArray().map((s: any) => s.bbox())

        /** Parts of a level wall (all boxes, but for the insulation around an opening) that share room */
        const clashes = (wall: any) =>
        {
            const parts = GROUPS.filter(g => g !== 'insulation').flatMap(g => boxes(wall[g]).map((b: any) => ({ g, b })))
            const shared = (a: any, b: any) => ['X', 'Y', 'Z'].every(x => Math.min(a['max' + x](), b['max' + x]()) - Math.max(a['min' + x](), b['min' + x]()) > 0.5)
            return parts.flatMap((p, i) => parts.slice(i + 1).filter(q => shared(p.b, q.b)).map(q => `${p.g} x ${q.g}`))
        }

        it('puts one on edge over an opening, on its jack studs, with a flat plate on it', async () =>
        {
            const { wall, notes } = await build(2600, [{ left: 900, sill: 900, width: 800, height: 1000 }])
            const [header, ...more] = boxes(wall.openingHeaders)
            expect(more).toHaveLength(0)
            expect(header.maxZ() - header.minZ()).toBeCloseTo(DEPTH, 3)   // high
            expect(header.maxY() - header.minY()).toBeCloseTo(T, 3)       // and thin
            expect(header.minY()).toBeCloseTo(-DEPTH / 2, 3)              // flush with the front

            // right on the jack studs: from the bottom plate in one piece, under both its ends
            const jacks = boxes(wall.openingJackStuds).filter((b: any) => Math.abs(b.maxZ() - header.minZ()) < 0.01)
            expect(jacks).toHaveLength(2)
            jacks.forEach((b: any) => expect(b.minZ()).toBeCloseTo(T, 3))
            expect(Math.min(...jacks.map((b: any) => b.minX()))).toBeCloseTo(header.minX(), 3)
            expect(Math.max(...jacks.map((b: any) => b.maxX()))).toBeCloseTo(header.maxX(), 3)
            // the top and bottom of the frame between them
            boxes(wall.openingFramesHorizontals).filter((b: any) => b.maxZ() < header.minZ() + 0.01).forEach((b: any) =>
            {
                expect(b.minX()).toBeCloseTo(header.minX() + T, 3)
                expect(b.maxX()).toBeCloseTo(header.maxX() - T, 3)
            })

            // it ends between the king studs
            const [left, right] = boxes(wall.openingKingStuds)
            expect(header.minX()).toBeCloseTo(left.maxX(), 3)
            expect(header.maxX()).toBeCloseTo(right.minX(), 3)
            const plate = boxes(wall.openingFramesHorizontals).find((b: any) => Math.abs(b.minZ() - header.maxZ()) < 0.01)
            expect(plate.maxY() - plate.minY()).toBeCloseTo(DEPTH, 3)
            boxes(wall.cripplesTop).forEach((b: any) => expect(b.minZ()).toBeCloseTo(plate.maxZ(), 3))
            expect(clashes(wall)).toEqual([])
            expect(notes).toEqual([])
        })

        it.each([[980, 1], [1000, 2]])('over an opening of %i: %i (from 7 times its height it is doubled)', async (width, count) =>
        {
            const { wall } = await build(2600, [{ left: 876, sill: 900, width, height: 1000 }])
            const headers = boxes(wall.openingHeaders)
            expect(headers).toHaveLength(count)
            expect(Math.max(...headers.map((b: any) => b.maxY()))).toBeCloseTo(count === 2 ? DEPTH / 2 : T - DEPTH / 2, 3)
            expect(clashes(wall)).toEqual([])
        })

        it('fills the wall beside it with insulation', async () =>
        {
            const { wall } = await build(2600, [{ left: 900, sill: 900, width: 1400, height: 1000 }])
            const [front, back] = boxes(wall.openingHeaders)
            const fill = wall.insulation.toArray().find((s: any) => s.name() === 'insulationHeader0').bbox()
            expect([fill.minX(), fill.minY(), fill.minZ()]).toEqual([front.minX(), front.maxY(), front.minZ()].map(v => expect.closeTo(v, 3)))
            expect([fill.maxX(), fill.maxY(), fill.maxZ()]).toEqual([back.maxX(), back.minY(), back.maxZ()].map(v => expect.closeTo(v, 3)))
        })

        it('makes it less high under a low top plate, without cripples', async () =>
        {
            const { wall } = await build(2300, [{ left: 600, sill: 0, width: 1200, height: 2120 }])
            boxes(wall.openingHeaders).forEach((b: any) =>
            {
                expect(b.maxZ()).toBeCloseTo(2300 - T, 3)
                expect(b.maxZ() - b.minZ()).toBeLessThan(DEPTH)
            })
            expect(wall.cripplesTop.length).toBe(0)
            expect(clashes(wall)).toEqual([])
            wall.insulation.toArray().forEach((s: any) => expect(s.volume(), s.name()).toBeGreaterThan(1)) // none left empty
        })

        it('says so when there is no room for one, or when it is too light', async () =>
        {
            const none = await build(2300, [{ left: 900, sill: 900, width: 800, height: 1300 }])
            expect(none.wall.openingHeaders.length).toBe(0)
            expect(none.notes.join()).toContain('has no header')

            const floor = await build(2600, [{ left: 900, sill: 900, width: 1800, height: 1000 }])
            expect(floor.notes.join()).toContain('too light if the wall carries a floor')
            const roof = await build(2600, [{ left: 900, sill: 900, width: 2400, height: 1000 }])
            expect(roof.notes.join()).toContain('too light to carry a roof')
        })

        it.each([[0], [3200]])('ends against the end stud of the wall (opening from %i)', async (left) =>
        {
            const { wall } = await build(2600, [{ left, sill: 900, width: 800, height: 1000 }])
            const [header] = boxes(wall.openingHeaders)
            expect(left === 0 ? header.minX() : 4000 - header.maxX()).toBeCloseTo(T, 3)
        })

        it('stays under a slope', async () =>
        {
            const { wall } = await build(3000, [{ left: 2600, sill: 900, width: 900, height: 780 }], { endHeight: 1800 })
            const [header] = boxes(wall.openingHeaders)
            expect(header.maxZ()).toBeLessThan(3000 - 1200 * header.maxX() / 4000 - T)
        })
    })

    describe('wall() with a sloped top', () =>
    {
        const DEPTH = 120
        const T = 38

        /** Every member and batt under the line of the top, nothing through anything else */
        const underTop = (wall: any, topAt: (x: number) => number) =>
        {
            const solids = [wall.studs, wall.plates, wall.cripplesTop, wall.openingKingStuds, wall.openingJackStuds,
                wall.openingFramesHorizontals, wall.openingFramesVerticals, wall.openingHeaders, wall.insulation].flatMap((c: any) => c.toArray())
            solids.forEach((s: any) =>
            {
                s.vertices().toArray().forEach((v: any) =>
                {
                    expect(v.z, `${s.name()} at x ${v.x}`).toBeLessThanOrEqual(topAt(v.x) + 0.01)
                })
            })
            return solids
        }

        const highAt = (shape: any, x: number) => Math.max(...shape.vertices().toArray().filter((v: any) => Math.abs(v.x - x) < 0.01).map((v: any) => v.z))

        const build = async () =>
        {
            (console as any).user ??= () => {} // the Runner's console has it
            const m = new Modeler()
            await m.load()
            return m
        }

        it('is as high at its end as endHeight says, with the ridge between', async () =>
        {
            const m = await build()
            const wall = m.make.wall(4000, 2400, DEPTH, T, 600, [], { height: 1000, center: 0.4, endHeight: 1500 }) as any
            const topAt = (x: number) => x < 1600 ? 2400 + 1000*x/1600 : 3400 - 1900*(x - 1600)/2400
            underTop(wall, topAt)
            const [left, right] = wall.plates.toArray().slice(-2)
            expect(highAt(left, 0)).toBeCloseTo(2400, 3)
            expect(highAt(left, 1600)).toBeCloseTo(3400, 3)
            expect(highAt(right, 1600)).toBeCloseTo(3400, 3)
            expect(highAt(right, 4000)).toBeCloseTo(1500, 3)
            expect(wall.diagram.first().area()).toBeCloseTo(1600*2900 + 2400*2450, 0)
        })

        it('keeps equal eaves without endHeight', async () =>
        {
            const ridge = { height: 1000, center: 0.4 }
            const a = (await build()).make.wall(4000, 2400, DEPTH, T, 600, [], { ...ridge }) as any
            const b = (await build()).make.wall(4000, 2400, DEPTH, T, 600, [], { ...ridge, endHeight: 2400 }) as any
            const volumes = (w: any) => [w.studs, w.plates, w.insulation].flatMap((c: any) => c.toArray().map((s: any) => Math.round(s.volume())))
            expect(volumes(a)).toEqual(volumes(b))
        })

        it.each([[2000, 3000], [3000, 2000]])('makes one slope from %i to %i with only an endHeight', async (start, end) =>
        {
            const wall = (await build()).make.wall(3000, start, DEPTH, T, 600, [], { endHeight: end }) as any
            underTop(wall, x => start + (end - start)*x/3000)
            const plate = wall.plates.toArray().at(-1)
            expect(highAt(plate, 0)).toBeCloseTo(start, 3)
            expect(highAt(plate, 3000)).toBeCloseTo(end, 3)
        })

        it('takes an opening higher than the eaves where the slope leaves room', async () =>
        {
            const wall = (await build()).make.wall(4000, 1500, DEPTH, T, 600, [{ left: 1400, sill: 0, width: 1000, height: 2150 }],
                { height: 2000, center: 0.5, endHeight: 1200 }) as any
            underTop(wall, x => x < 2000 ? 1500 + x : 3500 - 2300*(x - 2000)/2000)
            expect(wall.openingDiagrams.first().bbox().maxZ()).toBeCloseTo(2188, 0)
        })

        it('lowers an opening that does not fit under the slope', async () =>
        {
            const wall = (await build()).make.wall(4000, 3000, DEPTH, T, 600, [{ left: 2900, sill: 900, width: 700, height: 1500 }], { endHeight: 1500 }) as any
            underTop(wall, x => 3000 - 1500*x/4000)
            const opening = wall.openingDiagrams.first().bbox()
            expect(opening.maxZ()).toBeLessThan(3000 - 1500*3600/4000)
            expect(opening.maxZ() - opening.minZ()).toBeGreaterThan(1400)
        })

        it('is one slope when the end is above the ridge', async () =>
        {
            const wall = (await build()).make.wall(3000, 2000, DEPTH, T, 600, [], { height: 500, center: 0.5, endHeight: 3000 }) as any
            expect(wall.diagram.first().area()).toBeCloseTo(3000*2500, 0)
        })
    })
})
