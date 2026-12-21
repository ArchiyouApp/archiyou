/** Callout Class
 *
 *  Text outside the model, with a leader back to one point on it: "Dakgoot, zink" with an
 *  arrow to the gutter. Where a Label is placed on its own, at a fixed angle and length from
 *  its anchor, a callout is placed together with every other callout of the same view, so the
 *  texts clear the model and each other (see calloutLayout.ts).
 *
 *  Two renderers, one layout:
 *
 *    - the VIEWER gets it as data (toData → GLB root extras.annotations) and places all
 *      callouts every frame, in screen pixels, around the model as it is turned. Radial by
 *      default: annotator.CALLOUT_VIEWER_LAYOUT.
 *    - a DOCUMENT draws it into the page SVG through toSVG(), once annotationLayer() has
 *      placed all callouts of the drawing (toPlaceable → layout/layoutAnnotations), sized in page millimeters from the Annotator's
 *      CALLOUT_*_MM settings. Columns by default: annotator.CALLOUT_LAYOUT.
 *
 *  ## The anchor
 *
 *  A callout points at the SURFACE of what it names, not at the middle of its bounding box,
 *  which for most parts is inside them:
 *
 *      a vertex        the point itself
 *      an edge         its middle; the leader ends in an arrowhead
 *      a face          its middle; the leader ends in a dot
 *      anything else   where a level ray from the front through the middle of the shape
 *                      first hits it: the middle of a facade, not a top that a roof may
 *                      cover; from the default isometric viewpoint when that misses (meshup).
 *                      The middle of its bbox (brep).
 *      { at: point }   the point the script gives
 *
 *  ## Behind the model
 *
 *  A callout whose anchor the model hides is still drawn, as a hidden line is: a dashed leader
 *  and an open dot. In the viewer that is decided every frame; on paper when the callout is
 *  carried into a projection (projected()), by casting a ray from the anchor to the viewer.
 */

import { BaseAnnotation } from './AnnotatorBaseAnnotation'
import type { AnnotationDrawContext } from './AnnotatorBaseAnnotation'
import type { CalloutData, CalloutOptions, CalloutTarget } from './types'
import type { CalloutLayout, CalloutSide, Placeable, Placement, XY, Bounds, Drawn } from './layout'
import { layoutAnnotations, boundsOf, cornersOf, segmentsOf } from './layout'
import type { PointLike, Point } from '@archiyou/meshup'
import type { AnyShape, AnyShapeOrCollection } from '../modeler/types'
import type { ArchiyouModules } from '../types'
import { CAP_HEIGHT_EM } from './svgPrimitives'
import { DOC_DEFAULT_SVG_FONT_FAMILY } from '../constants'

/*  Fallbacks for a callout's page sizes, used only when it cannot reach an Annotator. The real
    settings live on the Annotator, where a script can change them. */
export const CALLOUT_DEFAULTS = {
    CALLOUT_TEXT_SIZE_MM: 2.5,
    CALLOUT_LINE_WIDTH_MM: 0.18,
    CALLOUT_GAP_MM: 8,
    CALLOUT_SHOULDER_MM: 3,
    CALLOUT_SPACING_MM: 1.5,
    CALLOUT_DOT_SIZE_MM: 1.2,
    CALLOUT_ARROW_SIZE_MM: 2.5,
    CALLOUT_LAYOUT: 'columns' as CalloutLayout,
    CALLOUT_VIEWER_LAYOUT: 'radial' as CalloutLayout,
    DIMENSION_TEXT_CHAR_WIDTH_FACTOR: 0.6,
    DIMENSION_TEXT_BACKGROUND_COLOR: 'white' as string|null,
}

/** Line height of a callout's text, in text heights */
const LINE_HEIGHT_EM = 1.25

/** Room around a callout's text, in text heights: what keeps a leader's shoulder off the
 *  first letter and two texts in a column apart */
const TEXT_PADDING_EM = 0.3

/** See AnnotatorLabel: the view width a drawing with no known scale is assumed to be drawn into */
const IMPLIED_VIEW_WIDTH_MM = 120

/** Where a callout on a whole shape points: the first surface a ray hits that comes from one of
 *  these directions through the middle of the shape, tried in order. Level from the front
 *  first, so the anchor lands in the middle of a side both the default isometry and the front
 *  elevation show — from above it lands on top of a wall, under its roof, and from the front
 *  left on the corner of whatever is there. Then the isometric viewpoint itself, for a flat
 *  thing a level ray misses. */
const SURFACE_PICK_FROM:Array<[number, number, number]> = [[0, -1, 0], [-1, -1, 1]]

