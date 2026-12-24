/**
 *  Anchors and place() (modeler/anchors.ts), on both kernels: an anchor stays on its spot of the
 *  shape through every transform, and place() puts and turns a part as its anchors say.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest'

import { Modeler } from '../../../../src/modeler/Modeler'
import { Runner } from '../../../../src/runner/Runner'
import { Script } from '../../../../src/Script'
import { makeManifest } from '../../../../src/execution/manifest'

type Vec = [number, number, number]

const near = (a: ReadonlyArray<number>, b: ReadonlyArray<number>, tol = 1e-3) => a.every((v, i) => Math.abs(v - b[i]!) <= tol)
const vec = (p: any): Vec => [p.x, p.y, p.z]
const corners = (shape: any): Array<Vec> => shape.vertices().toArray().map(vec)
const box = (o: any): Array<number> => [...vec(o.bbox().min()), ...vec(o.bbox().max())]

describe.each(['mesh', 'brep'] as const)('anchors on %s', kernel =>
{
    let m: any
    beforeAll(async () => { m = new Modeler(kernel); await m.load() }, 60_000)

    // no symmetry at all: a turn or a mirror that is wrong cannot land on another corner
    const wedge = () => m.polyline([0, 0, 0], [100, 0, 0], [80, 20, 0], [0, 70, 0], [0, 0, 0]).extrude(30)
    const outline = () => m.polyline([0, 0, 0], [100, 0, 0], [80, 20, 0], [0, 70, 0])
    const marked = (shape: any) => corners(shape).reduce((s, at, i) => s.anchor(`p${i}`, at), shape)
    const same = (part: any, shape: any, tol = 1e-3) =>
    {
        const points = corners(shape), at = part.anchors().map((a: any) => a.at)
        expect(at.length).toBeGreaterThan(2)
        at.forEach((p: Vec) => expect(points.some(c => near(c, p, tol)), `${p} is no corner of ${JSON.stringify(points)}`).toBe(true))
    }

    const MOVES: Record<string, (s: any) => any> = {
        'move': s => s.move(10, -20, 5),
        'moveX, moveTo, moveToZ': s => s.moveX(7).moveTo(10, 20, 30).moveToZ(-4),
        'rotateX, rotateY, rotateZ': s => s.rotateX(30).rotateY(-50).rotateZ(110),
        'rotateAround a pivot': s => s.rotateAround(40, [1, 2, 3], [10, 0, 5]),
        'rotateZ about a pivot': s => s.rotateZ(25, [100, 50, 0]),
        'rotateQuaternion': s => s.rotateQuaternion(0.5, 0.5, -0.5, 0.5),
        'scale': s => s.scale(2),
        'scale about a point': s => s.scale(0.5, [10, 10, 10]),
        'scale per axis': s => s.scale([2, 0.5, 3], [10, 10, 10]),
        'mirrorX, mirrorY, mirrorZ': s => { s.mirrorX(12); s.mirrorY(-3); s.mirrorZ(8); return s },
        'mirror': s => s.mirror('x', 40),
        'mirror about its own middle': s => s.mirror('y'),
        'align': s => s.align([5, 5, 5], 'topleft'),
        'place on a height': s => s.rotateX(20).place(12),
        'place without a height': s => s.moveZ(12).place(),
        'alignByPoints': s => s.alignByPoints([[0, 0, 0], [100, 0, 0], [0, 70, 0]], [[5, 5, 5], [5, 105, 5], [5, 5, 75]]),
        'rotateVecToVec': s => s.rotateVecToVec([1, 0, 0], [0, 1, 1]),
        'rotateToOrtho': s => s.rotateX(20).rotateToOrtho(),
        'rotateToAxesOBbox': s => s.rotateZ(20).rotateToAxesOBbox(),
        'copy': s => s.move(5, 5, 5).copy().rotateZ(30),
    }

    it.each(Object.keys(MOVES))('of a solid follow %s', name =>
    {
        const moved = MOVES[name]!(marked(wedge()))
        same(moved, moved)
    })

    it.each(Object.keys(MOVES))('of a curve follow %s', name =>
    {
        const moved = MOVES[name]!(marked(outline()))
        same(moved, moved)
    })

    it.each(['move', 'rotateAround a pivot', 'rotateQuaternion', 'scale', 'scale per axis', 'mirrorX, mirrorY, mirrorZ', 'mirror', 'copy'])('of a face follow %s', name =>
    {
        const face = wedge().select('F||bottom').copy()
        const moved = MOVES[name]!(marked(face))
        same(moved, moved)
    })

    it('of a collection follow it, its copies and its filters, and stay with the whole when one part goes', () =>
    {
        const part = m.collection(wedge(), m.box(10, 10, 10).move(200, 0, 0), m.box(10, 10, 10).move(0, 200, 0))
        corners(part.first()).forEach((at, i) => part.anchor(`p${i}`, at))
        part.move(1, 2, 3).rotateX(40).rotateAround(25, 'z', [3, 3, 3]).scale(1.5)
        same(part, part.first())

        const copy = part.copy().move(1000, 0, 0)
        same(copy, copy.first())
        same(part, part.first()) // where it was
        expect(copy.anchor('p0').at[0] - part.anchor('p0').at[0]).toBeCloseTo(1000, 3)

        // the same shapes in another collection are the same part, two parts together are not one
        same(m.collection(part), part.first())
        expect(m.collection(part, copy).anchors()).toEqual([])

        part.last().move(50, 50, 50)
        same(part, part.first())
    })

    it('say where they are, which way they point, and which is the default', () =>
    {
        const plate = m.box(100, 60, 8).move(0, 0, 4)
        plate.anchor('seat', 'bottom', { axis: '-z', turn: 'x' }).anchor('edge', plate.select('F||right')).anchor('middle', plate, { default: true })
        expect(plate.anchors()).toMatchObject([
            { name: 'seat', at: [0, 0, 0], axis: [0, 0, -1], turn: [1, 0, 0], default: false },
            { name: 'edge', at: [50, 0, 4], axis: [1, 0, 0], turn: null, default: false }, // the face says its axis
            { name: 'middle', at: [0, 0, 4], axis: null, turn: null, default: true },
        ])
        plate.rotateY(90)
        expect(near(plate.anchor('seat').axis, [-1, 0, 0])).toBe(true)
        expect(near(plate.anchor('seat').turn, [0, 0, -1])).toBe(true)
        // one of another part, handed on
        expect(m.collection(plate).anchor('hold', plate.anchor('edge')).anchor('hold').axis).toEqual(plate.anchor('edge').axis)
    })

    it('take a word of align() as name, with a warning, and go before it there', () =>
    {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const b = m.box(100, 100, 100)
        b.anchor('front', [0, -80, 0])
        expect(warn.mock.calls.flat().join()).toMatch(/anchor\('front'\): align\(\) also knows this word/)
        warn.mockClear()
        b.anchor('seat', 'bottom')
        expect(warn).not.toHaveBeenCalled()
        warn.mockRestore()
        expect(near(vec(m.box(10, 10, 10).align(b, 'center', 'front').center()), [0, -80, 0])).toBe(true)
        // the other words are places on the box as ever, also with anchors around
        expect(near(vec(m.box(10, 10, 10).align(b, 'center', 'back').center()), [0, 50, 0])).toBe(true)
        expect(() => m.box(10, 10, 10).align(b, 'center', 'saet')).toThrow(/no anchor 'saet'; it has: front, seat/)
    })

    it('refuse what they cannot be', () =>
    {
        const b = m.box(10, 10, 10)
        expect(() => b.anchor('a', 'botom')).toThrow(/'botom' is no place on a shape/)
        expect(() => b.anchor('a', [0, 0, 0], { turn: 'x' })).toThrow(/give the axis too/)
        expect(() => b.anchor('a', [0, 0, 0], { axis: 'x', turn: '-x' })).toThrow(/runs along its axis/)
        expect(() => b.anchor('a', [0, 0, 0], { axis: 'sideways' })).toThrow(/is no direction/)
        expect(() => b.anchor('a', [0, 0, 0], { axes: 'x' })).toThrow(/no option 'axes'/)
        expect(() => b.anchor('a')).toThrow(/no anchor 'a'; it has none/)
        b.anchor('entry', [0, 0, 0])
        expect(() => b.anchor('entry', [0, 0, 0])).toThrow(/already/)
        expect(() => b.anchor('entri')).toThrow(/no anchor 'entri'; it has: entry/)
        expect(() => b.place([0, 0, 0], 'entri')).toThrow(/no anchor 'entri'; it has: entry/)
        expect(() => m.box(1, 1, 1).place([0, 0, 0])).toThrow(/has no anchors to go by/)
    })

    //// PLACE ////

    // standing on its tip, head at z = 80; the pin sideways shows its spin
    const screw = () => m.box(4, 4, 80).move(0, 0, 40).anchor('head', 'top', { axis: '-z' }).anchor('tip', 'bottom', { axis: '-z' })
    const beam = () => m.box(1000, 100, 200)

    it.each([
        ['top', [0, 0, 100], [0, 0, 20]],
        ['bottom', [0, 0, -100], [0, 0, -20]],
        ['front', [0, -50, 0], [0, 30, 0]],
        ['back', [0, 50, 0], [0, -30, 0]],
        ['left', [-500, 0, 0], [-420, 0, 0]],
        ['right', [500, 0, 0], [420, 0, 0]],
    ])('put a screw into the %s of a beam', (side, head, tip) =>
    {
        const s = screw().rotateX(33).move(5, 6, 7).place(beam().select(`F||${side}`))
        expect(near(s.anchor('head').at, head)).toBe(true)
        expect(near(s.anchor('tip').at, tip)).toBe(true)
        // the shape went there too, not only its anchors
        const [x0, y0, z0, x1, y1, z1] = box(s) as [number, number, number, number, number, number]
        const middle = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2]
        expect(near(middle, head.map((v, i) => (v + tip[i]!) / 2))).toBe(true)
        expect(Math.max(x1 - x0, y1 - y0, z1 - z0)).toBeCloseTo(80, 2)
        // and again: a second place() of the same part goes right
        s.place(beam().select('F||top'), 'tip')
        expect(near(s.anchor('tip').at, [0, 0, 100])).toBe(true)
        expect(near(s.anchor('head').at, [0, 0, 180])).toBe(true)
    })

    it('put it on a sloping face, square to it', () =>
    {
        const board = m.box(400, 200, 20).rotateX(30)
        const normal: Vec = [0, -Math.sin(Math.PI / 6), Math.cos(Math.PI / 6)]
        const top = board.faces().toArray().find((f: any) => near(vec(f.normal()), normal))
        const s = screw().place(top)
        expect(near(s.anchor('head').axis, normal.map(v => -v))).toBe(true)
        expect(near(s.anchor('head').at, normal.map(v => v * 10))).toBe(true)
        expect(near(s.anchor('tip').at, normal.map(v => v * -70))).toBe(true)
    })

    // a plate 60 wide, 40 high, 3 thick, seat behind it, its width along x
    const bracket = () => m.box(60, 3, 40).anchor('seat', [0, 1.5, 0], { axis: 'y', turn: 'z' })
    const sizes = (s: any) => { const b = box(s); return [0, 1, 2].map(i => Math.round((b[i + 3]! - b[i]!) * 100) / 100) }

    it('turn what is not round: upright on a standing face, else along its longest edge, or as asked', () =>
    {
        const post = m.box(100, 100, 1000)
        expect(sizes(bracket().place(post.select('F||front')))).toEqual([60, 3, 40])
        expect(box(bracket().place(post.select('F||front')))[1]).toBeCloseTo(-53, 3) // on it, not in it
        expect(sizes(bracket().place(post.select('F||right')))).toEqual([3, 60, 40])
        expect(sizes(bracket().place(post.select('F||right'), { turn: 'y' }))).toEqual([3, 40, 60])
        expect(sizes(bracket().place(post.select('F||front'), 'seat', { turn: 'x' }))).toEqual([40, 3, 60])
        expect(sizes(bracket().place(beam().select('F||top')))).toEqual([40, 60, 3]) // its height along the beam
        expect(sizes(bracket().place(beam().rotateZ(90).select('F||top')))).toEqual([60, 40, 3])
        expect(() => bracket().place(post.select('F||front'), { turn: 'y' })).toThrow(/runs along the axis there/)
        expect(() => screw().place(post.select('F||front'), { turn: 'x' })).toThrow(/has no turn of its own/)
        expect(() => bracket().place(post.select('F||front'), { spin: 'x' })).toThrow(/no option 'spin'/)
    })

    it('put it on another part by its anchor, at a point, and along a direction', () =>
    {
        const door = m.box(800, 40, 2000).anchor('hinge', [-400, 0, 700], { axis: '-x', turn: 'z' }).rotateZ(90)
        const b = bracket().place(door.anchor('hinge'))
        expect(near(b.anchor('seat').at, door.anchor('hinge').at)).toBe(true)
        expect(near(b.anchor('seat').axis, door.anchor('hinge').axis.map((v: number) => -v))).toBe(true)
        expect(near(b.anchor('seat').turn, [0, 0, 1])).toBe(true)
        // a point has no direction: it only moves
        expect(near(bracket().place([10, 20, 30]).anchor('seat').axis, [0, 1, 0])).toBe(true)
        // how the part itself is to point, and a screw of make.fasten()
        expect(near(screw().place({ at: [1, 2, 3], axis: 'x' }).anchor('tip').at, [81, 2, 3])).toBe(true)
        expect(near(screw().place({ head: [1, 2, 3], direction: [0, 1, 0] }).anchor('tip').at, [1, 82, 3])).toBe(true)
        expect(near(screw().place({ at: [0, 0, 0], axis: 'z' }).anchor('tip').at, [0, 0, 80])).toBe(true)
        expect(() => screw().place(beam())).toThrow(/no flat face/)
        expect(() => screw().place(beam().faces())).toThrow(/6 shapes that are not one flat face/)
        expect(() => screw().place('top')).toThrow(/no place to put it/)
    })

    it('put it by two or three anchors, and say when they do not fit', () =>
    {
        const door = m.box(800, 40, 2000).anchor('low', [-400, 0, 700], { axis: '-x' }).anchor('high', [-400, 0, 732], { axis: '-x' })
        const hinge = () => m.box(40, 3, 60).anchor('a', [-16, 1.5, 0], { axis: 'y' }).anchor('b', [16, 1.5, 0], { axis: 'y' }).anchor('c', [-16, 1.5, 20])
        const on = hinge().place([door.anchor('low'), door.anchor('high')], ['a', 'b'])
        expect(near(on.anchor('a').at, [-400, 0, 700])).toBe(true)
        expect(near(on.anchor('b').at, [-400, 0, 732])).toBe(true)
        expect(near(on.anchor('a').axis, [1, 0, 0])).toBe(true) // the axis fixes the spin
        expect(box(on)[3]).toBeCloseTo(-400, 3)

        const by3 = hinge().place([[0, 0, 0], [0, 32, 0], [20, 0, 0]], ['a', 'b', 'c'])
        expect(near(by3.anchor('c').at, [20, 0, 0])).toBe(true)
        expect(near(by3.anchor('a').axis, [0, 0, 1])).toBe(true) // never mirrored to fit

        expect(() => hinge().place([[0, 0, 0], [35, 0, 0]], ['a', 'b'])).toThrow(/'a' and 'b' are 32 apart, their targets 35/)
        expect(() => hinge().place([[0, 0, 0], [32, 0, 0]])).toThrow(/as many anchors/)
        expect(() => hinge().place([0, 0, 0], ['a', 'b'])).toThrow(/2 anchors on one target/)
    })

    it('move only, by align(): anchor names beside its own words', () =>
    {
        const post = m.box(100, 100, 1000).anchor('notch', [50, 0, 300])
        expect(near(screw().align(post, 'tip', 'notch').anchor('tip').at, [50, 0, 300])).toBe(true)
        expect(near(screw().align(post, 'tip', 'top').anchor('tip').at, [0, 0, 500])).toBe(true)
        expect(box(screw().align(post, 'bottom', 'notch'))[2]).toBeCloseTo(300, 3)
        expect(near(screw().align([1, 2, 3], 'head').anchor('head').at, [1, 2, 3])).toBe(true)
        expect(near(screw().align(post.anchor('notch'), 'tip').anchor('tip').at, [50, 0, 300])).toBe(true)
        expect(near(m.collection(screw()).align(post, 'tip', 'notch').anchor('tip').at, [50, 0, 300])).toBe(true)
        expect(() => screw().align(post, 'tp', 'top')).toThrow(/no anchor 'tp'; it has: head, tip/)
    })

    //// COMPONENTS ////

    const BOLT = `
        $PARAMS.define('LENGTH', 'number', { default: 80, min: 10, max: 400 });
        shaft = box(8, 8, $LENGTH).moveZ(-$LENGTH / 2);
        head = box(16, 16, 6).moveZ(3);
        nut = box(14, 14, 4).anchor('inner', [0, 0, 0]);
        nut.moveZ(-$LENGTH + 10);
        $anchor('entry', shaft, 'top', { axis: '-z' });
        $anchor('tip', shaft, 'bottom', { axis: '-z' });
    `
    const run = async (code: string, meta?: any) =>
    {
        const r: any = await new Runner().load()
        r.linkComponentScripts([Script.fromData({ name: 'bolt', code: BOLT, ...(meta ? { meta } : {}) })])
        const result = await r.execute({ script: { code }, outputs: ['default/model/glb', 'default/tables/*/json'], kernel })
        expect(result.errors ?? []).toEqual([])
        const rows = (result.outputs.find((o: any) => o.path?.category === 'tables')?.output ?? [])
        return { data: rows[0]?.data ? JSON.parse(rows[0].data) : null, meta: result.meta }
    }
    const GIVE = `calc.table('out', [{ data: JSON.stringify(OUT) }], ['data']);`

    it('go with a component: its own, following its params, also from the cache', async () =>
    {
        const { data } = await run(`
            post = box(100, 100, 1000);
            bolts = [120, 200, 120].map(l => $component('bolt', { LENGTH: l }).model());
            bolts[0].place(post.select('F||front'));
            bolts[1].place(post.select('F||right'));
            OUT = bolts.map(b => ({ names: b.anchors().map(a => a.name), entry: b.anchor('entry').at, tip: b.anchor('tip').at,
                min: b.bbox().min().toArray(), max: b.bbox().max().toArray(), own: b.toArray().map(s => s.anchors().map(a => a.name)) }));
            ${GIVE}`)
        expect(data[0].names).toEqual(['entry', 'tip']) // not the 'inner' of its nut
        expect(near(data[0].entry, [0, -50, 0])).toBe(true)
        expect(near(data[0].tip, [0, 70, 0])).toBe(true)
        expect(near([data[0].min[1], data[0].max[1]], [-56, 70])).toBe(true) // head outside, shaft in
        expect(near(data[1].tip, [-150, 0, 0])).toBe(true)
        expect(near(data[2].tip, [0, 0, -120])).toBe(true) // a second one is where it was made
    }, 60_000)

    it('are in its manifest, and $component().anchors() reads them there', async () =>
    {
        const r: any = await new Runner().load()
        const { meta } = await r.execute({ script: { code: BOLT }, outputs: ['default/model/glb'], kernel })
        const manifest = makeManifest(meta, BOLT, 'editor')!
        const entry = { axis: true, turn: false }
        expect(manifest.anchors).toEqual({ entry: { ...entry, default: true }, tip: entry })

        const asked = `OUT = $component('bolt').anchors(); ${GIVE}`
        expect((await run(asked)).data).toEqual(manifest.anchors)
        const other = { ...manifest, anchors: { fromManifest: entry } }
        expect((await run(asked, other)).data).toEqual(other.anchors)
        // one of before anchors says nothing of them: the component is run
        expect((await run(asked, { ...manifest, anchors: undefined })).data).toEqual(manifest.anchors)
    }, 60_000)
})
