/**
 *  ifcTag.ts — `.is('ifc:IfcWindow')`: what a shape, a group of shapes or a layer is in a
 *  building model, stated by the script instead of guessed.
 *
 *  IFC4Exporter classifies a scene by its names and shapes. Where that cannot know (a window frame
 *  named 'Frame', standing in a layer of openings instead of in a wall), the script says it: the
 *  exporter reads the tag before anything else (`node._is`, `shape._is`) and gives the node that
 *  entity. Everything below a tagged layer is a part of that element.
 *
 *  One implementation for both kernels: shapeAnnotations.ts puts these on meshup's Shape,
 *  ShapeCollection and SceneNode, the brep Shape and ShapeCollection call them from their own `is()`.
 */

/** What the exporter reads: the tag, or the tag with options for it */
export type IsTag = string | { tag: string; opts: Record<string, any> }

/** The tag as stored, checked: 'ifc:IfcWindow', 'ifc:window' or 'IfcWindow' */
function tagOf(tag: string, options?: Record<string, any>): IsTag
{
    if (typeof tag !== 'string' || !tag.trim())
    {
        throw new Error(`is(tag): give what it is as a text, like 'ifc:IfcWindow' or 'ifc:door', got ${JSON.stringify(tag)}`);
    }
    return options ? { tag: tag.trim(), opts: options } : tag.trim();
}

/** Tag one shape or one layer (a SceneNode) */
export function tagIs<T>(target: T, tag: string, options?: Record<string, any>): T
{
    (target as any)._is = tagOf(tag, options);
    return target;
}

/** Tag a collection: its own layer when it has one (a group, make.frame(), the pieces of a
 *  boolean), so it is one element with its shapes as parts; else every shape in it */
export function tagCollectionIs<T>(collection: T, tag: string, options?: Record<string, any>): T
{
    const col = collection as any;
    const value = tagOf(tag, options);
    if (col._layer)
    {
        col._layer._is = value;
    }
    else
    {
        (col.toArray?.() ?? []).forEach((shape: any) => { shape._is = value; });
    }
    return collection;
}
