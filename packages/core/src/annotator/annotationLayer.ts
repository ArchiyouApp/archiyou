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

/** How annotations write their values, when the drawing says so rather than the run */
export interface AnnotationFormat
{
    unitSystem?:UnitSystem
    notation?:ImperialNotation
    /** The unit bare metric numbers are written in (a document's mm); unset is the model's */
    unit?:ModelUnits
}

/** Room around the annotations, in page millimeters, when nothing better is known.
 *  Three times the default 4mm value text — see annotationMarginMm(). */
export const ANNOTATION_MARGIN_MM = 12

/** Fallbacks for a label's reach, when the Annotator carrying the real settings cannot be
 *  reached. Mirror Annotator.LABEL_LEADER_LENGTH_MM / LABEL_TEXT_SIZE_MM. */
const LABEL_LEADER_MARGIN_MM = 8
const LABEL_TEXT_MARGIN_MM = 2.5

/** Room a drawing's annotations need beyond their own extents, in page millimeters.
 *
 *  A dimension line reports the box of the LINE. Its value text sits at the middle of that
 *  line and its arrowheads straddle the ends, so both stick out past it — by an amount that
 *  follows the text size, not a fixed number of millimeters. Derived rather than fixed so
 *  that raising `annotator.DIMENSION_TEXT_SIZE_MM` cannot quietly start clipping labels;
 *  set `DIMENSION_MARGIN_MM` to pin it.
 *
 *  A LABEL reaches further still: it reports only its anchor (see Label.toShape) and hangs a
 *  text box, and sometimes a leader, off it. Pass the annotations actually being drawn and
 *  that extra room is included — but ONLY when a label is among them, so a drawing carrying
 *  nothing but dimensions is framed exactly as it always was. Called without them, this
 *  answers the dimension question alone, which is what every existing caller meant.
 *
 *  The leader is counted only when one is actually drawn. A label sitting ON the thing it
 *  names — the page's default, see AnnotatorLabel — reaches no further than its own box, and
 *  reserving a leader's length for it shrinks every drawing on the page for nothing.
 */
