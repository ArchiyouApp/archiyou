/** autoDim({ levels: [...] }) in the MESH kernel, and below in the BREP kernel.
 *  The 'levels' strategy used to throw ("needs the BREP kernel"): meshup has no
 *  section-plane extrude. It now reads the level crossings off the geometry itself.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'

import { Modeler } from '../../../src/modeler/Modeler'
import { Annotator } from '../../../src/annotator/Annotator'
import type { ArchiyouModules } from '../../../src/types'
import type { DimensionLineData } from '../../../src/annotator/types'

describe('autoDim levels (mesh kernel)', () =>
{
    let modeler: Modeler
    let annotator: Annotator

    beforeAll(async () =>
    {
        modeler = new Modeler()
        await modeler.load()

        annotator = new Annotator()
        const modules = { modeler, annotator } as unknown as ArchiyouModules
        modeler.setArchiyou(modules)
        annotator.setArchiyou(modules)
    })

    beforeEach(() => { modeler.reset(); annotator.reset() })

    /** dimension values, rounded and sorted */
    const values = (): Array<number> =>
        (annotator.getAnnotationsData() as DimensionLineData[])
            .map(d => Math.round(d.value))
            .sort((a, b) => a - b)

    it('dimensions a flat drawing at a level along y (elevation case)', () =>
    {
        //  two 100-wide posts in the XY plane, at x = 0..100 and x = 300..400, both y = 0..500
        const left = modeler.rect(100, 500).moveTo(50, 250, 0)
        const right = modeler.rect(100, 500).moveTo(350, 250, 0)
        const col = modeler.collection(left, right)

        const dims = annotator.autoDim(col as any, { levels: [{ axis: 'y', at: 0.5, minDistance: 1 }] } as any)

        expect(Array.isArray(dims)).toBe(true)
        // crossings along x: 0, 100, 300, 400 → gaps 100 (post), 200 (gap), 100 (post)
        expect(values()).toEqual([100, 100, 200])
    })

    it('measures a span once when its edges run through the levels, as the studs of a wall', () =>
    {
        //  the posts of the first case, with a row through them at two heights (as through
        //  two openings of a wall): the same posts, the same three spans, drawn once
        const left = modeler.rect(100, 500).moveTo(50, 250, 0)
        const right = modeler.rect(100, 500).moveTo(350, 250, 0)
        const col = modeler.collection(left, right)

        annotator.autoDim(col as any, { levels: [
            { axis: 'y', at: 150, align: false, offset: 0, minDistance: 1 },
            { axis: 'y', at: 350, align: false, offset: 0, minDistance: 1 },
        ] } as any)

        expect(values()).toEqual([100, 100, 200])
    })

    it('draws a level given twice once, as two openings at the same height ask for it', () =>
    {
        const left = modeler.rect(100, 500).moveTo(50, 250, 0)
        const right = modeler.rect(100, 500).moveTo(350, 250, 0)
        const level = { axis: 'y', at: 250, align: false, offset: 0, minDistance: 1 }
        annotator.autoDim(modeler.collection(left, right) as any, { levels: [level, { ...level }] } as any)
        expect(values()).toEqual([100, 100, 200])
    })

    it('measures a span again at another level when its edges stop in between', () =>
    {
        //  two blocks as wide, one above the other, beside a post of the full height: the
        //  blocks only happen to be as wide, so each is measured; the post is measured once
        const low = modeler.rect(100, 200).moveTo(50, 100, 0)       // x 0..100, y 0..200
        const high = modeler.rect(100, 200).moveTo(50, 400, 0)      // x 0..100, y 300..500
        const post = modeler.rect(100, 500).moveTo(350, 250, 0)     // x 300..400
        const col = modeler.collection(low, high, post)

        annotator.autoDim(col as any, { levels: [
            { axis: 'y', at: 100, align: false, offset: 0, minDistance: 1 },
            { axis: 'y', at: 400, align: false, offset: 0, minDistance: 1 },
        ] } as any)

        // at y 100: 100 (low), 200, 100 (post); at y 400: 100 (high), 200 (from the high
        // block, not the low one), and the post again: dropped
        expect(values()).toEqual([100, 100, 100, 200, 200])
    })

    describe('dashed lines', () =>
    {
        /** the two posts of the first case, a grid line dashed between them at x 200 */
        const posts = (dashed:(line:any) => any = l => l.dashed()) =>
        {
            const left = modeler.rect(100, 500).moveTo(50, 250, 0)
            const right = modeler.rect(100, 500).moveTo(350, 250, 0)
            const grid = dashed((modeler as any).line([200, 0, 0], [200, 500, 0]))
            return modeler.collection(left, right, grid)
        }

        it('are left out by default: the posts and the gap between them', () =>
        {
            annotator.autoDim(posts() as any, { levels: [{ axis: 'y', at: 0.5, minDistance: 1 }] } as any)
            expect(values()).toEqual([100, 100, 200])
        })

        it('are measured to when asked, for all levels or one', () =>
        {
            annotator.autoDim(posts() as any, { dashed: true, levels: [{ axis: 'y', at: 0.5, minDistance: 1 }] } as any)
            expect(values()).toEqual([100, 100, 100, 100])
            annotator.reset()

            annotator.autoDim(posts() as any, { levels: [{ axis: 'y', at: 0.5, minDistance: 1, dashed: true }] } as any)
            expect(values()).toEqual([100, 100, 100, 100])
        })

        it('counts a line dashed through its collection, and not one that sets itself unbroken', () =>
        {
            const left = modeler.rect(100, 500).moveTo(50, 250, 0)
            const right = modeler.rect(100, 500).moveTo(350, 250, 0)
            const grid = modeler.collection((modeler as any).line([200, 0, 0], [200, 500, 0])).dashed()
            annotator.autoDim(modeler.collection(left, right, ...grid.toArray()) as any, { levels: [{ axis: 'y', at: 0.5, minDistance: 1 }] } as any)
            expect(values()).toEqual([100, 100, 200])
            annotator.reset()

            annotator.autoDim(posts(l => l.dashed().continuous()) as any, { levels: [{ axis: 'y', at: 0.5, minDistance: 1 }] } as any)
            expect(values()).toEqual([100, 100, 100, 100])
        })
    })

    it('keeps the spans side by side at one level, in a model drawn in metres', () =>
    {
        //  studs 0.045 wide at 0.3 centres: neighbouring spans whose ends lie within half a
        //  unit of each other are still other spans
        const studs = [0, 0.3, 0.6].map(x => modeler.rect(0.045, 2.4).moveTo(x + 0.0225, 1.2, 0))
        annotator.autoDim(modeler.collection(...studs) as any, { levels: [{ axis: 'y', at: 0.5, minDistance: 0.001 }] } as any)

        const spans = (annotator.getAnnotationsData() as DimensionLineData[]).map(d => Math.round(d.value * 1000)).sort((a, b) => a - b)
        expect(spans).toEqual([45, 45, 45, 255, 255])
    })

    it('draws a span on both sides when the levels are aligned to opposite sides', () =>
    {
        const block = modeler.rect(400, 500).moveTo(200, 250, 0)
        annotator.autoDim(modeler.collection(block) as any, { levels: [
            { axis: 'y', at: 0.1, align: 'min', minDistance: 1 },
            { axis: 'y', at: 0.9, align: 'max', minDistance: 1 },
        ] } as any)
        expect(values()).toEqual([400, 400])
    })

    it('leaves out the hidden lines of a projection, in its hidden group', () =>
    {
        const left = modeler.rect(100, 500).moveTo(50, 250, 0)
        const right = modeler.rect(100, 500).moveTo(350, 250, 0)
        const col = modeler.collection(left, right) as any
        col.addGroup('hidden', (modeler as any).line([200, 0, 0], [200, 500, 0]))

        annotator.autoDim(col, { levels: [{ axis: 'y', at: 0.5, minDistance: 1 }] } as any)
        expect(values()).toEqual([100, 100, 200])
        annotator.reset()

        annotator.autoDim(col, { dashed: true, levels: [{ axis: 'y', at: 0.5, minDistance: 1 }] } as any)
        expect(values()).toEqual([100, 100, 100, 100])
    })

    it('dimensions along x, with the level given as an absolute coordinate', () =>
    {
        const bottom = modeler.rect(400, 50).moveTo(200, 25, 0)
        const top = modeler.rect(400, 50).moveTo(200, 475, 0)
        const col = modeler.collection(bottom, top)

        annotator.autoDim(col as any, { levels: [{ axis: 'x', at: 200, minDistance: 1 }] } as any)

        // crossings along y at x=200: 0, 50, 450, 500 → 50, 400, 50
        expect(values()).toEqual([50, 50, 400])
    })

    it('sections 3D solids at a height level', () =>
    {
        const a = modeler.box(100, 100, 1000)
        const b = modeler.box(100, 100, 1000).moveX(500)
        const col = modeler.collection(a, b)

        annotator.autoDim(col as any, { levels: [{ axis: 'z', at: 0, minDistance: 1 }] } as any)

        // boxes are centred: x spans -50..50 and 450..550 → 100, 400, 100
        expect(values()).toEqual([100, 100, 400])
    })

    it('does not throw and reports nothing when the level misses every shape', () =>
    {
        const col = modeler.collection(modeler.rect(100, 100).moveTo(50, 50, 0))

        expect(() => annotator.autoDim(col as any, { levels: [{ axis: 'y', at: 5000, minDistance: 1 }] } as any)).not.toThrow()
        expect(annotator.getAnnotations().length).toBe(0)
    })

    describe('levels as the lines they cut at', () =>
    {
        const posts = () => modeler.collection(modeler.rect(100, 500).moveTo(50, 250, 0), modeler.rect(100, 500).moveTo(350, 250, 0))
        const warnings = (fn: () => void): Array<string> =>
        {
            const warned: Array<string> = []
            const warn = console.warn
            console.warn = (m: any) => { warned.push(String(m)) }
            try { fn() } finally { console.warn = warn }
            return warned.filter(m => /deprecated/.test(m))
        }

        it('takes { y } as the line y = .., measuring along x, without a warning', () =>
        {
            const warned = warnings(() => annotator.autoDim(posts() as any, { y: 0.5, minDistance: 1 }))
            expect(values()).toEqual([100, 100, 200])
            expect(warned).toEqual([])
        })

        it('takes several levels, as arguments and in an array, and through the collection', () =>
        {
            const bottom = modeler.rect(400, 50).moveTo(200, 25, 0)
            const top = modeler.rect(400, 50).moveTo(200, 475, 0)
            modeler.collection(bottom, top).autoDim({ x: 200, minDistance: 1 }, { y: 25, minDistance: 1 })
            const both = values()
            annotator.reset()
            modeler.collection(bottom, top).autoDim([{ x: 200, minDistance: 1 }, { y: 25, minDistance: 1 }])
            expect(values()).toEqual(both)
            expect(both).toEqual(expect.arrayContaining([50, 50, 400, 400]))
        })

        it('still takes { levels: [{ axis, at }] }, warning once that it is deprecated', () =>
        {
            const warned = warnings(() => annotator.autoDim(posts() as any, { levels: [{ axis: 'y', at: 0.5, minDistance: 1 }, { axis: 'y', at: 0.4, minDistance: 1 }] } as any))
            expect(values()).toEqual([100, 100, 100, 100, 200, 200])
            expect(warned).toHaveLength(1)
        })

        it('says what is wrong with a level of two axes', () =>
        {
            expect(() => annotator.autoDim(posts() as any, { x: 1, y: 2 } as any)).toThrow(/give x, y or z, not x and y/)
        })
    })
})

