/**
 * fromBrep.ts — what the shapes of the B-rep kernel are made of, for read.ts.
 *
 * A face there can be curved and so can its edges, and one face can lie on both sides of an edge
 * (the seam of a cylinder). So a curved face brings its own normals and tangents, at the middle of
 * every edge, and edges are told apart by their middle too.
 *
 * Imports nothing of the brep classes, which import this: they hand over what is needed.
 */

import type { CurveInfo, FaceInfo } from './build'
import type { LoopCorner, Reading, TopologyKernel } from './read'
import type { Point3 } from './Topology'

export interface BrepClasses
{
    /** The kernel's functions */
    kernel: () => any
    /** A shape of a kernel shape */
    shape: (kShape: any) => any
    collection: (shapes: any[]) => any
}

const point = (p: ArrayLike<number>): Point3 => [p[0], p[1], p[2]]
const isStraight = (edge: any): boolean => edge.geomType() === 'LINE'

/** Straight pieces of a curved edge, none turning more than ten degrees */
function piecesOf(edge: any): Point3[]
{
    const tangents = Array.from({ length: 33 }, (_, i) => edge.tangentAt(i / 32) as Float64Array)
    const turn = tangents.slice(1).reduce((sum, t, i) => sum + Math.acos(Math.min(1, Math.max(-1, t[0] * tangents[i][0] + t[1] * tangents[i][1] + t[2] * tangents[i][2]))), 0)
    const count = Math.max(2, Math.ceil(turn / (Math.PI / 18)))
    return Array.from({ length: count + 1 }, (_, i) => point(edge.pointAt(i / count)))
}

export function brepKernel(classes: BrepClasses): TopologyKernel
{
    // a copy each time: the kernel shape stays ours, and shapes can be changed by who gets them
    const infoOf = (edge: any): CurveInfo => ({ length: edge.length(), make: () => classes.shape(edge.copy()) })

    const ring = (points: Point3[]) => classes.kernel().makePolygon(points.flat(), true)

    const readEdge = (edge: any, source: number, into: Reading): void =>
    {
        if (isStraight(edge)) { into.line(edge.start(), edge.end(), source) }
        else if (into.pieces) { piecesOf(edge).forEach((p, i, all) => { if (i) { into.line(all[i - 1], p, source) } }) }
        else { into.line(edge.start(), edge.end(), source, edge.pointAt(0.5), infoOf(edge)) }
    }

    const readFace = (face: any, source: number, into: Reading): void =>
    {
        const flat = face.geomType() === 'PLANE'
        const loops = [face.outerWire(), ...face.innerWires()].map((wire: any) => wire.subShapes('Edge') as any[])
        const edges = loops.flat()
        const curved = edges.map(edge => !isStraight(edge))
        const center = point(face.center())
        const info: FaceInfo = { normal: point(face.normalAt(flat ? center : [])), area: face.area(), center, flat, make: () => classes.shape(face.copy()) }
        if (!flat || curved.some(Boolean))
        {
            info.atEdges = Float64Array.from(edges.flatMap(edge => [...(flat ? info.normal : face.normalAt(edge.pointAt(0.5))), ...edge.tangentAt(0.5)]))
        }
        let at = 0
        const corners = loops.map(loop => loop.map((edge): LoopCorner => curved[at++]
            ? { at: point(edge.start()), middle: point(edge.pointAt(0.5)), curve: infoOf(edge) }
            : { at: point(edge.start()) }))
        into.face(corners, source, info)
    }

    return {
        read(shape: any, into: Reading): boolean
        {
            const kShape = shape?._kShape
            if (!kShape) { return false }
            const type = kShape.shapeType()
            const source = into.source(shape)
            if (type === 'Vertex') { into.vertex(kShape.center()) }
            else if (type === 'Edge') { readEdge(kShape, source, into) }
            else if (type === 'Wire') { kShape.subShapes('Edge').forEach((edge: any) => readEdge(edge, source, into)) }
            else { (type === 'Face' ? [kShape] : kShape.subShapes('Face')).forEach((face: any) => readFace(face, source, into)) }
            return true
        },

        make: {
            vertex: at => classes.shape(classes.kernel().makeVertex(...at)),
            line: (from, to) => classes.shape(classes.kernel().makeLine(from, to)),
            face: (outer, holes) => classes.shape(classes.kernel().makeFace(ring(outer), holes.map(ring))),
            solid: faces => classes.shape(classes.kernel().makeSolid(classes.kernel().makeShell(faces.map(face => classes.kernel().makeFace(ring(face), []))))),
            collection: shapes => classes.collection(shapes),
        },
    }
}
