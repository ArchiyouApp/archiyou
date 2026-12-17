/** Label Class
 *
 *  A free-text annotation anchored at a Shape's center. It has two renderers, and they
 *  work in different units:
 *
 *    - the VIEWER draws it as an HTML/CSS element floated over the WebGL canvas, reached
 *      through Annotator.label().fromShape() → getAnnotationsData() → GLB root
 *      extras.annotations. There `length` is screen pixels and `angle` screen degrees,
 *      because a floating box has no other unit.
 *    - a DOCUMENT draws it into the page SVG through toSVG() below, alongside dimension
 *      lines, via annotationLayer(). There it is sized in page millimeters from the
 *      Annotator's LABEL_*_MM settings — the same contract DimensionLine.toSVG() uses — so
 *      a label reads the same on an A4 whether it points at a dowel or at a truss.
 *
 *  toSVG() is why a label reaches paper at all: BaseAnnotation.toSVG() returns null, and
 *  annotationLayer() silently drops anything falsy, so before this a labelled drawing
 *  exported without a single label on it.
 *
 *  ## What a label is made of
 *
 *      shape       the box the text sits in: 'circle' (default) or 'rect'
 *      target      what marks the far end: 'circle' (default), 'arrow', or 'none'
 *      length      how far the label sits from the anchor
 *      angle       which way, in degrees: 0 is +x, 90 is up. Left unset, a drawing turns
 *                  the leader off up where something is in the way (layout/labels)
 *      turn        with an angle: that is the way it prefers, and a drawing may still turn it
 *      labelOnly   just the label — no leader, no marker
 *
 *  `labelOnly` is the one setting whose DEFAULT differs between the two renderers, and it is
 *  the medium that differs: on paper a circled letter can sit straight on the part it names
 *  and a leader from a dot to it is clutter, so paper draws the label alone; in the viewer the
 *  label floats over the geometry at whatever angle the model is turned to, and without a
 *  leader nothing ties it to a part. Set it and both renderers do as they are told.
 */

import { BaseAnnotation } from './AnnotatorBaseAnnotation'
import type { AnnotationDrawContext } from './AnnotatorBaseAnnotation'
import type { Placeable, Placement, Bounds, Drawn } from './layout'
import { turnedBoxBounds, reachOf, unionOf } from './layout'
import type { LabelData, LabelOptions, LabelShape, LabelTarget } from './types'
import type { PointLike, Point } from '@archiyou/meshup'
import type { AnyShape, AnyShapeOrCollection } from '../modeler/types'
import type { ArchiyouModules } from '../types'
import { svgLeader, svgArrow, svgCircleMarker, svgTextLabel, svgTextLabelSize } from './svgPrimitives'
import { DOC_DEFAULT_SVG_FONT_FAMILY } from '../constants'

/*  Fallbacks for a label's page sizes, used only when it cannot reach an Annotator (a label
    built outside the app, a unit test). The real settings live on the Annotator, where a
    script can change them. */
const LABEL_DEFAULTS = {
    LABEL_TEXT_SIZE_MM: 2.5,
    LABEL_LINE_WIDTH_MM: 0.15,
    LABEL_LEADER_LENGTH_MM: 8,
    LABEL_MARKER_SIZE_MM: 1.5,
    LABEL_ARROW_SIZE_MM: 2,
    LABEL_CIRCLE_MAX_CHARS: 3,
    DIMENSION_TEXT_CHAR_WIDTH_FACTOR: 0.6,
    DIMENSION_TEXT_PADDING_FACTOR: 0.5,
    DIMENSION_TEXT_HEIGHT_FACTOR: 1.2,
    DIMENSION_TEXT_BACKGROUND_COLOR: 'white' as string|null,
}

/*  The view width, in millimeters, that a drawing with no known scale is assumed to be
    drawn into. It is the one number that turns the millimeter settings above into model
    units when only the drawing's own size is known: `units = drawingSize * mm / 120`.
    Chosen to agree with DimensionLine's own fallbacks (0.15mm ↔ drawingSize/800,
    1.5mm ↔ drawingSize/80), so a label and a dimension on the same unscaled drawing come
    out in proportion to each other. */
const IMPLIED_VIEW_WIDTH_MM = 120

/** How many characters still read as a circled letter. Three covers 'A', 'AA' and '999' —
 *  every label scheme a manual numbers its parts with — and stops short of prose. */
export const LABEL_CIRCLE_MAX_CHARS = 3