export class Callout extends BaseAnnotation
{
    _initialized:boolean = false;
    position!:Point;                    // anchor, on the surface of what it points at (set by init)
    targetShape:AnyShape|null = null;   // the shape it points at
    linkedTo:any = null;                // main parent Shape/Collection, or the projection it was carried into
    target:CalloutTarget = 'auto';      // what the anchor end shows; 'auto' decides by onEdge
    side:CalloutSide = 'auto';          // which side of the model the text goes
    maxWidth:number|null = null;        // characters per line before the text wraps
    class:string|null = null;           // extra CSS class for viewer styling
    onEdge:boolean = false;             // the anchor is on an edge or a curve: 'auto' draws an arrowhead
    hidden:boolean = false;             // paper: the model hides the anchor in the projection this was carried into

    /** `modules` before the position, as a DimensionLine takes them: a position given as
     *  [x,y,z] is made a Point with the modeler's classes */
    constructor(position:PointLike|null=null, value?:string, options?:CalloutOptions, modules?:ArchiyouModules)
    {
        super('callout');
        if(modules){ this.setArchiyou(modules); }
        if(position != null && value != null){ this.init(position, value, options); }
    }

    static isCallout(o:any):boolean
    {
        return (typeof o === 'object') && o?._type === 'callout';
    }

    /** (Re)init: a callout pointing at a point */
    init(position:PointLike, value:string, options?:CalloutOptions):this
    {
        if(position == null){ throw new Error(`Callout::init(): Please supply the point it points at!`); }
        this.position = this._point(position);
        this.value = (value ?? '').toString();
        this._initialized = true;
        this.setOptions(options ?? {});
        return this;
    }

    setOptions(o:CalloutOptions):this
    {
        if(o?.at != null){ this.position = this._point(o.at as PointLike); }
        this.target = o?.target ?? this.target;
        this.side = o?.side ?? this.side;
        this.maxWidth = o?.maxWidth ?? this.maxWidth;
        this.class = o?.class ?? this.class;
        return this;
    }

    /** A callout pointing at a Shape, at a point on its surface (see the class header) */
    fromShape(shape:AnyShape, value:string, options?:CalloutOptions):this
    {
        this.targetShape = shape;
        this.linkedTo = this._parentShape(shape) ?? shape;
        if(this.linkedTo?.addAnnotations){ this.linkedTo.addAnnotations(this); } // two-sided link

        const type = (shape as any)?.type;
        this.onEdge = ['Curve', 'Edge', 'Wire'].includes(type);
        return this.init(this._anchorOn(shape), String(value), options);
    }

    /** The point on a shape a callout points at, when the script gives none */
    _anchorOn(shape:any):PointLike
    {
        const type = shape?.type;
        if(type === 'Vertex' && shape.toPoint){ return shape.toPoint() }
        if(type === 'Curve' && shape.pointAtPerc){ return shape.pointAtPerc(0.5) ?? shape.center() }
        if(['Polygon', 'Face', 'Edge', 'Wire'].includes(type) || !shape?.bbox){ return shape?.center?.() ?? shape.bbox().center() }
        return this._surfacePoint(shape) ?? shape.bbox().center();
    }

    /** Where a ray through the middle of a shape first hits it, from the first direction in
     *  SURFACE_PICK_FROM that hits at all. Null when the kernel cannot cast rays (brep) or
     *  every ray misses. */
    _surfacePoint(shape:any):PointLike|null
    {
        if(typeof shape?.raycast !== 'function'){ return null }
        return SURFACE_PICK_FROM.reduce((found:PointLike|null, from) => found ?? this._hitFrom(shape, from), null);
    }

    /** Where a ray from direction `towards` through the middle of a shape first hits it */
    _hitFrom(shape:any, towards:[number, number, number]):PointLike|null
    {
        const bbox = shape.bbox?.();
        if(!bbox){ return null }

        const c = bbox.center();
        const [mn, mx] = [bbox.min(), bbox.max()];
        const reach = Math.hypot(mx.x - mn.x, mx.y - mn.y, (mx.z ?? 0) - (mn.z ?? 0)) || 1;
        const from = normalized(towards);
        const origin:[number, number, number] = [c.x + from[0] * reach, c.y + from[1] * reach, (c.z ?? 0) + from[2] * reach];
        const direction:[number, number, number] = [-from[0], -from[1], -from[2]];

        try
        {
            const result = shape.raycast(origin, direction, reach * 2, false);
            const hit = result?.hit ?? result;      // a collection answers { mesh, hit }
            return (hit && typeof hit.pointX === 'number') ? [hit.pointX, hit.pointY, hit.pointZ] : null;
        }
        catch
        {
            return null;
        }
    }