export function annotationMarginMm(annotator?:any, annotations?:Array<any>):number
{
    const explicit = annotator?.DIMENSION_MARGIN_MM;
    if(typeof explicit === 'number' && explicit >= 0){ return explicit }

    const textMm = annotator?.DIMENSION_TEXT_SIZE_MM;
    const dimensionMm = (typeof textMm === 'number' && textMm > 0) ? textMm * 3 : ANNOTATION_MARGIN_MM;

    const labels = (annotations ?? []).filter(a => a?._type === 'label');
    if(!labels.length){ return dimensionMm }

    const leaderMm = annotator?.LABEL_LEADER_LENGTH_MM;
    const labelTextMm = annotator?.LABEL_TEXT_SIZE_MM;

    const drawsLeader = labels.some(a => a.line && !a._isLabelOnly?.());
    const reachMm = !drawsLeader ? 0
        : labels.reduce((longest:number, a:any) =>
            Math.max(longest, (typeof a.length === 'number' && a.length > 0) ? a.length
                : (typeof leaderMm === 'number' && leaderMm > 0) ? leaderMm
                : LABEL_LEADER_MARGIN_MM), 0);

    const labelMm = reachMm
                  + ((typeof labelTextMm === 'number' && labelTextMm > 0) ? labelTextMm : LABEL_TEXT_MARGIN_MM) * 2;

    return Math.max(dimensionMm, labelMm);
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

type Side = 'left' | 'right' | 'bottom' | 'top'

/** The dimension lines of a drawing that run along one of its sides, in rows */
export interface DimensionRows
{
    /** Per side, the rows from the drawing outwards; each row the dimension lines on one line */
    sides: Record<Side, Array<Array<{ dim:any, coord:number }>>>
    /** Every dimension line in a row: what a view frames by rows, not by where it is in the model */
    stacked: Set<any>
    /** The sides of the geometry, in model units (y up) */
    edges: { minX:number, maxX:number, minY:number, maxY:number }
}

/** Sort the dimension lines outside a drawing into rows per side, as the drawing will be read:
 *  the lines that lie on one line (a chain) are one row; rows go outwards in the order they
 *  were made (their distance in the model), shorter ones first at the same distance.
 *
 *  Only straight dimensions along x or y that lie outside the geometry are in a row: one
 *  across the drawing (an opening, dimensioned inside) stays where it was put.
 *
 *  @param geometryBox the line-work's box in SVG coordinates (y down)
 */
export function dimensionRows(annotations:Array<any>, geometryBox:{ minX:number, minY:number, maxX:number, maxY:number }):DimensionRows
{
    const edges = { minX: geometryBox.minX, maxX: geometryBox.maxX, minY: -geometryBox.maxY, maxY: -geometryBox.minY };
    const tolerance = Math.max(edges.maxX - edges.minX, edges.maxY - edges.minY) * 1e-6 + 1e-9;
    const found = (annotations ?? []).flatMap((dim:any) =>
    {
        if(dim?._type !== 'dimensionLine' || typeof dim._resolveOffsetComponents !== 'function'){ return [] }
        const c = dim._resolveOffsetComponents();
        const axis = Math.abs(c[0]) > 0.999 ? 'x' : Math.abs(c[1]) > 0.999 ? 'y' : null;
        if(!axis){ return [] }
        const sign = Math.sign(axis === 'x' ? c[0] : c[1]);
        const at = dim._calculatePoint('start');
        const end = dim._calculatePoint('end');
        const coord = axis === 'x' ? at.x : at.y;
        const edge = axis === 'x' ? (sign > 0 ? edges.maxX : edges.minX) : (sign > 0 ? edges.maxY : edges.minY);
        const out = (coord - edge) * sign;
        if(out < -tolerance){ return [] }  // across the drawing
        const side:Side = axis === 'x' ? (sign > 0 ? 'right' : 'left') : (sign > 0 ? 'top' : 'bottom');
        return [{ dim, side, coord, out, span: Math.hypot(end.x - at.x, end.y - at.y) }];
    });

    const sides = { left: [], right: [], bottom: [], top: [] } as DimensionRows['sides'];
    (['left', 'right', 'bottom', 'top'] as Array<Side>).forEach(side =>
    {
        const onSide = found.filter(f => f.side === side);
        // a row: the lines that lie on one line (to a hundredth of a model unit)
        const key = (f:{ out:number }) => Math.round(f.out * 100);
        const lines = [...new Set(onSide.map(key))].map(k => onSide.filter(f => key(f) === k));
        sides[side] = lines
            .sort((a, b) => a[0]!.out - b[0]!.out || Math.max(...a.map(f => f.span)) - Math.max(...b.map(f => f.span)))
            .map(row => row.map(f => ({ dim: f.dim, coord: f.coord })));
    });
    return { sides, stacked: new Set(found.map(f => f.dim)), edges };
}

/** How many rows deep the dimensions go on the deepest side, for the room a view leaves */
export function dimensionRowDepth(rows:DimensionRows):number
{
    return Math.max(0, ...Object.values(rows.sides).map(r => r.length));
}

/** The offsets that put each row of dimension lines `spacingMm` further from the drawing than
 *  the one before it, on paper: the first `spacingMm` from the geometry. Keyed by dimension line,
 *  in its own offset units, to be set while it is drawn (see annotationLayer's `offsets`). */
export function stackedOffsets(rows:DimensionRows, unitsPerMm:number, spacingMm:number):Map<any, number>
{
    const offsets = new Map<any, number>();
    const { edges } = rows;
    (Object.entries(rows.sides) as Array<[Side, DimensionRows['sides'][Side]]>).forEach(([side, sideRows]) =>
    {
        const sign = (side === 'right' || side === 'top') ? 1 : -1;
        const edge = side === 'left' ? edges.minX : side === 'right' ? edges.maxX : side === 'bottom' ? edges.minY : edges.maxY;
        sideRows.forEach((row, i) =>
        {
            const want = edge + sign * (i + 1) * spacingMm * unitsPerMm;
            row.forEach(({ dim, coord }) =>
            {
                const c = dim._resolveOffsetComponents();
                const along = Math.abs((side === 'left' || side === 'right') ? c[0] : c[1]) || 1;
                offsets.set(dim, (dim.offsetLength ?? 0) + (want - coord) * sign / along);
            });
        });
    });
    return offsets;
}

/** Where a dimension's value goes when the drawing places it, in the model's plane (y up) */
export interface DimensionLabelPlacement
{
    /** The middle of the value text */
    at:{ x:number, y:number }
    /** Where its leader starts: the middle of the line, or the end the value was moved past */
    from:{ x:number, y:number }
}

/** Run `fn` with the dimension line at its row's offset, if it has one, and put it back after */
function atOffset<T>(dim:any, offsets:Map<any, number>|undefined, fn:() => T):T
{
    const own = offsets?.has(dim) ? dim.offsetLength : undefined;
    if(own !== undefined){ dim.offsetLength = offsets!.get(dim) }
    try { return fn() }
    finally { if(own !== undefined){ dim.offsetLength = own } }
}

/** Where the values of short dimensions go when they would land on each other.
 *
 *  A dimension shorter than its value writes it beside the line, on a leader from its middle
 *  (see DimensionLine.toSVG). Each does that on its own, so two short ones next to each other
 *  in a chain (a double top plate: 38 and 38) put their values in the same place. Laid out
 *  per row instead, as a draughtsman would:
 *
 *    1. a crowded short dimension at the end of its row writes its value past that end, in
 *       line, where nothing else is: `→|38|← 38`;
 *    2. the other values beside the row are moved apart along it, as little as they can be,
 *       each on a leader from the middle of its own line.
 *
 *  Only the dimensions whose value moved get a placement; the rest are drawn as they were.
 *  In the model's plane, so for drawings without a projector.
 */
export function rowLabelPlacements(rows:DimensionRows, unitsPerMm:number,
    offsets?:Map<any, number>, format?:AnnotationFormat):Map<any, DimensionLabelPlacement>
{
    const placements = new Map<any, DimensionLabelPlacement>();
    (Object.entries(rows.sides) as Array<[Side, DimensionRows['sides'][Side]]>).forEach(([side, sideRows]) =>
    {
        const vertical = side === 'left' || side === 'right'; // the row runs along y
        const outward = (side === 'right' || side === 'top') ? 1 : -1;
        const point = (along:number, across:number) => vertical ? { x: across, y: along } : { x: along, y: across };

        sideRows.forEach(row =>
        {
            const items = row.map(({ dim }) => atOffset(dim, offsets, () =>
            {
                if(typeof dim._labelMetrics !== 'function'){ return null }
                const s = dim._calculatePoint('start'); const e = dim._calculatePoint('end');
                const [a, b] = vertical ? [s.y, e.y] : [s.x, e.x];
                return { dim, lo: Math.min(a, b), hi: Math.max(a, b), mid: (a + b) / 2,
                         line: vertical ? s.x : s.y, ...dim._labelMetrics(unitsPerMm, format) as { width:number, fontSize:number, small:boolean } };
            })).filter(Boolean).sort((p, q) => p!.lo - q!.lo) as Array<RowItem>;
            if(items.length < 2){ return }

            const gap = items[0]!.fontSize * 0.25;
            const short = items.filter(i => i.small).sort((p, q) => p.mid - q.mid);
            const crowded = clusters(short.map(i => ({ members: [i], want: [i.mid], size: i.width })), gap)
                .filter(c => c.members.length > 1).flatMap(c => c.members);
            if(!crowded.length){ return }

            // 1. past the end of the row
            const first = items[0]!; const last = items[items.length - 1]!;
            const pastEnd = [first, last].filter((i, n) => crowded.includes(i) && (n === 0 || i !== first));
            pastEnd.forEach(i =>
            {
                const dir = (i === first) ? -1 : 1;
                const end = (i === first) ? i.lo : i.hi;
                placements.set(i.dim, { at: point(end + dir * (2 * gap + i.width / 2), i.line), from: point(end, i.line) });
            });

            // 2. apart along the row, beside it
            const beside = short.filter(i => !pastEnd.includes(i));
            clusters(beside.map(i => ({ members: [i], want: [i.mid], size: i.width })), gap).forEach(c =>
            {
                const start = c.want.reduce((t, w) => t + w, 0) / c.want.length - c.size / 2;
                c.members.reduce((at, i) =>
                {
                    const center = at + i.width / 2;
                    if(Math.abs(center - i.mid) > gap * 1e-3)
                    {
                        const across = i.line + outward * i.fontSize * i.dim._setting('DIMENSION_LEADER_LENGTH_FACTOR');
                        placements.set(i.dim, { at: point(center, across), from: point(i.mid, i.line) });
                    }
                    return at + i.width + gap;
                }, start);
            });
        });
    });
    return placements;
}

type RowItem = { dim:any, lo:number, hi:number, mid:number, line:number, width:number, fontSize:number, small:boolean }
type Cluster = { members:Array<RowItem>, want:Array<number>, size:number }

/** Values side by side along a line, merged where they would overlap: each cluster is centred
 *  on the middle of what its values want, and merging goes on until no two clusters touch. */
function clusters(list:Array<Cluster>, gap:number):Array<Cluster>
{
    const start = (c:Cluster) => c.want.reduce((t, w) => t + w, 0) / c.want.length - c.size / 2;
    const touch = list.findIndex((c, n) => n < list.length - 1 && start(c) + c.size + gap > start(list[n + 1]!));
    if(touch < 0){ return list }
    const [a, b] = [list[touch]!, list[touch + 1]!];
    const merged = { members: [...a.members, ...b.members], want: [...a.want, ...b.want], size: a.size + gap + b.size };
    return clusters([...list.slice(0, touch), merged, ...list.slice(touch + 2)], gap);
}

/** Draw annotations as one layer of a drawing.
 *
 *  Annotations draw THEMSELVES — they are core objects that already write SVG in the same
 *  y-flipped space the geometry is written in, and answer toShape() for their extents. This
 *  only asks them, and reports the room they need so the frame can grow: a dimension line
 *  sits OUTSIDE the geometry it measures by design, and would otherwise be cropped away.
 *
 *  @param unitsPerMm model units per page millimeter, when the drawing has a known scale —
 *      annotations size their text, arrowheads and line weight in real millimeters from it.
 *  @param drawingSize the drawing's largest side, used instead when there is no page.
 *  @param format how values are written, when the drawing has a unit system of its own.
 *
 *  NOTE: the box is the annotations' own extents, with no room added for the value text that
 *  sits at the middle of a dimension line. That margin is a property of the FRAME (it is
 *  quoted in page millimeters, and only the frame knows the scale), so the assembler adds it.
 */
export function annotationLayer(
    annotations:Array<any>,
    options?:{ unitsPerMm?:number, drawingSize?:number, projector?:Projector, format?:AnnotationFormat,
               offsets?:Map<any, number>, labels?:Map<any, DimensionLabelPlacement> }):SVGLayer
{
    const elements:Array<string> = [];
    let box:{ minX:number, minY:number, maxX:number, maxY:number } | null = null;
    const to = options?.projector;

    (annotations ?? []).forEach(a =>
    {
        // a dimension in a row is drawn at its row's offset, and keeps its own afterwards
        const [elem, bb] = atOffset(a, options?.offsets, () =>
        {
            const svg = a?.toSVG?.({ drawingSize: options?.drawingSize, unitsPerMm: options?.unitsPerMm,
                                     projector: to, format: options?.format, label: options?.labels?.get(a) });
            return [svg, (typeof svg === 'string' && svg.length) ? a.toShape?.()?.bbox?.() : null] as [any, any];
        });
        if(typeof elem !== 'string' || elem.length === 0){ return }
        elements.push(elem);

        const min = bb?.min?.(); const max = bb?.max?.();
        if(typeof min?.x !== 'number' || typeof max?.x !== 'number'){ return }

        // SVG's y axis points down: model y [min,max] is svg y [-max,-min]
        //
        // A drawing taken from another plane turns the box with everything else, and a turned
        // box is not its own min and max: the eight corners are, so those are what is measured.
        const b = to ? boxOfCorners(min, max, to) : { minX: min.x, minY: -max.y, maxX: max.x, maxY: -min.y };
        box = (!box) ? b : {
            minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY),
            maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY),
        };
    });

    return { elements, box, cssClass: elements.length ? 'annotations' : undefined };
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
