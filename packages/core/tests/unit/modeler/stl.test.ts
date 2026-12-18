import { describe, it, expect, beforeAll, beforeEach } from 'vitest'

import { Solid } from '@archiyou/meshup'
import { Modeler } from '../../../src/modeler/Modeler'
import type { ArchiyouModules } from '../../../src/types'

/**
 * Binary STL export for the Modeler pipeline: all scene meshes are merged into a
 * single STL by concatenating their triangle records. See Modeler.toSTL().
 */
describe('Modeler STL export', () =>
{
    let modeler: Modeler

    beforeAll(async () =>
    {
        modeler = new Modeler()
        await modeler.load()
        modeler.setArchiyou({ modeler } as unknown as ArchiyouModules)
    })

    beforeEach(() => { modeler.reset() })

    const numTriangles = (stl: Uint8Array): number =>
        new DataView(stl.buffer, stl.byteOffset, stl.byteLength).getUint32(80, true)

    it('returns null on an empty scene', () =>
    {
        expect(modeler.toSTL()).toBeNull()
    })

    it('exports a single box as a well-formed binary STL', () =>
    {
        modeler.box(10, 10, 10)

        const stl = modeler.toSTL() as Uint8Array
        expect(stl).toBeInstanceOf(Uint8Array)

        const tris = numTriangles(stl)
        expect(tris).toBeGreaterThanOrEqual(12) // a box tessellates to >= 12 triangles
        expect(stl.byteLength).toBe(84 + tris * 50)
    })

    it('merges all meshes in the scene into one STL', () =>
    {
        modeler.box(10, 10, 10)
        const one = numTriangles(modeler.toSTL() as Uint8Array)

        modeler.reset()
        modeler.box(10, 10, 10)
        modeler.box(10, 10, 10).move(50, 0, 0)
        const two = numTriangles(modeler.toSTL() as Uint8Array)

        expect(two).toBe(one * 2)
    })

    it('skips 2D-only scenes (no meshes)', () =>
    {
        modeler.rect(10, 10)
        expect(modeler.toSTL()).toBeNull()
    })
})

/** AMF export — see Modeler.toAMF(). One <object> per scene mesh in one document. */
describe('Modeler AMF export', () =>
{
    let modeler: Modeler

    beforeAll(async () =>
    {
        modeler = new Modeler()
        await modeler.load()
        modeler.setArchiyou({ modeler } as unknown as ArchiyouModules)
    })

    beforeEach(() => { modeler.reset() })

    it('returns null when the scene has no meshes', () =>
    {
        expect(modeler.toAMF()).toBeNull()

        modeler.rect(10, 10)
        expect(modeler.toAMF()).toBeNull()
    })

    it('exports one object per mesh in a single document with the modeler units', () =>
    {
        modeler.box(10, 10, 10)
        modeler.box(10, 10, 10).move(50, 0, 0)

        const amf = modeler.toAMF() as string
        expect(amf.startsWith('<?xml')).toBe(true)
        expect(amf).toContain('<amf unit="millimeter" version="1.1">')
        expect(amf.trim().endsWith('</amf>')).toBe(true)

        // exactly two objects, renumbered to integer ids, each with its own mesh
        expect([...amf.matchAll(/<object id="(\d+)"/g)].map(m => m[1])).toEqual(['0', '1'])
        expect([...amf.matchAll(/<\/object>/g)].length).toBe(2)
        expect([...amf.matchAll(/<mesh>/g)].length).toBe(2)
        // no nested/duplicated document headers from the per-mesh exports
        expect([...amf.matchAll(/<amf /g)].length).toBe(1)
        expect([...amf.matchAll(/<\?xml/g)].length).toBe(1)
    })

    it('maps the modeler units onto the AMF unit name', async () =>
    {
        const inchModeler = new Modeler('mesh', 'inch')
        await inchModeler.load()
        inchModeler.setArchiyou({ modeler: inchModeler } as unknown as ArchiyouModules)
        inchModeler.box(1, 1, 1)

        expect(inchModeler.toAMF()).toContain('<amf unit="inch"')
    })
})

/** OBJ export — see Modeler.toOBJ(). One `o` object per scene mesh in one document. */
describe('Modeler OBJ export', () =>
{
    let modeler: Modeler

    beforeAll(async () =>
    {
        modeler = new Modeler()
        await modeler.load()
        modeler.setArchiyou({ modeler } as unknown as ArchiyouModules)
    })

    beforeEach(() => { modeler.reset() })

    const rows = (obj: string, key: string): Array<Array<string>> =>
        obj.split('\n').filter(l => l.startsWith(`${key} `)).map(l => l.split(' ').slice(1))

    it('returns null when the scene has no meshes', () =>
    {
        expect(modeler.toOBJ()).toBeNull()

        modeler.rect(10, 10)
        expect(modeler.toOBJ()).toBeNull()
    })

    it('writes a box as 8 shared vertices and 12 triangles, with its unit in the header', () =>
    {
        modeler.box(10, 20, 30)
        const obj = modeler.toOBJ() as string

        expect(obj.split('\n')[0]).toBe('# Archiyou OBJ export, units: mm, up: Z')
        expect(rows(obj, 'v')).toHaveLength(8)
        expect(rows(obj, 'f')).toHaveLength(12)
        expect(rows(obj, 'f').every(f => f.length === 3)).toBe(true)
        expect(obj).not.toMatch(/NaN|-0(?![.\d])|\de[-+]/)
    })

    it('counts vertices through over the objects', () =>
    {
        modeler.box(10, 10, 10)
        modeler.box(10, 10, 10).move(50, 0, 0)
        const obj = modeler.toOBJ() as string

        expect(rows(obj, 'o')).toHaveLength(2)
        expect(rows(obj, 'v')).toHaveLength(16)
        const ids = rows(obj, 'f').map(f => f.map(Number))
        expect(new Set(ids.slice(0, 12).flat())).toEqual(new Set([1, 2, 3, 4, 5, 6, 7, 8]))
        expect(new Set(ids.slice(12).flat())).toEqual(new Set([9, 10, 11, 12, 13, 14, 15, 16]))
    })

    it('keeps an object name in one word', () =>
    {
        modeler.box(10, 10, 10).name('my left wall')
        expect(rows(modeler.toOBJ() as string, 'o')).toEqual([['my_left_wall']])
    })

    it('reads back with the same volume, concave faces and holes included', () =>
    {
        (modeler.box(100, 100, 50) as any)
            .subtract(modeler.box(60, 60, 60).move(50, 50, 0))
            .subtract(modeler.cylinder(10, 80).move(-25, -25, 0))
        // the cutters stay in the scene, so they are in the file too
        const volume = modeler.scene().shapes().toArray()
            .reduce((sum: number, s: any) => sum + s.volume(), 0)

        expect(Solid.fromOBJ(modeler.toOBJ() as string).volume()).toBeCloseTo(volume, 1)
    })
})