    /** Recurse parents to find the main parent Shape */
    _parentShape(s:AnyShapeOrCollection):AnyShapeOrCollection|null
    {
        if(!s || (typeof s !== 'object')){ return null; }
        return ((s as any)._parent) ? this._parentShape((s as any)._parent) : s;
    }

    _point(p:PointLike):Point
    {
        return ((p as any)?.toArray) ? p as Point : new this.classes.Point(p as any);
    }

    /** What the anchor end shows, with 'auto' decided */
    resolvedTarget():'dot'|'arrow'|'none'
    {
        if(this.target === 'auto'){ return this.onEdge ? 'arrow' : 'dot' }
        return this.target;
    }

    /** The text in lines: a newline starts one, and each is wrapped at word boundaries after
     *  `maxWidth` characters */
    lines():Array<string>
    {
        const text = (this.value ?? '').toString();
        const max = this.maxWidth;
        return text.split('\n').flatMap(line =>
        {
            if(!max || line.length <= max){ return [line] }
            return line.split(/\s+/).reduce((lines:Array<string>, word) =>
            {
                const last = lines[lines.length - 1];
                if(last === undefined){ return [word] }
                return ((last + ' ' + word).length <= max)
                    ? [...lines.slice(0, -1), last + ' ' + word]
                    : [...lines, word];
            }, []);
        });
    }

    /** Move this callout along with the drawing it is linked to */
    translate(dx:number, dy:number=0, dz:number=0):this
    {
        this.position = new this.classes.Point(this.position.x + dx, this.position.y + dy, this.position.z + dz);
        return this;
    }

    //// PROJECTION ////

    /** This callout in a projection of the shape it is on (an isometry, an elevation): the
     *  same callout where its anchor lands, linked to the projection so a drawing of it shows
     *  it, and marked hidden when `source` — the 3D model the projection was made from — lies
     *  between the anchor and the viewer. Null when the projection cannot place a point. */
    projected(projection:AnyShapeOrCollection, source?:AnyShapeOrCollection):Callout|null
    {
        const at = (projection as any)?.toScreen?.(this.position);
        const annotator = this._archiyou?.annotator;
        if(!at || !annotator || !this._initialized){ return null }

        const callout = annotator.callout(at, String(this.value), {
            target: this.target, side: this.side,
            maxWidth: this.maxWidth ?? undefined, class: this.class ?? undefined,
        }) as Callout;
        callout.onEdge = this.onEdge;
        callout.hidden = this._hiddenIn(projection, source);
        callout.linkedTo = projection as any;
        (projection as any)?.addAnnotations?.(callout);
        return callout;
    }

    /** Whether the model hides this callout's anchor in a projection: a ray from the anchor
     *  towards the viewer hits it on the way. The viewer's direction is the one the projection
     *  turned onto the drawing's +z, undone. False when that cannot be told. */
    _hiddenIn(projection:any, source:any):boolean
    {
        const rotations = projection?._screen?.rotations;
        if(!Array.isArray(rotations) || typeof source?.raycast !== 'function'){ return false }

        const towardsViewer = rotations.reduceRight((v:[number, number, number], q:any) =>
            rotateByQuaternion(v, { x: -q.x, y: -q.y, z: -q.z, w: q.w }), [0, 0, 1] as [number, number, number]);

        const bbox = source.bbox?.();
        const [mn, mx] = bbox ? [bbox.min(), bbox.max()] : [null, null];
        const size = (mn && mx) ? Math.hypot(mx.x - mn.x, mx.y - mn.y, (mx.z ?? 0) - (mn.z ?? 0)) : 1;
        const clear = size * 1e-4;  // off the surface it sits on, so that surface does not count
        const p = this.position;
        const origin:[number, number, number] = [
            p.x + towardsViewer[0] * clear, p.y + towardsViewer[1] * clear, (p.z ?? 0) + towardsViewer[2] * clear];

        try
        {
            const hits = source.raycast(origin, towardsViewer, size * 4, true);
            const list = Array.isArray(hits) ? hits : [];
            return list.some((h:any) => ((h?.hit ?? h)?.distance ?? 0) > clear);
        }
        catch
        {
            return false;
        }
    }

    //// EXPORTS ////

    /** An annotation setting, from the Annotator when one is reachable */
    _setting<K extends keyof typeof CALLOUT_DEFAULTS>(name:K):typeof CALLOUT_DEFAULTS[K]
    {
        const value = (this._archiyou?.annotator as any)?.[name];
        return (value === undefined) ? CALLOUT_DEFAULTS[name] : value;
    }