/** The box a label's text goes in: what the script asked for, or — when it asked for nothing —
 *  a circle for text short enough to be one and a rectangle for anything longer.
 *
 *  A circle is CIRCUMSCRIBED about the text box (see svgTextLabel), so it grows with that
 *  box's diagonal: right for 'A' or '12', a balloon for 'Front left leg'. Hence the fallback.
 *
 *  It applies to the DEFAULT only. `shape: 'circle'` asked for explicitly is honoured at any
 *  length, because a script that says so means it — the choice is only being made here because
 *  nobody made it.
 *
 *  Shared rather than duplicated: the page and the viewer have to reach the same answer for
 *  the same label, and an instructable resolves it for its own labels the same way
 *  (Instruct._resolveLabels).
 */
export function labelShapeFor(text:string, shape?:LabelShape|null,
                              maxChars:number = LABEL_CIRCLE_MAX_CHARS):LabelShape
{
    if(shape){ return shape }
    return ((text ?? '').toString().trim().length <= maxChars) ? 'circle' : 'rect';
}

export class Label extends BaseAnnotation
{
    _initialized:boolean = false;
    position:Point;                 // anchor (shape center) in model coords
    targetShape:AnyShape = null;    // the shape this label is generated from
    linkedTo:any = null;            // main parent Shape/Collection
    class:string = null;            // extra CSS class for viewer styling
    shape:LabelShape = null;        // the box the text sits in. null = decided by its length
    target:LabelTarget = 'none';    // what marks the anchor end of the leader
    labelOnly:boolean = null;       // no leader, no marker. null = let the renderer decide
    line:boolean = false;           // leader line from anchor to label box
    length:number = null;           // leader length: screen px in the viewer, page mm on paper
    offset:number = 40;             // DEPRECATED: `length`, viewer-side only
    angle:number = 90;              // leader angle in deg (0 = +x, 90 = up on screen)
    _angleAuto:boolean = true;      // no angle asked for: a drawing's layout may turn the leader
    turn:boolean = false;           // an angle asked for, as a preference: the layout may still turn it
    _outward:boolean = false;       // and wants it away from the middle of the drawing (a manual's parts)
    /** The part it is on, as drawn in the projection it was carried into: its box there, in the
     *  projection's plane (y up). A letter without a leader may go anywhere inside it
     *  (layout/within). Null when it is not on a part, or the projection could not say. */
    _region:{ minX:number, minY:number, maxX:number, maxY:number }|null = null;
    circle:boolean = false;         // DEPRECATED: `target`
    param:string = null;            // name of bound parameter
    fill:string = null;             // fill of the box on paper (a filled badge); null: the background setting
    color:string = null;            // colour of the text on paper; null: black
    stroke:boolean = true;          // outline the box on paper

    /** `modules` before the position, as a DimensionLine takes them: a position given as
     *  [x,y,z] is made a Point with the modeler's classes */
    constructor(position:PointLike=null, value?:string, options?:LabelOptions, modules?:ArchiyouModules)
    {
        super('label');
        if(modules){ this.setArchiyou(modules); }

        if(position != null && value != null)
        {
            this.init(position, value, options);
        }
        else
        {
            console.warn(`Label::constructor(): Label not initialized. Use init(position,value,options) or fromShape(shape,value,options) later!`);
        }
    }

    static isLabel(o:any):boolean
    {
        return (typeof o === 'object') && o?._type === 'label';
    }

    /** (Re)init label */
    init(position:PointLike, value:string, options?:LabelOptions):this
    {
        if(position == null){ throw new Error(`Label::init(): Please supply an anchor position!`); }

        // Store a real kernel Point so toData()'s toArray() works (mirrors DimensionLine)
        this.position = ((position as any)?.toArray)
                            ? position as Point
                            : new this.classes.Point(position as any);
        this.value = (value ?? '').toString();
        this._initialized = true;
        this.setOptions(options ?? {});
        return this;
    }

