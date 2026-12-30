/**
 * install.ts — shape.topology() and its short name shape.topo(), on both kernels.
 *
 * On the mesh kernel here, for the brep classes by Shape.ts and ShapeCollection.ts themselves.
 */

import * as meshup from '@archiyou/meshup'
import { shapesOf } from '../placing'
import { meshKernel } from './fromMesh'
import { addTopologyKernel, topologyOf, type TopologyOptions } from './read'
import type { Topology } from './Topology'

export function addTopologyMethods(proto: any): void
{
    proto.topology = proto.topo = function (this: any, options?: TopologyOptions): Topology
    {
        return topologyOf(shapesOf(this), options, this)
    }
}
addTopologyKernel(meshKernel)
;[meshup.Shape, meshup.ShapeCollection].forEach((Class: any) => addTopologyMethods(Class.prototype))

declare module '@archiyou/meshup' {
    interface Shape {
        /** What it is made of and how that hangs together: vertices, edges and faces that know their
         *  neighbours. `topo()` is short for it.
         *
         *  A snapshot: moving or cutting the shape afterwards does not change it.
         *
         *  @example
         *  t = box(100, 200, 300).topology()
         *  t.edges(e => e.length > 250).shapes().color('red')
         *  t.faces()[0].neighbours()
         */
        topology(options?: TopologyOptions): Topology
        /** Short for topology() */
        topo(options?: TopologyOptions): Topology
    }
    interface ShapeCollection {
        /** What the shapes are made of together: ends that meet are one vertex, edges that coincide
         *  one edge. With `{ rooms: true }` a flat drawing of lines gets a face for every region they
         *  enclose. `topo()` is short for it. See Shape.topology()
         *
         *  @example
         *  frame = collection(line([0, 0, 0], [0, 0, 300]), line([0, 0, 300], [400, 0, 300]))
         *  frame.topology().graph().bridges()
         */
        topology(options?: TopologyOptions): Topology
        /** Short for topology() */
        topo(options?: TopologyOptions): Topology
    }
}
