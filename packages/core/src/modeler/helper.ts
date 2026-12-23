/**
 *  helper.ts — shapes that help to build a model and are no part of it: the hole a bolt
 *  needs, a guide, a cutter.
 *
 *      layer('hole').helper()                  // everything in this layer
 *      drill = cylinder(7, 200).helper()       // or one shape
 *
 *  They are hidden, so everything that leaves out hidden shapes leaves these out too. Unlike what
 *  is only hidden they come along with a component, in the group of their layer, and
 *  make.parts() never counts them:
 *
 *      bolt = $component('bolt').model().place(beam.select('F||top'))
 *      beam.subtract(bolt.hole)
 */

import * as meshup from '@archiyou/meshup'

/** Whether a shape is there to build with, not part of the model */
export const isHelper = (shape: any): boolean => shape?._helper === true

function markShape(shape: any, on: boolean): void
{
    shape._helper = on
    if (on) { shape.hide() }
    else { shape.show() }
}

/** A copy of a helper is one too */
export function copyHelper(from: any, to: any): void
{
    if (!isHelper(from)) { return }
    to._helper = true
    if (from.style?.visible === false) { to.hide?.() }
}

//// GROUPS ////

/** Give a collection a group per name of shapes it has: `bolt.hole`. A name that is a property or
 *  method of collections already is there with getGroup() only */
export function setGroups(collection: any, groups: Array<{ name: string, shapes: Array<any> }>): void
{
    const isTaken = (name: string): boolean => collection[name] !== undefined && !collection._groups.has(name)
    groups.filter(({ name, shapes }) => shapes.length && !isTaken(name)).forEach(({ name, shapes }) => collection.tagGroup(name, shapes))
    groups.filter(({ name, shapes }) => shapes.length && isTaken(name)).forEach(({ name, shapes }) =>
    {
        collection._groups.set(name, new meshup.ShapeCollection(...shapes))
    })
}

/** A copy of a collection has the groups of the original, of its own shapes */
export function copyGroups(from: any, to: any): void
{
    if (!from._groups?.size) { return }
    const copies = new Map<any, any>(from.toArray().map((shape: any, i: number) => [shape, to.toArray()[i]]))
    const groups = [...from._groups.entries()].map(([name, group]: [string, any]) =>
        ({ name, shapes: group.toArray().map((shape: any) => copies.get(shape)).filter(Boolean) }))
    setGroups(to, groups)
    if (from._layerGroups) { to._layerGroups = from._layerGroups }
}

//// METHODS ////

/** helper() for the shapes and collections of a kernel */
export function addHelperMethod(ShapeProto: any, CollectionProto: any): void
{
    ShapeProto.helper = function (this: any, on = true): any
    {
        markShape(this, on)
        return this
    }
    CollectionProto.helper = function (this: any, on = true): any
    {
        this.toArray().forEach((shape: any) => shape.helper(on))
        return this
    }
}
addHelperMethod(meshup.Shape.prototype, meshup.ShapeCollection.prototype)

const NodeProto = meshup.SceneNode.prototype as any
const inHelperLayer = (node: any): boolean => !!node && (node._helper === true || inHelperLayer(node.parent()))

NodeProto.helper = function (this: any, on = true): any
{
    this._helper = on
    this.visible(!on)
    this.shapes().forEach((shape: any) => markShape(shape, on))
    return this
}

// what is made in a helper layer later on is a helper too
const { addChild, setShape } = NodeProto
NodeProto.addChild = function (this: any, child: any): any
{
    addChild.call(this, child)
    if (inHelperLayer(this)) { child.shapes().forEach((shape: any) => markShape(shape, true)) }
    return this
}
NodeProto.setShape = function (this: any, shape: any, ...more: Array<any>): any
{
    const made = setShape.call(this, shape, ...more)
    if (shape && inHelperLayer(this)) { markShape(shape, true) }
    return made
}

// the size of a model is without them; the size of a hole itself (bolt.hole) is its own
const { bbox } = meshup.ShapeCollection.prototype as any
;(meshup.ShapeCollection.prototype as any).bbox = function (this: any, ...args: Array<any>): any
{
    const shapes = this.toArray()
    const own = shapes.filter((shape: any) => !isHelper(shape))
    return own.length === shapes.length || !own.length ? bbox.apply(this, args)
        : bbox.apply(new meshup.ShapeCollection(...own), args)?._fromShape(this)
}

declare module '@archiyou/meshup' {
    interface Shape {
        /** Make it a helper: a shape to build with that is no part of the model, like the hole
         *  a bolt needs. It is hidden, never counted by make.parts(), and comes along when the
         *  script is used as a component. `helper(false)` makes it an ordinary shape again.
         *
         *  @example
         *  beam = box(400, 60, 60)
         *  drill = cylinder(6, 100).helper()
         *  beam.subtract(drill)
         */
        helper(on?: boolean): this
    }
    interface ShapeCollection {
        /** Make every shape in it a helper, see Shape.helper() */
        helper(on?: boolean): this
    }
    interface SceneNode {
        /** Make a layer one of helpers, with all that is or comes in it: shapes to build with that are
         *  no part of the model. In a component's script this is how it hands over the hole it
         *  needs: `beam.subtract(bolt.hole)`.
         *
         *  @example
         *  layer('body'); cylinder(6, 100)
         *  layer('hole').helper(); cylinder(7, 100)
         */
        helper(on?: boolean): this
    }
}