    setOptions(o:LabelOptions):this
    {
        this.class = o?.class ?? this.class;
        this.shape = o?.shape ?? this.shape;
        this.labelOnly = o?.labelOnly ?? this.labelOnly;

        /*  `circle:true|false` was the whole of the target once, before there was an arrow to
            choose instead, and `arrow:true` was an alias for it from further back still — from
            when the marker WAS an arrowhead. Both still work, and `arrow` now means what it
            says. `target` wins when a script sets more than one. */
        this.target = o?.target
            ?? (o?.arrow ? 'arrow' : undefined)
            ?? ((o?.circle === undefined) ? this.target : (o.circle ? 'circle' : 'none'));
        this.circle = this.target === 'circle';

        this.length = o?.length ?? o?.offset ?? this.length;
        this.offset = o?.offset ?? o?.length ?? this.offset;
        this.angle = o?.angle ?? this.angle;
        this.turn = o?.turn ?? this.turn;
        if(o?.angle != null){ this._angleAuto = this.turn }
        this.fill = o?.fill ?? this.fill;
        this.color = o?.color ?? this.color;
        this.stroke = o?.stroke ?? this.stroke;

        // a leader is implied when any leader option is set
        const wantsLeader = o?.length != null || o?.offset != null
            || this.target !== 'none' || o?.circle === true || o?.labelOnly === false;
        this.line = o?.line ?? (wantsLeader ? true : this.line);

        return this;
    }

    /** Centralized creation: anchor a label at the Shape's bbox center */
    fromShape(shape:AnyShape, value:string, options?:LabelOptions):this
    {
        this.targetShape = shape;
        this.linkedTo = this._getParentShape(shape) ?? shape;
        if(this.linkedTo?.addAnnotations){ this.linkedTo.addAnnotations(this); } // two-sided link
        // Vertex → its own point; everything else → bbox center (mesh + brep)
        const anchor = ((shape as any).type === 'Vertex' && (shape as any).toPoint)
                            ? (shape as any).toPoint()
                            : (shape as any).bbox().center();
        return this.init(anchor, String(value), options);
    }

    /** This label in a projection of the shape it is on (an elevation, an isometry): the same
     *  label where its anchor lands, linked to the projection so a drawing of it shows it.
     *  Null when the projection cannot tell where a point lands. */
    projected(projection:AnyShapeOrCollection):Label|null
    {
        const at = (projection as any)?.toScreen?.(this.position);
        const annotator = this._archiyou?.annotator;
        if(!at || !annotator || !this._initialized){ return null }
        const label = annotator.label(at, String(this.value), {
            class: this.class ?? undefined, shape: this.shape ?? undefined, target: this.target, labelOnly: this.labelOnly,
            line: this.line, length: this.length ?? undefined,
            angle: (this._angleAuto && !this.turn) ? undefined : this.angle, turn: this.turn,
            fill: this.fill ?? undefined, color: this.color ?? undefined, stroke: this.stroke,
        }) as Label;
        label.linkedTo = projection as any;
        label._region = this._regionIn(projection);
        (projection as any)?.addAnnotations?.(label);
        return label;
    }

    /** The box of the part this label is on, as a projection draws it: its eight corners where
     *  they land. Null without a part, or a corner the projection cannot place. */
    _regionIn(projection:AnyShapeOrCollection):Label['_region']
    {
        const bbox = (this.targetShape as any)?.bbox?.();
        const [min, max] = [bbox?.min?.(), bbox?.max?.()];
        if(!min || !max){ return null }
        const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(i => (projection as any)?.toScreen?.(new this.classes.Point(
            (i & 1) ? max.x : min.x, (i & 2) ? max.y : min.y, (i & 4) ? (max.z ?? 0) : (min.z ?? 0))));
        if(corners.some(c => !c)){ return null }
        const xs = corners.map(c => c.x);
        const ys = corners.map(c => c.y);
        return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
    }

    /** Recurse parents to find the main parent Shape */
    _getParentShape(s:AnyShapeOrCollection):AnyShapeOrCollection|null
    {
        if(!s || (typeof s !== 'object')){ return null; }
        return ((s as any)._parent) ? this._getParentShape((s as any)._parent) : s;
    }

    update()
    {
        if(this.linkedTo?.bbox){ this.position = this.linkedTo.bbox().center(); }
    }

    /** Move this label along with the drawing it is linked to */
    translate(dx:number, dy:number=0, dz:number=0):this
    {
        this.position = new this.classes.Point(this.position.x + dx, this.position.y + dy, this.position.z + dz);
        const r = this._region;
        if(r){ this._region = { minX: r.minX + dx, minY: r.minY + dy, maxX: r.maxX + dx, maxY: r.maxY + dy } }
        return this;
    }

    //// EXPORTS ////

    /** An annotation setting, from the Annotator when one is reachable. */
    _setting<K extends keyof typeof LABEL_DEFAULTS>(name:K):typeof LABEL_DEFAULTS[K]
    {
        const value = (this._archiyou?.annotator as any)?.[name];
        return (value === undefined) ? LABEL_DEFAULTS[name] : value;
    }

