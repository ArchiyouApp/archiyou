/**
 *  annotationLayer.ts
 *
 *  The one place that answers "which annotations belong to these Shapes, and how do they get
 *  into a drawing". Both kernels and both exporters (SVG, DXF) go through here.
 *
 *  Why it lives in core: annotations ARE core (the Annotator). meshup is a standalone package
 *  that must never import core, so it only keeps the two-sided link intact and calls the
 *  annotation's own toSVG()/toShape() structurally. brep is core's own kernel and imports
 *  this directly. Between them they used to hold two copies of this logic, which is how brep
 *  came to draw every dimension twice while meshup deduped.
 */

import type { SVGLayer } from '../exporters/SVGExporter'
import type { Projector } from '../modeler/utils'
import type { UnitSystem, ImperialNotation } from '../units/UnitConverter'
import type { ModelUnits } from '../modeler/types'
import { conflictsOf, layoutAnnotations, unionOf } from './layout'
import type { Bounds, CalloutLayout, Conflict, Drawn, Placement, XY } from './layout'

/** How annotations write their values, when the drawing says so rather than the run */
export interface AnnotationFormat
{
    unitSystem?:UnitSystem
    notation?:ImperialNotation
    /** The unit bare metric numbers are written in (a document's mm); unset is the model's */
    unit?:ModelUnits
}

/** Where the annotations of a drawing go that are placed together — the rows of dimension
 *  lines and their values, the labels near their anchors, then the callouts around all of
 *  it — each clear of the others. See layout/layoutAnnotations.
 *
 *  @param outline points around the line-work, in SVG space (y down)
 *  @param drawing the lines of the line-work itself, in the same space, when known
 *  @returns per annotation its place, for its toSVG({ placement })
 */
export function annotationPlacements(annotations:Array<any>, outline:Array<XY>,
    draw:{ unitsPerMm?:number, drawingSize?:number, projector?:Projector, calloutLayout?:CalloutLayout,
           dimSpacingMm?:number, format?:AnnotationFormat }, drawing?:Array<[XY, XY]>):Map<any, Placement>
{
    const placeables = (annotations ?? [])
        .map(a => [a, a?.toPlaceable?.(draw)] as [any, any])
        .filter(([, p]) => !!p);
    if(!placeables.length){ return new Map() }

    const placed = layoutAnnotations(placeables.map(([, p]) => p), { outline, drawing });
    return new Map(placeables
        .map(([a, p]) => [a, placed.get(p.id)] as [any, Placement|undefined])
        .filter((e):e is [any, Placement] => !!e[1]));
}

/** Annotations linked to a Shape or a ShapeCollection of EITHER kernel, deduped.
 *
 *  The same annotation is reachable from both ends — a dimension line links itself to the
 *  Shape it measures (DimensionLine.link) and the Annotator adds it to the collection it
 *  dimensioned — so the lists overlap by design and must be merged, not concatenated.
 *
 *  Shapes and collections answer this differently in each kernel:
 *    - meshup Shape           → annotations() (method, over _annotations)
 *    - brep Shape             → annotations (plain array property)
 *    - both ShapeCollections  → getAnnotations() (own + member Shapes')
 */
export function collectAnnotations(o:any):Array<any>
{
    if(!o || typeof o !== 'object'){ return [] }

    const found:Array<any> = [];

    // A collection knows how to gather its members' annotations as well as its own.
    if(typeof o.getAnnotations === 'function')
    {
        const fromCollection = o.getAnnotations();
        if(Array.isArray(fromCollection)){ found.push(...fromCollection) }
    }
    else
    {
        // A single Shape. meshup exposes a method, brep a property — accept both, and read
        // the collection-ish `shapes` array too so a collection without getAnnotations()
        // (an older or foreign one) still gives up what its members carry.
        const own = (typeof o.annotations === 'function') ? o.annotations() : o.annotations;
        if(Array.isArray(own)){ found.push(...own) }

        const members = Array.isArray(o.shapes) ? o.shapes : null;
        members?.forEach((s:any) =>
        {
            const a = (typeof s?.annotations === 'function') ? s.annotations() : s?.annotations;
            if(Array.isArray(a)){ found.push(...a) }
        });
    }

    found.push(...regroupedAnnotations(o, found));

    return [...new Set(found.filter(Boolean))];
}

