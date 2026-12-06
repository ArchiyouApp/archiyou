/**
 *  Mesh ↔ brep API SURFACE: does every public method a script can call on a meshup shape
 *  exist on its brep counterpart, and the other way round?
 *
 *  api-parity.test.ts pins a handful of names by hand; this one walks the prototypes of both
 *  kernels' classes (with the app-level methods from shapeAnnotations applied, as a script
 *  sees them) and snapshots the difference in api-surface.txt (refresh with `vitest -u`).
 *  A method added to one kernel and not the other shows up as a readable diff of that file.
 *
 *  Pairs: meshup Solid ↔ brep Solid, Curve ↔ Edge and Wire, Polygon ↔ Face, Vertex ↔ Vertex,
 *  ShapeCollection ↔ ShapeCollection, and the value classes Point, Vector, Bbox and OBbox.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { Modeler } from '../../../../src/modeler/Modeler'

/** Public methods along the prototype chain: functions not starting with `_`. */
function methodsOf(ctor: any): Set<string>
{
    const protos: any[] = []
    let p = ctor?.prototype
    while (p && p !== Object.prototype)
    {
        protos.push(p)
        p = Object.getPrototypeOf(p)
    }
    return new Set(protos.flatMap(proto => Object.getOwnPropertyNames(proto)
        .filter(name => name !== 'constructor' && !name.startsWith('_'))
        .filter(name =>
        {
            const d = Object.getOwnPropertyDescriptor(proto, name)
            return typeof d?.value === 'function'
        })))
}

const PAIRS: Array<[string, string, string[]]> = [
    ['Solid', 'Solid', ['Solid']],
    ['Curve', 'Edge', ['Edge']],
    ['Curve', 'Wire', ['Wire']],
    ['Polygon', 'Face', ['Face']],
    ['Vertex', 'Vertex', ['Vertex']],
    ['ShapeCollection', 'ShapeCollection', ['ShapeCollection']],
    ['Point', 'Point', ['Point']],
    ['Vector', 'Vector', ['Vector']],
    ['Bbox', 'Bbox', ['Bbox']],
    ['OBbox', 'OBbox', ['OBbox']],
]

describe('mesh ↔ brep API surface', () =>
{
    let mesh: any
    let brep: any

    beforeAll(async () =>
    {
        const m = new Modeler('mesh')
        await m.load()
        const b = new Modeler('brep')
        await b.load()
        mesh = (m as any)._kernels.mesh ?? (b as any)._kernels.mesh
        brep = (b as any)._kernels.brep
    }, 60_000)

    it('every pair of classes answers to the same methods, but for the listed gaps', () =>
    {
        const lines = PAIRS.map(([meshName, brepName]) =>
        {
            const m = methodsOf(mesh[meshName])
            const b = methodsOf(brep[brepName])
            const onlyMesh = [...m].filter(n => !b.has(n)).sort()
            const onlyBrep = [...b].filter(n => !m.has(n)).sort()
            const shared = [...m].filter(n => b.has(n)).length
            return [
                `== ${meshName} (mesh, ${m.size}) ↔ ${brepName} (brep, ${b.size}): ${shared} shared`,
                `   only on mesh (${onlyMesh.length}): ${onlyMesh.join(' ')}`,
                `   only on brep (${onlyBrep.length}): ${onlyBrep.join(' ')}`,
            ].join('\n')
        })
        expect(lines.join('\n\n') + '\n').toMatchFileSnapshot('./api-surface.txt')
    })
})