    /** This label's on-page sizes, in the units the drawing is written in.
     *
     *  Same three-way contract as DimensionLine.toSVG(): `unitsPerMm` — how many model units
     *  make one millimeter ON THE PAGE — is the exact way and comes from a document view that
     *  knows its scale. `drawingSize` is for callers with no page, and gets the same result
     *  for a drawing fitted to a view (the view scale is page/drawing and these are
     *  drawing/N, so the two cancel). Fixed model units are the one thing that cannot work:
     *  right for a 200mm part, invisible on a 12m truss. */
    _svgSizes(options?:{ drawingSize?:number, unitsPerMm?:number })
    {
        const perMm = options?.unitsPerMm;
        const drawing = options?.drawingSize;
        const inUnits = (mm:number, fallback:number) =>
            perMm ? mm * perMm
          : drawing ? drawing * mm / IMPLIED_VIEW_WIDTH_MM
          : fallback;

        return {
            fontSize:   inUnits(this._setting('LABEL_TEXT_SIZE_MM'), 1),
            strokeW:    inUnits(this._setting('LABEL_LINE_WIDTH_MM'), 0.5),
            markerD:    inUnits(this._setting('LABEL_MARKER_SIZE_MM'), 1),
            /*  The 10-unit arrow glyph scaled to the asked-for width, the way
                DimensionLine.toSVG() sizes its own heads. */
            arrowScale: inUnits(this._setting('LABEL_ARROW_SIZE_MM'), 1) / 10,
            /*  `length` is in page millimeters here and screen pixels in the viewer — one
                name for the same measurement in each renderer's own unit (see the class
                header). With neither a scale nor a drawing size there is nothing to derive
                from, so the pixel figure is at least the right order of magnitude, which
                nothing else here would be. */
            leaderLen:  inUnits(this.length ?? this._setting('LABEL_LEADER_LENGTH_MM'),
                                this.length ?? this.offset ?? 40),
        };
    }

    /** The box this label's text goes in, with the default resolved. See labelShapeFor(). */
    _shape():LabelShape
    {
        return labelShapeFor(this.value as string, this.shape,
                             this._setting('LABEL_CIRCLE_MAX_CHARS'));
    }

    /** Whether this label draws a leader and a marker at all.
     *
     *  Left unset, the answer differs by renderer, and deliberately: on paper a label can sit
     *  ON the thing it names — a circled letter over a part is unambiguous and a leader from a
     *  dot to it is clutter — while in the viewer it floats over the geometry at whatever
     *  angle the model is turned to, and without a leader there is nothing tying it to a part.
     *  So paper defaults to the label alone, and the viewer to the full callout. */
    _isLabelOnly():boolean
    {
        return this.labelOnly ?? true;      // the SVG side; the viewer applies its own default
    }

    /** Where the text sits relative to the anchor, in SVG space.
     *
     *  `angle` is read exactly as the viewer reads it — degrees, 90 = up — and SVG's y axis
     *  points down, hence the negated sine. A label with no leader has its text on the
     *  anchor, which is what the viewer's leader-less label looks like too. */
    _svgTextOffset(leaderLen:number):[number, number]
    {
        if(!this.line || this._isLabelOnly()){ return [0, 0] }
        const a = (this.angle ?? 90) * Math.PI / 180;
        return [Math.cos(a) * leaderLen, -Math.sin(a) * leaderLen];
    }

    /** How its text box is drawn, and so how big it is */
    _textStyle()
    {
        return {
            shape: this._shape(),
            charWidthFactor: this._setting('DIMENSION_TEXT_CHAR_WIDTH_FACTOR'),
            paddingFactor: this._setting('DIMENSION_TEXT_PADDING_FACTOR'),
            heightFactor: this._setting('DIMENSION_TEXT_HEIGHT_FACTOR'),
        };
    }