/** The same cases in the BREP kernel, which cuts each level with a real section Face
 *  (Annotator.autoDimLevels, crossingsAt) where the mesh kernel reads the crossings off
 *  the edges. The filtering of dashed lines and the spans measured once sit above both. */
describe('autoDim levels (brep kernel)', () =>
{
    let modeler: Modeler
    let annotator: Annotator

    beforeAll(async () =>
    {
        modeler = new Modeler('brep')
        await modeler.load()

        annotator = new Annotator()
        const modules = { modeler, annotator } as unknown as ArchiyouModules
        modeler.setArchiyou(modules)
        annotator.setArchiyou(modules)
    }, 180_000)

    beforeEach(() => { modeler.reset(); annotator.reset() })

    const values = (): Array<number> =>
        (annotator.getAnnotationsData() as DimensionLineData[])
            .map(d => Math.round(d.value))
            .sort((a, b) => a - b)

    /** a brep collection of the given Shapes */
    const brep = (...shapes:Array<any>) => new (modeler.kernel() as any).ShapeCollection(...shapes)

    /** a 'w' wide, 'h' high rectangle with its lower left corner at x, y */
    const rect = (x:number, y:number, w:number, h:number) => (modeler as any).rect(w, h).moveTo(x + w/2, y + h/2, 0)

    /** a level along y through the middle, as the posts are cut in the mesh kernel cases */
    const middle = (more:Record<string, any> = {}) => ({ ...more, levels: [{ axis: 'y', at: 0.5, minDistance: 1 }] }) as any

    it('dimensions a flat drawing at a level along y', () =>
    {
        //  two 100 wide posts at x 0..100 and 300..400
        annotator.autoDim(brep(rect(0, 0, 100, 500), rect(300, 0, 100, 500)), middle())
        expect(values()).toEqual([100, 100, 200])
    })

    it('takes the collection() a script makes, which measures itself with meshup', () =>
    {
        const plan = (modeler as any).collection(rect(0, 0, 100, 500), rect(300, 0, 100, 500))
        annotator.autoDim(plan, middle())
        expect(values()).toEqual([100, 100, 200])
        expect(plan.length).toBe(2)
        expect(plan.annotations.length).toBe(3) // and knows its dimensions, for toSVG()
    })

    it('takes a level on the edge of the drawing, and solids', () =>
    {
        annotator.autoDim((modeler as any).collection(rect(0, 0, 100, 500), rect(300, 0, 100, 500)), { levels: [{ axis: 'y', at: 500, minDistance: 1 }] } as any)
        expect(values()).toEqual([100, 100, 200])
        annotator.reset()

        const post = (x:number) => (modeler as any).box(100, 100, 500).move(x, 0, 250)
        annotator.autoDim((modeler as any).collection(post(50), post(350)), { levels: [{ axis: 'z', at: 0.5, minDistance: 1 }] } as any)
        expect(values()).toEqual([100, 100, 200])
    })

    it('measures a span once when its edges run through the levels', () =>
    {
        annotator.autoDim(brep(rect(0, 0, 100, 500), rect(300, 0, 100, 500)), { levels: [
            { axis: 'y', at: 150, align: false, offset: 0, minDistance: 1 },
            { axis: 'y', at: 350, align: false, offset: 0, minDistance: 1 },
        ] } as any)
        expect(values()).toEqual([100, 100, 200])
    })

    it('measures a span again at another level when its edges stop in between', () =>
    {
        //  two blocks as wide, one above the other, beside a post of the full height
        annotator.autoDim(brep(rect(0, 0, 100, 200), rect(0, 300, 100, 200), rect(300, 0, 100, 500)), { levels: [
            { axis: 'y', at: 100, align: false, offset: 0, minDistance: 1 },
            { axis: 'y', at: 400, align: false, offset: 0, minDistance: 1 },
        ] } as any)
        expect(values()).toEqual([100, 100, 100, 200, 200])
    })

    describe('dashed lines', () =>
    {
        /** the two posts, a grid line between them at x 200 */
        const posts = (dashed:(line:any) => any = l => l.dashed()) =>
            brep(rect(0, 0, 100, 500), rect(300, 0, 100, 500), dashed((modeler as any).line([200, 0, 0], [200, 500, 0])))

        it('are left out by default', () =>
        {
            annotator.autoDim(posts(), middle())
            expect(values()).toEqual([100, 100, 200])
        })

        it('are measured to when asked, for all levels or one', () =>
        {
            annotator.autoDim(posts(), middle({ dashed: true }))
            expect(values()).toEqual([100, 100, 100, 100])
            annotator.reset()

            annotator.autoDim(posts(), { levels: [{ axis: 'y', at: 0.5, minDistance: 1, dashed: true }] } as any)
            expect(values()).toEqual([100, 100, 100, 100])
        })

        it('count a line set unbroken again as a solid one', () =>
        {
            annotator.autoDim(posts(l => l.dashed().continuous()), middle())
            expect(values()).toEqual([100, 100, 100, 100])
        })

        it('are found through the layer that dashes them too', () =>
        {
            const left = rect(0, 0, 100, 500)
            const right = rect(300, 0, 100, 500)
            ;(modeler as any).layer('grid').dashed()
            const grid = (modeler as any).line([200, 0, 0], [200, 500, 0])

            annotator.autoDim(brep(left, right, grid), middle())
            expect(values()).toEqual([100, 100, 200])
        })

        it('leave out the hidden edges of a projection', () =>
        {
            annotator.autoDim(posts(l => l.attribute('hidden', true)), middle())
            expect(values()).toEqual([100, 100, 200])
        })

        it('leave the collection that is dimensioned as it was', () =>
        {
            const col = posts()
            annotator.autoDim(col, middle())
            expect(col.length).toBe(3)
        })
    })

    it('leaves nothing of its own in the scene, however many levels it cuts', () =>
    {
        //  the outline of the bbox is cut along with the Shape, at every level and between
        const block = rect(0, 0, 400, 500)
        const before = (modeler as any).all().length
        block.autoDim({ levels: [
            { axis: 'y', at: 150, align: false, offset: 0, minDistance: 1 },
            { axis: 'y', at: 350, align: false, offset: 0, minDistance: 1 },
        ] })
        expect(values()).toEqual([400])
        expect((modeler as any).all().length).toBe(before)
    })

    it('sections 3D solids at a height level, without their dashed lines', () =>
    {
        const a = (modeler as any).box(100, 100, 1000)
        const b = (modeler as any).box(100, 100, 1000).moveX(500)
        const grid = (modeler as any).line([250, 0, -100], [250, 0, 1100]).dashed()

        // boxes at x -50..50 and 450..550, the grid line at x 250, cut halfway up
        annotator.autoDim(brep(a, b, grid), { levels: [{ axis: 'z', at: 0.5, minDistance: 1 }] } as any)
        expect(values()).toEqual([100, 100, 400])
        annotator.reset()

        annotator.autoDim(brep(a, b, grid), { dashed: true, levels: [{ axis: 'z', at: 0.5, minDistance: 1 }] } as any)
        expect(values()).toEqual([100, 100, 200, 200])
    })
})
