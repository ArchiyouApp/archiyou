/**
 * fromMesh.ts — what the shapes of the mesh kernel are made of, for read.ts.
 *
 * Everything the kernel hands out is a copy of ours: freed once read, as what is left to the
 * garbage collector makes every next call slower.
 */

import * as meshup from '@archiyou/meshup'
import { dot, meshFaces, newell, polygonFace, type PlanarFace } from '../../exporters/exportGeometry'
import type { CurveInfo } from './build'
import type { LoopCorner, Reading, TopologyKernel } from './read'
import type { Point3 } from './Topology'

/** A kernel point, read and freed */
function taken(p: any): Point3
{
    const at: Point3 = [p.x, p.y, p.z]
    p.free?.()
    return at
}

function readFace(face: PlanarFace, source: number, into: Reading, loose: boolean): void
{
    const normal = newell(face.outer)
    // holes run the other way round: their area comes off
    const holes = (face.holes ?? []).map(hole => dot(newell(hole), normal) > 0 ? [...hole].reverse() : hole)
    into.face([face.outer, ...holes].map(loop => loop.map((at): LoopCorner => ({ at: at as Point3 }))), source, undefined, loose)
}

/** A curve by its pieces: every straight leg a line, every arc or spline one curved line */
function readCurve(curve: any, source: number, into: Reading): void
{
    const inner = curve.inner()
    const spans = curve.isCompound() ? inner.spans() as any[] : [inner]
    const legs = (points: Point3[]) => points.slice(1).forEach((p, i) => into.line(points[i], p, source))
    spans.forEach((span: any) =>
    {
        if (span.degree() === 1) { legs((span.controlPoints() as any[]).map(taken)) }
        else if (into.pieces) { legs((span.tessellate() as any[]).map(taken)) }
        else
        {
            // a copy, as the shape may be moved or cut before anybody asks for it
            const piece = (meshup.Curve as any).fromCsgrs(span.clone())
            const info: CurveInfo = { length: piece.length(), make: () => piece._copy() }
            const at = (p: any): Point3 => [p.x, p.y, p.z]
            into.line(at(piece.start()), at(piece.end()), source, at(piece.pointAtPerc(0.5)), info)
        }
        if (span !== inner) { span.free() }
    })
}

export const meshKernel: TopologyKernel =
{
    read(shape: any, into: Reading): boolean
    {
        if (shape instanceof meshup.Solid)
        {
            const source = into.source(shape)
            meshFaces(shape, 1, into.merge).forEach(face => readFace(face, source, into, true))
            return true
        }
        if (shape instanceof meshup.Polygon)
        {
            readFace(polygonFace(shape.inner()), into.source(shape), into, false)
            return true
        }
        if (shape instanceof meshup.Curve)
        {
            readCurve(shape, into.source(shape), into)
            return true
        }
        if (shape instanceof meshup.Vertex)
        {
            into.source(shape)
            into.vertex([(shape as any).x, (shape as any).y, (shape as any).z])
            return true
        }
        return false
    },

    make: {
        vertex: at => new meshup.Vertex(at),
        line: (from, to) => meshup.Curve.Line(from, to),
        face: (outer, holes) => holes.reduce((polygon, hole) => polygon.addHole(hole), meshup.Polygon.from(outer)),
        solid: faces => meshup.Solid.fromPolygons(faces),
        collection: shapes => new meshup.ShapeCollection(shapes),   // as one array: one by one is slow for thousands
    },
}