    /** This label as the layout of a drawing sees it: a text on a leader that may turn around
     *  its anchor, unless the label names its angle. A label without a leader sits on its anchor
     *  and is placed only so that what comes after keeps off it. */
    override toPlaceable(options?:AnnotationDrawContext):Placeable|null
    {
        if(!this._initialized || !this.position){ return null }
        const text = (this.value ?? '').toString();
        if(!text){ return null }

        const { fontSize, leaderLen } = this._svgSizes(options);
        const { width, height } = svgTextLabelSize(text, fontSize, this._textStyle());
        const leads = this.line && !this._isLabelOnly();
        const region = leads ? null : this._partRegion(options);
        return {
            id: this.uuid,
            anchor: this._svgAnchor(options),
            width,
            height,
            freedom: region
                ? { kind: 'within', region: { x: region.minX, y: -region.maxY, width: region.maxX - region.minX,
                                              height: region.maxY - region.minY }, pad: fontSize * 0.3 }
                : { kind: 'orbit', radius: leads ? leaderLen : 0,
                    angle: (this._angleAuto && this._outward) ? 'outward' : this.angle,
                    fixed: !this._angleAuto, pad: fontSize * 0.3 },
        };
    }

    /** The part this label lies on, in the drawing's plane (y up), when it may move inside it:
     *  the part as the projection it was carried into drew it, or, in the model's own plane, the
     *  part's box. Null in a drawing taken from another plane, where the label was not carried. */
    _partRegion(options?:AnnotationDrawContext):Label['_region']
    {
        if(this._region){ return this._region }
        if(options?.projector){ return null }
        const bbox = (this.targetShape as any)?.bbox?.();
        const [min, max] = [bbox?.min?.(), bbox?.max?.()];
        return (min && max) ? { minX: min.x, minY: min.y, maxX: max.x, maxY: max.y } : null;
    }

    /** What it draws, for the check of a drawing (layout/check): its text, and its leader */
    override svgParts(options?:AnnotationDrawContext & { placement?:Placement }):Drawn|null
    {
        if(!this._initialized || !this.position){ return null }
        const text = (this.value ?? '').toString();
        if(!text){ return null }

        const { fontSize, strokeW, anchor, textAt } = this._svgPlaced(options);
        const { width, height } = svgTextLabelSize(text, fontSize, this._textStyle());
        const b = turnedBoxBounds({ x: textAt[0], y: textAt[1] }, width + strokeW, height + strokeW);
        const leads = !this._isLabelOnly() && this.line;
        return {
            id: this.uuid,
            name: `${(this.class ?? '').includes('part-label') ? 'part letter' : 'label'} "${text}"`,
            texts: [{ x: b.minX, y: b.minY, width: b.maxX - b.minX, height: b.maxY - b.minY }],
            lines: [],
            leaders: leads ? [[{ x: anchor[0], y: anchor[1] }, { x: textAt[0], y: textAt[1] }]] : [],
        };
    }

    /** Draw this label into a drawing's SVG. See the class header for the two renderers.
     *
     *  At the place the layout of its view gave it, when it has one; without, its leader points
     *  the way its angle says.
     *
     *  The text is NOT rotated with the leader: a dimension reads along the line it measures,
     *  but a callout is prose and reads horizontally however it is pointing. */
    override toSVG(options?:AnnotationDrawContext & { placement?:Placement }):string
    {
        if(!this._initialized || !this.position){ return '' }

        const text = (this.value ?? '').toString();
        if(!text){ return '' }

        const { fontSize, strokeW, markerD, arrowScale, anchor, textAt, dx, dy } = this._svgPlaced(options);

        const bare = this._isLabelOnly();
        const leader = (!bare && this.line) ? svgLeader(anchor, textAt, strokeW) : '';
        const marker = bare ? '' : this._svgTarget(anchor, [dx, dy], markerD, strokeW, arrowScale);

        return `<g class="label${this.class ? ` ${this.class}` : ''}">
                ${leader}
                ${marker}
                ${svgTextLabel(textAt, text, fontSize, {
                    ...this._textStyle(),
                    cssClass: 'label-text',
                    background: this.fill ?? this._setting('DIMENSION_TEXT_BACKGROUND_COLOR'),
                    color: this.color ?? undefined,
                    fontWeight: this.fill ? 'bold' : undefined,
                    /*  A label's box is drawn, both shapes of it. A dimension's value box is
                        not — it is a knockout behind the digits, and svgTextLabel leaves it
                        unstroked unless asked, which is why the stroke is set HERE. */
                    strokeWidth: this.stroke ? strokeW : 0,
                    fontFamily: DOC_DEFAULT_SVG_FONT_FAMILY,
                })}
            </g>
        `
    }