    /** This callout's on-page sizes, in the units the drawing is written in. Same contract as
     *  Label._svgSizes(): exact from `unitsPerMm`, else relative to `drawingSize`. */
    svgSizes(options?:{ drawingSize?:number, unitsPerMm?:number })
    {
        const perMm = options?.unitsPerMm;
        const drawing = options?.drawingSize;
        const inUnits = (mm:number) =>
            perMm ? mm * perMm
          : drawing ? drawing * mm / IMPLIED_VIEW_WIDTH_MM
          : mm;

        const fontSize = inUnits(this._setting('CALLOUT_TEXT_SIZE_MM'));
        const lines = this.lines();
        const chars = Math.max(1, ...lines.map(l => l.length));
        const padding = fontSize * TEXT_PADDING_EM;

        return {
            fontSize,
            strokeW: inUnits(this._setting('CALLOUT_LINE_WIDTH_MM')),
            dotD: inUnits(this._setting('CALLOUT_DOT_SIZE_MM')),
            arrowL: inUnits(this._setting('CALLOUT_ARROW_SIZE_MM')),
            gap: inUnits(this._setting('CALLOUT_GAP_MM')),
            shoulder: inUnits(this._setting('CALLOUT_SHOULDER_MM')),
            spacing: inUnits(this._setting('CALLOUT_SPACING_MM')),
            padding,
            width: chars * this._setting('DIMENSION_TEXT_CHAR_WIDTH_FACTOR') * fontSize + padding * 2,
            height: lines.length * LINE_HEIGHT_EM * fontSize + padding * 2,
        };
    }

    /** The anchor in SVG space: projected into the drawing's plane when it has one, y flipped */
    svgAnchor(projector?:AnnotationDrawContext['projector']):XY
    {
        const p = this.position;
        const at = projector ? projector.point({ x: p.x, y: p.y, z: p.z ?? 0 }) : p;
        return { x: at.x, y: -at.y };
    }

    /** This callout for the layout of its view: text outside the model, its spacing its own */
    override toPlaceable(options?:AnnotationDrawContext):Placeable|null
    {
        if(!this._initialized || !this.position || !this.lines().join('').length){ return null }
        const s = this.svgSizes(options);
        return {
            id: this.uuid,
            anchor: this.svgAnchor(options?.projector),
            width: s.width,
            height: s.height,
            freedom: { kind: 'outside', layout: options?.calloutLayout ?? 'radial', side: this.side,
                       gap: s.gap, pad: s.spacing, shoulder: s.shoulder },
        };
    }

    /** Its text and its leader: a callout's shape is only its anchor */
    override svgExtent(options?:AnnotationDrawContext & { placement?:Placement }):Bounds|null
    {
        const place = this._placed(options);
        return place ? boundsOf([...cornersOf(place), ...place.leader]) : null;
    }

    /** What it draws, for the check of a drawing (layout/check): its text and its leader */
    override svgParts(options?:AnnotationDrawContext & { placement?:Placement }):Drawn|null
    {
        const place = this._placed(options);
        if(!place){ return null }
        return {
            id: this.uuid,
            name: `callout "${this.lines().join(' ')}"`,
            texts: [{ x: place.x, y: place.y, width: place.width, height: place.height }],
            lines: [],
            leaders: segmentsOf(place.leader),
        };
    }

    /** Where its text goes: where the layout of its view put it, or alone straight out from its
     *  anchor */
    _placed(options?:AnnotationDrawContext & { placement?:Placement }):Placement|null
    {
        if(options?.placement){ return options.placement }
        const placeable = this.toPlaceable(options);
        return placeable
            ? layoutAnnotations([placeable], { outline: [placeable.anchor] }).get(placeable.id) ?? null
            : null;
    }