/** The Shapes a drawable holds, whichever kernel and shape of API it came from. */
function shapesOf(o:any):Array<any>|null
{
    const s = (typeof o?.shapes === 'function') ? o.shapes() : o?.shapes;
    if(Array.isArray(s)){ return s }
    if(Array.isArray(s?.toArray?.())){ return s.toArray() }
    return null;
}

/** The Annotator that owns the global annotation list, reached from a drawable. */
function annotatorOf(o:any, shapes:Array<any>):any
{
    const from = (x:any) => x?._modeler?.modules?.annotator ?? x?._ay?.annotator;
    return from(o) ?? shapes.map(from).find(Boolean);
}

/** Annotations that belong to this drawing but hang off a collection it no longer IS.
 *
 *  A dimension links itself to the collection it measured, not to that collection's member
 *  Shapes. group()/collection()/add() re-parent the Shapes into a NEW collection and leave
 *  the annotations behind on the old one — so the doc-pipeline idiom
 *
 *      tableTop.autoDim(...);  elevations = group(tableTop, frame)
 *
 *  drew every dimension when the view was handed `tableTop`, and none at all when it was
 *  handed `elevations`: the geometry moved and its dimensions did not follow.
 *
 *  Resolved by MEMBERSHIP rather than by the link: an annotation on another collection is
 *  this drawing's when every Shape that collection holds is in this drawing. `every`, not
 *  `some` — a view showing one beam of a dimensioned frame is not showing that frame, and
 *  should not inherit measurements that run off its edge.
 */
function regroupedAnnotations(o:any, already:Array<any>):Array<any>
{
    const shapes = shapesOf(o);
    if(!shapes || shapes.length === 0){ return [] }

    const annotator = annotatorOf(o, shapes);
    const global = annotator?.getAnnotations?.();
    if(!Array.isArray(global) || global.length === 0){ return [] }

    const seen = new Set(already);
    const mine = new Set(shapes);

    return global.filter((a:any) =>
    {
        if(!a || seen.has(a)){ return false }

        const linked = a.linkedTo;
        if(!linked){ return false }
        if(mine.has(linked)){ return true } // linked straight to a Shape of this drawing

        const linkedShapes = shapesOf(linked);
        return !!linkedShapes && linkedShapes.length > 0 && linkedShapes.every(s => mine.has(s));
    });
}

//// DIMENSION ROWS ////

/** The distance between rows of dimension lines on paper, and of the first row from the
 *  drawing (mm), when the Annotator cannot be reached. See Annotator.DIMENSION_ROW_SPACING_MM. */
export const DIMENSION_ROW_SPACING_MM = 7

/** Run `fn` with a dimension line at the offset its row gave it, if it has one, and put it back after */
function atOffset<T>(a:any, offset:number|undefined, fn:() => T):T
{
    return (offset !== undefined && typeof a?._atOffset === 'function') ? a._atOffset(offset, fn) : fn();
}

/** Draw annotations as one layer of a drawing.
 *
 *  Annotations draw THEMSELVES — they are core objects that already write SVG in the same
 *  y-flipped space the geometry is written in. This only asks them, places together the ones
 *  that are placed together first, and reports the box of everything they drew, texts
 *  included (svgExtent), so the frame can hold it: a dimension line sits OUTSIDE the geometry
 *  it measures by design, and would otherwise be cropped away.
 *
 *  @param unitsPerMm model units per page millimeter, when the drawing has a known scale —
 *      annotations size their text, arrowheads and line weight in real millimeters from it.
 *  @param drawingSize the drawing's largest side, used instead when there is no page.
 *  @param format how values are written, when the drawing has a unit system of its own.
 */