    /** Everything it draws: its text box, and its leader and the mark at the anchor */
    override svgExtent(options?:AnnotationDrawContext & { placement?:Placement }):Bounds|null
    {
        if(!this._initialized || !this.position){ return null }
        const text = (this.value ?? '').toString();
        if(!text){ return null }

        const { fontSize, strokeW, markerD, arrowScale, anchor, textAt } = this._svgPlaced(options);
        const { width, height } = svgTextLabelSize(text, fontSize, this._textStyle());
        const box = turnedBoxBounds({ x: textAt[0], y: textAt[1] }, width + strokeW, height + strokeW);
        if(this._isLabelOnly()){ return box }

        // the arrow glyph reaches 5 of its units round its tip (svgArrow)
        const mark = (this.target === 'arrow') ? 5 * arrowScale : (this.target === 'circle') ? markerD / 2 : 0;
        return unionOf(box, reachOf([{ x: anchor[0], y: anchor[1] }], mark + strokeW / 2));
    }

    /** The anchor in SVG space: projected into the drawing's plane when it has one (an
     *  elevation, or 2D drawn on XZ), as Callout.svgAnchor() does, then y flipped. Without the
     *  projection a label in a front view landed on the view's base line: its x kept, its z lost */
    _svgAnchor(options?:AnnotationDrawContext):{ x:number, y:number }
    {
        const p = this.position;
        const at = options?.projector ? options.projector.point({ x: p.x, y: p.y, z: p.z ?? 0 }) : p;
        return { x: at.x, y: -at.y };
    }

    /** Where its parts go in SVG space, and how big they are: the anchor, flipped into SVG's y
     *  down exactly as DimensionLine.toSVG() does, and the text at the end of the leader the
     *  layout gave it, or the one its angle says */
    _svgPlaced(options?:AnnotationDrawContext & { placement?:Placement })
    {
        const sizes = this._svgSizes(options);
        const { x, y } = this._svgAnchor(options);
        const anchor:[number, number] = [x, y];
        const placedAt = (options?.placement?.leader.length === 2) ? options.placement.leader[1]! : null;
        const [dx, dy] = placedAt ? [placedAt.x - anchor[0], placedAt.y - anchor[1]] : this._svgTextOffset(sizes.leaderLen);
        const textAt:[number, number] = placedAt ? [placedAt.x, placedAt.y] : [anchor[0] + dx, anchor[1] + dy];
        return { ...sizes, anchor, textAt, dx, dy };
    }

    /** The mark at the anchor end: a dot that says WHERE, or an arrowhead that also says which
     *  way to look.
     *
     *  The arrow glyph points up in SVG space (tip at the origin, y down) at rotation 0, and
     *  has to point from the label back at the anchor — down the leader, which runs the other
     *  way. Hence the offset, negated, read as an SVG rotation. */
    _svgTarget(anchor:[number, number], offset:[number, number],
               markerD:number, strokeW:number, arrowScale:number):string
    {
        if(this.target === 'arrow')
        {
            const [dx, dy] = offset;
            const rotation = (Math.hypot(dx, dy) < 1e-9)
                                ? 0
                                : Math.atan2(-dx, dy) * 180 / Math.PI;
            return svgArrow(anchor, rotation, strokeW, arrowScale);
        }

        return (this.target === 'circle') ? svgCircleMarker(anchor, markerD, strokeW) : '';
    }

    /** The label's anchor, as a Shape.
     *
     *  A Vertex rather than the bare Point it used to be: callers ask a Shape for its bbox to
     *  work out how much room a drawing needs (View._drawingBox, annotationLayer), and a
     *  Point has no bbox() — so a label contributed nothing and one near the edge of a
     *  drawing was cropped away. The leader and the text reach further than this: a drawing
     *  frames them by svgExtent(). */
    toShape():any
    {
        if(!this.position){ return null }
        const Vertex = (this.classes as any)?.Vertex;
        return (typeof Vertex === 'function') ? new Vertex(this.position) : this.position;
    }

    toData():LabelData
    {
        return {
            type: 'label',
            position: this.position.toArray() as [number,number,number],
            value: this.value as string,
            class: this.class,
            // resolved, not raw: the viewer has to draw the same box the page does
            shape: this._shape(),
            target: this.target,
            labelOnly: this.labelOnly,      // left null on purpose: each renderer has its own
            line: this.line,
            length: this.length,
            offset: this.offset,
            // only an angle the script asked for: without one the viewer's layout turns it
            angle: this._angleAuto ? undefined : this.angle,
            circle: this.circle,
            param: this.param,
        } as unknown as LabelData;
    }
}
