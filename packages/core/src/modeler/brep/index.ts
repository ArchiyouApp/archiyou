/** Main module for Archiyou Brep */

import { loadKernel, getKernel } from './kernel'

export { getKernel }

//// INIT FUNCTION ////

/** Load the brep kernel (cadrs, WebAssembly). Safe to call more than once. */
export async function init():Promise<any>
{
    return loadKernel();
}


//// RE-EXPORTS ////

export * from './types'
export * from './kernel'
export * from './constants'
export * from './utils'
export * from './typeguards'
export * from './inputSchemas'
export * from './decorators'
export * from './Point'
export * from './Vector'
export * from './Bbox'
export * from './Shape'
export * from './ShapeCollection'
export * from './Vertex'
export * from './VertexCollection'
export * from './Edge'
export * from './Wire'
export * from './Face'
export * from './Shell'
export * from './Solid'
export * from './OBbox'



export * from './Exporter'
export * from './Selector'

/** Convenience type alias for the brep module namespace itself. */
export type Brep = typeof import('./index')