export function annotationLayer(
    given:Array<any>,
    options?:{ unitsPerMm?:number, drawingSize?:number, projector?:Projector, format?:AnnotationFormat,
               layout?:{ outline:Array<XY>, calloutLayout?:CalloutLayout, dimSpacingMm?:number, drawing?:Array<[XY, XY]> },
               check?:boolean }):SVGLayer & { conflicts?:Array<Conflict> }
{
    const to = options?.projector;
    const base = { drawingSize: options?.drawingSize, unitsPerMm: options?.unitsPerMm, projector: to, format: options?.format };
    // two annotations drawn the same way on the same spot are drawn once
    const annotations = drawnOnce(given ?? [], base);
    // the labels (a part's letter) last, so they are drawn over the dimension lines and their values
    const isLabel = (a:any) => a?._type === 'label';
    const ordered = [...annotations.filter(a => !isLabel(a)), ...annotations.filter(isLabel)];

    // what is placed together is placed first, around the drawing; each then draws itself there
    const placements = options?.layout
        ? annotationPlacements(annotations, options.layout.outline,
            { unitsPerMm: options.unitsPerMm, drawingSize: options.drawingSize, projector: to,
              calloutLayout: options.layout.calloutLayout, dimSpacingMm: options.layout.dimSpacingMm,
              format: options.format }, options.layout.drawing)
        : new Map<any, Placement>();

    const drawn = ordered.map(a =>
    {
        // a dimension in a row is drawn at its row's offset, and keeps its own afterwards
        const placement = placements.get(a);
        return atOffset(a, placement?.offset, () =>
        {
            const draw = { drawingSize: options?.drawingSize, unitsPerMm: options?.unitsPerMm,
                           projector: to, format: options?.format,
                           placement, calloutLayout: options?.layout?.calloutLayout };
            const svg = a?.toSVG?.(draw);
            if(typeof svg !== 'string' || svg.length === 0){ return null }
            return { svg, extent: (a.svgExtent?.(draw) as Bounds|null) ?? shapeExtent(a, to),
                     parts: options?.check ? (a.svgParts?.(draw) as Drawn|null) ?? null : null };
        });
    }).filter((d):d is { svg:string, extent:Bounds|null, parts:Drawn|null } => !!d);

    return {
        elements: drawn.map(d => d.svg),
        box: drawn.reduce((box:Bounds|null, d) => unionOf(box, d.extent), null),
        cssClass: drawn.length ? 'annotations' : undefined,
        // what still lies on something else, as drawn; touching (a fiftieth of a millimeter on
        // the page) is not lying on
        ...(options?.check ? { conflicts: conflictsOf(drawn.flatMap(d => d.parts ? [d.parts] : []),
                                   checkTolerance(options.unitsPerMm, options.drawingSize)) } : {}),
    };
}

/** Annotations drawn the same way on the same spot, once: the first of them (see
 *  BaseAnnotation.drawnKey). A script that dimensions two openings at one height draws the
 *  same dimensions twice, one exactly over the other. */
function drawnOnce(annotations:Array<any>, draw:any):Array<any>
{
    const seen = new Set<string>();
    return annotations.filter(a =>
    {
        const key = a?.drawnKey?.(draw) ?? null;
        if(key === null){ return true }
        if(seen.has(key)){ return false }
        seen.add(key);
        return true;
    });
}

/** How far two things drawn may lie into each other and still only touch: a fiftieth of a
 *  millimeter on the page, or of the drawing's size without a page */
function checkTolerance(unitsPerMm?:number, drawingSize?:number):number
{
    return unitsPerMm ? 0.02 * unitsPerMm : drawingSize ? drawingSize / 10000 : 0;
}

/** The box of an annotation that does not say what it draws: its shape's, in the drawing's
 *  SVG space. SVG's y axis points down: model y [min,max] is svg y [-max,-min]. A drawing taken
 *  from another plane turns the box with everything else, and a turned box is not its own min
 *  and max: the eight corners are, so those are what is measured. */
function shapeExtent(a:any, to?:Projector):Bounds|null
{
    const bb = a?.toShape?.()?.bbox?.();
    const min = bb?.min?.(); const max = bb?.max?.();
    if(typeof min?.x !== 'number' || typeof max?.x !== 'number'){ return null }
    return to ? boxOfCorners(min, max, to) : { minX: min.x, minY: -max.y, maxX: max.x, maxY: -min.y };
}

/** SVG extents of a model-space box seen in the drawing's plane. Every corner is projected,
 *  because a rotated box's extent is not the projection of its min and max. */
function boxOfCorners(min:any, max:any, to:Projector):{ minX:number, minY:number, maxX:number, maxY:number }
{
    const xs:Array<number> = []; const ys:Array<number> = [];
    [min.x, max.x].forEach(x => [min.y, max.y].forEach(y => [min.z ?? 0, max.z ?? 0].forEach(z =>
    {
        const p = to.point({ x, y, z });
        xs.push(p.x); ys.push(-p.y); // SVG's y axis points down
    })));
    return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}