    /** Draw this callout into a drawing's SVG, at the place the layout of its view gave it.
     *  Without one it is placed alone, straight out from its anchor. */
    override toSVG(options?:AnnotationDrawContext & { placement?:Placement }):string
    {
        const placeable = this.toPlaceable(options);
        if(!placeable){ return '' }
        const lines = this.lines();
        const s = this.svgSizes(options);
        const place = this._placed(options)!;

        const n = (v:number) => +v.toFixed(4);
        const dash = this.hidden ? `;stroke-dasharray:${n(s.strokeW * 6)} ${n(s.strokeW * 4)}` : '';
        const points = place.leader.map(p => `${n(p.x)},${n(p.y)}`).join(' ');
        const leader = `<polyline class="annotation line leader callout-leader" `
            + `style="fill:none;stroke:black;stroke-width:${n(s.strokeW)}${dash}" points="${points}"/>`;

        const background = this._setting('DIMENSION_TEXT_BACKGROUND_COLOR');
        const box = background
            ? `<rect class="callout-box" x="${n(place.x)}" y="${n(place.y)}" width="${n(place.width)}" `
                + `height="${n(place.height)}" style="fill:${background};stroke:none"/>`
            : '';

        // right-aligned against the leader on the left of the model, left-aligned on the right;
        // each line centred on its cap band (see CAP_HEIGHT_EM)
        const left = place.side === 'left';
        const x = left ? place.x + place.width - s.padding : place.x + s.padding;
        const mid = place.y + place.height / 2;
        const lineH = LINE_HEIGHT_EM * s.fontSize;
        const text = lines.map((line, i) =>
        {
            const y = mid + (i - (lines.length - 1) / 2) * lineH + CAP_HEIGHT_EM * s.fontSize / 2;
            return `<tspan x="${n(x)}" y="${n(y)}">${escapeXml(line)}</tspan>`;
        }).join('');

        return `<g class="annotation callout${this.hidden ? ' callout-hidden' : ''}${this.class ? ` ${this.class}` : ''}">`
            + leader
            + this._svgTarget(place.leader, s)
            + box
            + `<text class="callout-text" text-anchor="${left ? 'end' : 'start'}" `
            + `style="font-family:${DOC_DEFAULT_SVG_FONT_FAMILY};font-size:${n(s.fontSize)}px;fill:black">${text}</text>`
            + `</g>`;
    }

    /** The mark at the anchor: a dot, open when the anchor is hidden, or a filled arrowhead
     *  pointing along the leader's first stretch */
    _svgTarget(leader:Array<XY>, s:{ dotD:number, arrowL:number, strokeW:number }):string
    {
        const target = this.resolvedTarget();
        const [tip, from] = [leader[0]!, leader[1] ?? leader[0]!];
        const n = (v:number) => +v.toFixed(4);

        if(target === 'dot')
        {
            const fill = this.hidden ? 'white' : 'black';
            return `<circle class="annotation callout-dot" cx="${n(tip.x)}" cy="${n(tip.y)}" r="${n(s.dotD / 2)}" `
                + `style="fill:${fill};stroke:black;stroke-width:${n(s.strokeW)}"/>`;
        }
        if(target === 'arrow')
        {
            const dx = tip.x - from.x;
            const dy = tip.y - from.y;
            const length = Math.hypot(dx, dy) || 1;
            const [ux, uy] = [dx / length, dy / length];
            const half = s.arrowL * 0.18;
            const [bx, by] = [tip.x - ux * s.arrowL, tip.y - uy * s.arrowL];
            const fill = this.hidden ? 'white' : 'black';
            return `<polygon class="annotation callout-arrow" points="${n(tip.x)},${n(tip.y)} `
                + `${n(bx - uy * half)},${n(by + ux * half)} ${n(bx + uy * half)},${n(by - ux * half)}" `
                + `style="fill:${fill};stroke:black;stroke-width:${n(s.strokeW * 0.6)}"/>`;
        }
        return '';
    }

    /** The anchor, as a Shape (see Label.toShape) */
    override toShape():any
    {
        if(!this.position){ return null }
        const Vertex = (this.classes as any)?.Vertex;
        return (typeof Vertex === 'function') ? new Vertex(this.position) : this.position;
    }

    override toData():CalloutData
    {
        return {
            type: 'callout',
            position: this.position.toArray() as [number, number, number],
            value: this.value as string,
            target: this.resolvedTarget(),
            side: this.side,
            layout: this._setting('CALLOUT_VIEWER_LAYOUT'),
            maxWidth: this.maxWidth,
            ...(this.class ? { class: this.class } : {}),
        };
    }
}

//// HELPERS ////

function normalized(v:[number, number, number]):[number, number, number]
{
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
}

/** v rotated by the unit quaternion q */
function rotateByQuaternion(v:[number, number, number], q:{ x:number, y:number, z:number, w:number }):[number, number, number]
{
    // t = 2 * cross(q.xyz, v);  v' = v + w * t + cross(q.xyz, t)
    const tx = 2 * (q.y * v[2] - q.z * v[1]);
    const ty = 2 * (q.z * v[0] - q.x * v[2]);
    const tz = 2 * (q.x * v[1] - q.y * v[0]);
    return [
        v[0] + q.w * tx + (q.y * tz - q.z * ty),
        v[1] + q.w * ty + (q.z * tx - q.x * tz),
        v[2] + q.w * tz + (q.x * ty - q.y * tx),
    ];
}

function escapeXml(s:string):string
{
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
