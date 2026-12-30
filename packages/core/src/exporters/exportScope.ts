/**
 *  exportScope.ts: which shapes of a scene an export takes. The flags are the same for every
 *  format, as options of a Modeler method or of an output path:
 *
 *      modeler.toSTL({ includeHelpers: true })
 *      'default/model/stl?includeHelpers=true'
 *
 *  A shape is one of three: a helper (see modeler/helper.ts), hidden (by itself or by a layer it
 *  is in), or visible. Each has its own flag.
 */

import * as meshup from '@archiyou/meshup'

import { isHelper } from '../modeler/helper'
import { isVisible } from './exportStyle'

//// TYPES ////

export interface ExportScopeOptions
{
    /** Take the visible shapes. Default true; false leaves only what the other flags ask for,
     *  like the drill holes: `{ includeVisible: false, includeHelpers: true }` */
    includeVisible?: boolean
    /** Take hidden shapes, and shapes in hidden layers. Default false. A GLB has them by default,
     *  switched off, so that a viewer can show them */
    includeHidden?: boolean
    /** Take helpers: shapes to build with that are no part of the model, like the hole of a bolt.
     *  Default false; a GLB has them by default, as its hidden shapes */
    includeHelpers?: boolean
    /** Hidden shapes and helpers both, for a flag that is not given itself. Default false */
    all?: boolean
}

export type ExportKind = 'visible' | 'hidden' | 'helper'

/** Whether an export takes the shape of a node */
export type ExportFilter = (node: any, shape: any) => boolean

//// FUNCTIONS ////

const inHiddenLayer = (node: any): boolean => !!node && (!isVisible(node) || inHiddenLayer(node.parent?.()))

/** What a shape is to an export. As in the viewer, a shape in a hidden layer is hidden */
export function exportKind(node: any, shape: any): ExportKind
{
    if (isHelper(shape)) { return 'helper' }
    return isVisible(shape) && !inHiddenLayer(node) ? 'visible' : 'hidden'
}

/** The filter that the flags ask for */
export function exportFilter(options: ExportScopeOptions = {}): ExportFilter
{
    const takes: Record<ExportKind, boolean> = {
        visible: options.includeVisible ?? true,
        hidden: options.includeHidden ?? options.all ?? false,
        helper: options.includeHelpers ?? options.all ?? false,
    }
    return (node, shape) => takes[exportKind(node, shape)]
}

/** Only the flags of a set of export options */
export function scopeOptionsOf(options: ExportScopeOptions = {}): ExportScopeOptions
{
    const { includeVisible, includeHidden, includeHelpers, all } = options
    const given = Object.entries({ includeVisible, includeHidden, includeHelpers, all })
        .filter(([, value]) => value !== undefined)
    return Object.fromEntries(given)
}

/** Whether any of the flags is given */
export const hasScopeOptions = (options?: ExportScopeOptions): boolean => Object.keys(scopeOptionsOf(options)).length > 0

/** The shapes an export takes, in scene order */
export function scopedShapes(root: any, options?: ExportScopeOptions): Array<any>
{
    const takes = exportFilter(options)
    return [root, ...root.descendants()]
        .filter((node: any) => node.hasShape() && takes(node, node.shape()))
        .map((node: any) => node.shape())
}

/** Whether there is anything under a node that an export takes */
export function hasScopedShapes(node: any, takes: ExportFilter): boolean
{
    const shape = node.shape?.()
    return (!!shape && takes(node, shape)) || (node.children?.() ?? []).some((child: any) => hasScopedShapes(child, takes))
}

/** The scene with only the shapes an export takes, for an exporter that writes a whole scene.
 *  Shapes are referenced, not moved: the scene itself stays whole. Nodes have the name they have
 *  in a path ('Solid[1]'), so a path is the same when a node beside it is left out.
 *  @param show make all of it visible, for a format that has no way to switch a shape on */
export function scopedScene(root: any, options?: ExportScopeOptions, show = false): meshup.SceneNode
{
    const takes = exportFilter(options)
    const build = (source: any, name: string): meshup.SceneNode =>
    {
        const node = new meshup.SceneNode(name)
        node.setStyle({ ...source.style.explicitData(), ...(show ? { visible: true } : {}) })

        const children: Array<any> = source.children()
        const names = meshup.SceneNode._siblingDisplayNames(children)
        children
            .map((child, i) => ({ child, name: names[i] }))
            .filter(({ child }) => hasScopedShapes(child, takes))
            .forEach(({ child, name }) => node.addChild(build(child, name)))

        // not setShape(): that would take the shape out of the scene
        const shape = source.shape()
        if (shape && takes(source, shape)) { (node as any)._shape = shape }
        return node
    }
    return build(root, root.name)
}
