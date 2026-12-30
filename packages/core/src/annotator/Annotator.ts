/**
 *  Annotator.ts
 *      Make different annotations on the model like dimensions, labels etc.
 *      Their main purpose is offering information on top of the model - and are not part of the Shapes 
 *      Only on output they might be turned into real Shapes like text Faces etc.
 */ 

import type { ArchiyouModules } from '../types';
import type { MainAxis, AnyShape, AnyShapeCollection, AnyShapeOrCollection } from '../modeler/types'
// Geometry types live in meshup, not modeler/types — the latter only re-exports
// the AnyShape* aliases. See the note in AnnotatorDimensionLine.ts: the BREP
// kernel has identically-named Point/Vector, so be explicit about the source.
// meshup's 1D shape is `Curve`; there is no `Edge`.
import type { PointLike, Point, Vector, Curve, Bbox } from '@archiyou/meshup'

import type {
    DimensionOptions,DimensionLevelSettings,DimensionLevel,DimensionLevelLine,
    Annotation, AnnotationData, AnnotationAutoDimStrategy, LabelOptions, CalloutOptions, ViewDimensionOptions, ViewSide
} from './types'

import { BaseAnnotation } from './AnnotatorBaseAnnotation';
import { DimensionLine } from './AnnotatorDimensionLine';
import { circlesOf, isSideOf } from './circles';
import type { FlatCircle } from './circles';
import { stepsAlong } from './steps';
import type { Axis, Point2D, Segment2D } from './steps';
import { Label } from './AnnotatorLabel';
import { Callout } from './AnnotatorCallout';
import type { CalloutLayout } from './layout';

import { validate, optional } from '../decorators'
import { PointLikeSchema } from '../modeler/schemas'

import { roundTo } from '../utils' // utils
import { DOC_DIMENSION_LINES_TEXT_HEIGHT, DOC_DIMENSION_LINES_ARROW_SIZE,
    DOC_DIMENSION_LINES_LINE_WIDTH } from '../constants'


export class Annotator
{
    //// SETTINGS ////
    DIMENSION_BOX_OFFSET_DEFAULT = 20;

    /*  On-page sizes of annotations in an exported drawing, in millimeters. A document view
        scales its drawing to fit the page, so anything sized in model units comes out at a
        different size in every view; these are converted with that view's scale, so a
        dimension reads the same on an A4 whether it measures a 50mm dowel or a 12m truss.
        Change them from a script: `annotator.DIMENSION_TEXT_SIZE_MM = 3`. */

    /** Height of the value text (mm on the page) */
    DIMENSION_TEXT_SIZE_MM = DOC_DIMENSION_LINES_TEXT_HEIGHT;
    /** In a document view, the dimension lines along each side of a drawing are put in rows this
     *  far apart, the first this far from the drawing (mm on the page), whatever their offset in
     *  the model: chains inside, overall dimensions outside. 0 leaves them where they are. A view
     *  sets its own with `dimSpacing`. */
    DIMENSION_ROW_SPACING_MM = 7;
    /** Width of an arrowhead, tip to tip (mm on the page) */
    DIMENSION_ARROW_SIZE_MM = DOC_DIMENSION_LINES_ARROW_SIZE;
    /** Line weight of the dimension line and its arrows (mm on the page) */
    DIMENSION_LINE_WIDTH_MM = DOC_DIMENSION_LINES_LINE_WIDTH;
    /** Colour behind a dimension's value text, so it stays readable where the line, the
     *  geometry or another dimension runs under it. Null draws no box. */
    DIMENSION_TEXT_BACKGROUND_COLOR:string|null = 'white';
    /** Opacity of that colour [0-1]: below 1 the drawing stays faintly visible under a value
     *  that lands on it, instead of a white block cut out of it. */
    DIMENSION_TEXT_BACKGROUND_OPACITY:number = 0.7;
    /** Blank room around a drawing's annotations on the page, beyond everything they draw
     *  (mm). A drawing is framed by what its annotations draw, their texts included, so null
     *  leaves none. */
    DIMENSION_MARGIN_MM:number|null = null;

    /*  Proportions of a dimension's value label, as multiples of the text height — so they
        hold at any text size and any drawing scale. */

    /** A dimension line shorter than this many text heights cannot hold its own value, so
     *  the value steps aside onto a leader beside it. */
    DIMENSION_SMALL_LINE_FACTOR = 2;
    /** How far along that leader the value sits, in text heights. */
    DIMENSION_LEADER_LENGTH_FACTOR = 1.5;
    /** Width of the backing box per character of the value, in text heights. There are no
     *  font metrics where a drawing is written (a worker, or node), so the box is estimated;
     *  0.6em is a safe average advance for the sans faces documents use. */
    DIMENSION_TEXT_CHAR_WIDTH_FACTOR = 0.6;
    /** Padding of that box, in text heights. */
    DIMENSION_TEXT_PADDING_FACTOR = 0.5;
    /** Height of that box, in text heights. */
    DIMENSION_TEXT_HEIGHT_FACTOR = 1.2;

    /*  On-page sizes of a LABEL — a free-text callout — in millimeters, same contract as the
        dimension sizes above. A label is bigger than a dimension value on purpose: it is
        prose meant to be read, not a number read off a line.

        NOTE the unit split. Label.offset and Label.angle are in SCREEN PIXELS and screen
        degrees, because in the viewer a label is an HTML box floated over the canvas and
        that is the only unit it has. On a PAGE there is no screen, so the leader is sized
        from `length` in millimeters, or from LABEL_LEADER_LENGTH_MM when the script named
        none — and the pixel figure is used only as a last resort, when neither a page scale
        nor a drawing size is known. Do not "unify" the two: `length` is one NAME for the
        leader, not one unit, and they measure different things for different renderers. */

    /** Height of a label's text (mm on the page) */
    LABEL_TEXT_SIZE_MM = 2.5;
    /** Line weight of a label's leader (mm on the page) */
    LABEL_LINE_WIDTH_MM = 0.15;
    /** Length of the leader from the anchor out to the text (mm on the page) */
    LABEL_LEADER_LENGTH_MM = 8;
    /** Diameter of the circular anchor marker (mm on the page) */
    LABEL_MARKER_SIZE_MM = 1.5;
    /** Width of the arrowhead anchor marker, for `target: 'arrow'` (mm on the page) */
    LABEL_ARROW_SIZE_MM = 2;
    /** Longest text that still goes in a circle. Past this a label that did not ask for a
     *  shape gets a rectangle instead — see labelShapeFor(). 0 never circles; a big number
     *  always does. */
    LABEL_CIRCLE_MAX_CHARS = 3;

    /*  CALLOUTS: text outside the model with a leader to a point on it, placed together for
        every callout of a view (see AnnotatorCallout and calloutLayout). Sizes in mm on the
        page; in the viewer the overlay's CSS sizes them. */

    /** Height of a callout's text (mm on the page) */
    CALLOUT_TEXT_SIZE_MM = 2.5;
    /** Line weight of a callout's leader (mm on the page) */
    CALLOUT_LINE_WIDTH_MM = 0.18;
    /** Room between the model's outline and the callout texts (mm on the page) */
    CALLOUT_GAP_MM = 8;
    /** Length of the horizontal shoulder into a callout text in a column (mm on the page) */
    CALLOUT_SHOULDER_MM = 3;
    /** Least room between two callout texts (mm on the page) */
    CALLOUT_SPACING_MM = 1.5;
    /** Diameter of the dot on a face (mm on the page) */
    CALLOUT_DOT_SIZE_MM = 1.2;
    /** Length of the arrowhead on an edge (mm on the page) */
    CALLOUT_ARROW_SIZE_MM = 2.5;
    /** How a drawing places its callouts: in a column left and right of the model, or
     *  radially around it. A view can choose its own: view(..., { callouts: 'radial' }) */
    CALLOUT_LAYOUT:CalloutLayout = 'columns';
    /** How the 3D viewer places callouts around the model as it is turned */
    CALLOUT_VIEWER_LAYOUT:CalloutLayout = 'radial';

    //// END SETTINGS ////

    _archiyou:ArchiyouModules;

    name:string;
    annotations:Array<Annotation> = [];
    // labels:Array<Label> = []; // TODO

    constructor()
    {
        // TODO
    }

    setArchiyou(modules: ArchiyouModules)
    {
        this._archiyou = modules;
    }

    /** Modeler classes */
    get classes()
    {
        return this._archiyou.modeler.classes;
    }

    /** Make dimension line. Is added to list automatically */
    @validate(optional(PointLikeSchema), optional(PointLikeSchema))
    dimensionLine(start?:PointLike, end?:PointLike, options?:DimensionOptions, autoAdd:boolean=true)
    {
        const newDimension = new DimensionLine(start as Point, end as Point, options, this._archiyou);
        if(autoAdd){ this.annotations.push(newDimension);}
        return newDimension;
    }

    /** Make a Dimension Line without adding to list yet! */
    @validate(optional(PointLikeSchema), optional(PointLikeSchema))
    makeDimensionLine(start?:PointLike, end?:PointLike, options?:DimensionOptions)
    {
        return this.dimensionLine(start,end,options,false);
    }

    /** Make a Label. Is added to the annotation list automatically.
     *  Typically called with no args then chained: annotator.label().fromShape(shape, value) */
    label(position?:PointLike, value?:string, options?:LabelOptions, autoAdd:boolean=true):Label
    {
        const newLabel = new Label(position as Point, value, options, this._archiyou);
        if(autoAdd){ this.annotations.push(newLabel); }
        return newLabel;
    }

    /** Make a Label without adding to the list yet! */
    makeLabel(position?:PointLike, value?:string, options?:LabelOptions):Label
    {
        return this.label(position, value, options, false);
    }

    /** Make a Callout: text outside the model with a leader to a point. Added to the
     *  annotation list automatically. Typically chained: annotator.callout().fromShape(shape, text) */
    callout(position?:PointLike, value?:string, options?:CalloutOptions, autoAdd:boolean=true):Callout
    {
        const newCallout = new Callout(position as Point, value, options, this._archiyou);
        if(autoAdd){ this.annotations.push(newCallout); }
        return newCallout;
    }

    /** Make a Callout without adding to the list yet! */
    makeCallout(position?:PointLike, value?:string, options?:CalloutOptions):Callout
    {
        return this.callout(position, value, options, false);
    }

    /** How the callouts of the scene or a drawing are placed.
     *
     *  ```ts
     *  annotator.callouts({ layout: 'columns' }); // in the viewer too
     *  ```
     */
    callouts(options?:{ layout?:CalloutLayout, viewer?:CalloutLayout }):this
    {
        const valid = (l:any):l is CalloutLayout => l === 'radial' || l === 'columns';
        if(valid(options?.layout)){ this.CALLOUT_LAYOUT = options!.layout!; this.CALLOUT_VIEWER_LAYOUT = options!.layout!; }
        if(valid(options?.viewer)){ this.CALLOUT_VIEWER_LAYOUT = options!.viewer!; }
        return this;
    }

    /** Create dimension lines for the bounding box of a Shape.
     *  Kernel-agnostic: uses only Bbox.min()/max()/center() so it works for
     *  both brep and mesh bodies (no Bbox.getSidesShape() dependency).
     *  TODO: use oriented bbox too
     */
    dimensionBox(shape:AnyShape)
    {
        const Point = this.classes.Point;
        const Vector = this.classes.Vector;

        const bbox = shape.bbox();
        const pad3 = (a:Array<number|undefined>):[number,number,number] => [a[0] ?? 0, a[1] ?? 0, a[2] ?? 0];
        const mn = pad3(bbox.min().toArray());
        const mx = pad3(bbox.max().toArray());
        const c  = pad3(bbox.center().toArray());

        // Each side: an edge along one axis at the min/min corner, plus the axis
        // along which its dimension line is offset away from the box center.
        //   width  → X edge, offset along Y (front)
        //   depth  → Y edge, offset along X (left)
        //   height → Z edge, offset along X (left)
        const SIDES:Array<{ start:[number,number,number], end:[number,number,number], offsetAxis:0|1|2 }> = [
            { start:[mn[0],mn[1],mn[2]], end:[mx[0],mn[1],mn[2]], offsetAxis:1 },
            { start:[mn[0],mn[1],mn[2]], end:[mn[0],mx[1],mn[2]], offsetAxis:0 },
            { start:[mn[0],mn[1],mn[2]], end:[mn[0],mn[1],mx[2]], offsetAxis:0 },
        ];

        for (const side of SIDES)
        {
            // Construct empty → setArchiyou → init, so this.classes is available
            // during init() (kernel Point methods like toVector() are needed downstream)
            const dim = new DimensionLine()
                            .setArchiyou(this._archiyou)
                            .init(
                                new Point(side.start[0], side.start[1], side.start[2]),
                                new Point(side.end[0], side.end[1], side.end[2]),
                            );

            if (!dim.value || dim.value === 0) { continue; } // skip zero-length (e.g. 2D bbox axis)

            const a = side.offsetAxis;
            const mid = (side.start[a] + side.end[a]) / 2;
            let dir = mid - c[a]; // push away from the box center along the offset axis
            if (dir === 0) { dir = -1; } // degenerate (flush) → push negative

            const off:[number,number,number] = [0,0,0];
            off[a] = Math.sign(dir) * this.DIMENSION_BOX_OFFSET_DEFAULT;

            /*  Link to the Shape being dimensioned BEFORE setting the offset (link()
                recalculates the offset from the linked Shape). Without the link these
                dimensions lived only in the Annotator's global list, so nothing could find
                them from the Shape - and a drawing of a collection holding it (doc view,
                toSVG()) came out without them. */
            dim.link(shape);
            dim.setOffsetVec(new Vector(off[0], off[1], off[2]));
            this.annotations.push(dim);
        }
    }

    getAnnotations():Array<Annotation>
    {
        // TODO: make more generic
        return this.annotations
    }

    /** Remove a specific annotation (e.g. an empty placeholder created by dimensionLine()) */
    _drop(a:Annotation):this
    {
        this.annotations = this.annotations.filter(d => d !== a);
        return this;
    }
    
    getAnnotationsInBbox(bbox:Bbox, margin?:number):Array<Annotation>
    {
        const MAX_DISTANCE = 30;
        const selectionBbox = bbox.enlarged(margin ?? MAX_DISTANCE);
        return this.annotations.filter(a => selectionBbox.contains(a.toShape()));
    }

    /** Carry the dimension lines of `source` into its projection `projection` (an isometry or
     *  elevation of it), with their values frozen. See DimensionLine.projected().
     *
     *  Which ones, when `dims` is not given: those linked to `source` or its Shapes, and every
     *  dimension line measuring something inside the 3D bounds of `source` - a dimension of a
     *  selected face (`box.select('F||top').autoDim()`) has no link back to the box.
     *
     *  The labels of the Shapes it draws come along too, where their anchor lands: the letters
     *  of a part list (make.parts().list()) on an elevation of the parts. Not those of hidden
     *  Shapes, which the projection does not draw.
     *
     *  @param dims `false` for none, or the dimension lines to carry over
     *  @param labels `false` for no labels
     *  @returns the new dimension lines in the projection
     */
    projectAnnotations(source:AnyShapeOrCollection, projection:AnyShapeCollection, dims?:boolean|Array<DimensionLine>, labels?:boolean):Array<DimensionLine>
    {
        if(typeof (projection as any)?.toScreen !== 'function'){ return [] }
        if(labels !== false){ this._projectLabels(source, projection); }
        if(dims === false){ return [] }

        const picked = Array.isArray(dims) ? dims : this._dimensionLinesOf(source);
        return picked
                .filter(d => d instanceof DimensionLine && !(d as any)._projectedFrom) // not a drawing's own
                .map(d =>
                {
                    const projected = d.projected(projection);
                    if(projected){ (projected as any)._projectedFrom = d }
                    return projected;
                })
                .filter(Boolean);
    }

    /** Carry the labels and callouts of the visible Shapes of `source` into its projection.
     *  A callout is told what `source` is, so it can tell whether the model hides its anchor. */
    _projectLabels(source:AnyShapeOrCollection, projection:AnyShapeCollection):Array<Label|Callout>
    {
        const flat = (s:any):Array<any> => s?.isShapeCollection?.() ? [s, ...s.toArray().flatMap(flat)] : [s];
        const shapes = new Set(flat(source).filter((s:any) => s && s.style?.visible !== false));
        return this.annotations
                .filter((a):a is Label|Callout => (a instanceof Label || a instanceof Callout) && !(a as any)._projectedFrom
                    && shapes.has((a as Label|Callout).targetShape ?? (a as Label|Callout).linkedTo))
                .map(a =>
                {
                    const projected = (a instanceof Callout) ? a.projected(projection, source) : a.projected(projection);
                    if(projected){ (projected as any)._projectedFrom = a }
                    return projected;
                })
                .filter(Boolean) as Array<Label|Callout>;
    }

    /** Dimension lines linked to a Shape or collection, or measuring inside its bounds */
    _dimensionLinesOf(source:AnyShapeOrCollection):Array<DimensionLine>
    {
        const bbox = (source as any)?.bbox?.();
        if(!bbox){ return [] }

        const members = (source as any)?.isShapeCollection?.() ? (source as any).toArray() : [];
        const shapes = new Set([source, ...members]);
        const [min, max] = [bbox.min(), bbox.max()];
        const tolerance = Math.max(1e-6, Math.hypot(max.x - min.x, max.y - min.y, max.z - min.z) * 1e-6);
        const inside = (p:Point) => ['x','y','z'].every(a => p[a] >= min[a] - tolerance && p[a] <= max[a] + tolerance);

        return this.annotations.filter((a):a is DimensionLine =>
            a instanceof DimensionLine
            && (shapes.has((a as DimensionLine).linkedTo)
                || (inside((a as DimensionLine).targetStart) && inside((a as DimensionLine).targetEnd))));
    }

    addAnnotations(annotations:Array<Annotation>):this
    {
        if(!Array.isArray(annotations)){ return this; }
        const checkedAnnotations = annotations.filter( a => BaseAnnotation.isAnnotation(a));
        this.annotations = this.annotations.concat(checkedAnnotations as Array<DimensionLine>) as Array<DimensionLine>; // NOTE: avoid doubles with Annotator.unique()
    }

    setAnnotations(annotations:Array<Annotation>):this
    {
        if(!Array.isArray(annotations)){ return this; }
        const checkedAnnotations = annotations.filter( a => BaseAnnotation.isAnnotation(a));
        this.annotations = checkedAnnotations;
    }

    /** The annotations the scene shows, as data. See interfaces like DimensionLineData.
     *  One linked to a Shape shows only while that Shape is in the scene and visible, so the
     *  dimension lines an isometry carries over leave with it when it is made tmp(). Drawings
     *  are not affected: they take the annotations linked to the Shapes they draw. */
    getAnnotationsData():Array<AnnotationData> // TODO: more types
    {
        return this.annotations
            .filter(a => this._shownInScene((a as any).linkedTo))
            .map(a => a.toData());
    }

    /** Whether annotations linked to `to` (a Shape, a collection, or nothing) show in the scene:
     *  when linked to nothing, or when it or one of its Shapes is in the scene and not hidden.
     *  A sub-shape handed out by an accessor (box.edges().first()) has no scene node of its own
     *  but carries the scene it came from; tmp() and removeFromScene() clear both. */
    _shownInScene(to:any):boolean
    {
        if(!to){ return true }
        if(to.isShapeCollection?.()){ return to.toArray().some((s:any) => this._shownInScene(s)) }

        const visible = to.style?.explicitData?.().visible ?? to._node?.effectiveStyle?.().visible;
        return !!(to._node || to._scene) && visible !== false;
    }

    /** Reset annotations */
    reset()
    {
        this.annotations = [];
    }

    //// GENERATE DIMENSIONS ON SHAPES ////

    //@checkInput(['ShapeOrCollection', ['DimensionOptions', null], ['AnnotationAutoDimStrategy', null]], ['ShapeCollection', 'auto','auto'])
    /** Dimension `shapes` automatically. Levels are given as { x | y | z }, as separate arguments
     *  or in arrays: autoDim(shapes, { y: 219, offset: 300 }, { x: 0.25 }). A string is the
     *  strategy ('part', 'levels', 'circles' or 'view'); another object the options of that strategy.
     *  The older { levels: [{ axis, at }] } still works, with a warning. */
    autoDim(shapes:AnyShapeCollection, ...args:Array<DimensionLevelLine|Array<DimensionLevelLine>|DimensionOptions|DimensionLevelSettings|AnnotationAutoDimStrategy|null|undefined>)
    {
        const { levels, options, settings, strategy: given } = this._autoDimArgs(args);

        // Levels name their own strategy — otherwise a 3D Shape/collection handed explicit levels
        // fell through to _getAutoDimStrategy(), which only knows how to pick for flat geometry,
        // and silently produced nothing.
        const strategy = given
                    || (levels.length ? 'levels' : null)
                    || this._getAutoDimStrategy(shapes);

        switch (strategy)
        {
            case 'part':
                return this.autoDimPart(shapes, options as DimensionOptions);
            case 'levels':
                // what goes for all levels ({ dashed: true }): given beside them, or as options
                return this.autoDimLevels(shapes, { ...(options ?? {}), ...settings, levels } as DimensionLevelSettings);
            case 'circles':
                this.autoDimCircles(shapes, options);
                return shapes;
            case 'view':
                this.autoDimView(shapes, options as ViewDimensionOptions);
                return shapes;
            default:
                console.error(`Annotator::autoDim(shapes,strategy): No automatic strategy found. Please supply one (like 'part' or 'levels') as argument`);
                return null;
        }
        
    }

    /** The arguments of autoDim() sorted out: the levels, given as { x | y | z } (or, deprecated,
     *  as { levels: [{ axis, at }] } or { axis, at }), the options of a 'part' and the strategy */
    _autoDimArgs(args:Array<any>):{ levels:Array<DimensionLevel>, options:DimensionOptions|undefined, settings:Record<string, any>, strategy:AnnotationAutoDimStrategy|undefined }
    {
        const AXES = ['x', 'y', 'z'] as Array<MainAxis>;
        // once a call: { levels: [{ axis, at }, ...] } is one old form, not one per level
        let warned = false;
        const deprecated = (form:string) =>
        {
            if(warned){ return }
            warned = true;
            console.warn(`autoDim(): ${form} is deprecated. Give each level as the line it cuts at, `
                + `like autoDim({ y: 219, offset: 300 }, { x: 0.25 }): { y: 219 } is the line y = 219, measuring along x.`);
        };

        // one level, in either form
        const level = (l:any):DimensionLevel|null =>
        {
            if(!l || typeof l !== 'object'){ return null }
            const axes = AXES.filter(a => typeof l[a] === 'number');
            if(axes.length > 1){ throw new Error(`autoDim(): a level is one line: give x, y or z, not ${axes.join(' and ')} (${JSON.stringify(l)})`) }
            if(axes.length === 1)
            {
                const { x, y, z, ...rest } = l;
                return { ...rest, axis: axes[0]!, at: l[axes[0]!] } as DimensionLevel;
            }
            if(l.axis !== undefined && l.at !== undefined)
            {
                deprecated(`A level as { axis: '${l.axis}', at: ${l.at} }`);
                return { ...l } as DimensionLevel;
            }
            return null;
        };

        const found = args.filter(a => a !== null && a !== undefined).reduce((acc, a) =>
        {
            if(typeof a === 'string'){ return { ...acc, strategy: a as AnnotationAutoDimStrategy } }
            if(Array.isArray(a)){ return { ...acc, items: [...acc.items, ...a] } }
            if(Array.isArray(a?.levels))
            {
                deprecated(`autoDim({ levels: [...] })`);
                // the settings beside the levels ({ dashed: true }) go for all of them
                const { levels, ...rest } = a;
                return { ...acc, items: [...acc.items, ...levels], settings: { ...acc.settings, ...rest } };
            }
            if(typeof a === 'object' && (AXES.some(k => typeof a[k] === 'number') || (a.axis !== undefined && a.at !== undefined)))
            {
                return { ...acc, items: [...acc.items, a] };
            }
            if(typeof a === 'object'){ return { ...acc, options: { ...(acc.options ?? {}), ...a } } }
            throw new Error(`autoDim(): cannot use ${JSON.stringify(a)}: give levels like { y: 219 }, a strategy ('part', 'levels', 'circles', 'view') or options`);
        }, { items: [] as Array<any>, options: undefined as DimensionOptions|undefined, settings: {} as Record<string, any>, strategy: undefined as AnnotationAutoDimStrategy|undefined });

        const levels = found.items.map(item =>
        {
            const l = level(item);
            if(!l){ throw new Error(`autoDim(): ${JSON.stringify(item)} is not a level: give the line it cuts at, like { y: 219 } or { x: 0.25 }`) }
            return l;
        });
        return { levels, options: found.options, settings: found.settings, strategy: found.strategy };
    }

    /** Try to determine the best auto dimensioning strategy 
     *  These strategies are now available:
     *      - Part: One clear 2D Shape (possible with holes). Dimensioning mostly focused on producing that Shape
     *      - Levels: Complex collection of Shapes. Dimensioning along levels of the collection
    */
    //@checkInput('ShapeOrCollection', 'ShapeCollection')
    _getAutoDimStrategy(shapes:AnyShapeCollection):AnnotationAutoDimStrategy
    {
        if(shapes.length === 1 && shapes.first().is2D()) // TODO: better
        {
            return 'part'
        }
        else if (shapes.bbox().is2D())
        {
            return 'levels'
        }
        else {
            console.warn(`Annotator._getAutoDimStrategy(): cannot pick a strategy for these Shapes. `+
                `'part' needs a single flat 2D Shape, 'levels' a flat collection. Supply a strategy `+
                `(or levels, like autoDim({ y: 219 }, { x: 0.25 })) yourself.`)
            return null;
        }
    }

    /** Generate dimension lines for a 2D Part on XY plane slighly focused on production by cutting
     *      We take an approach of dimension line levels:
     *         1. Outset bbox of Shape: the stock dimensions
     *         2. Dimension the edges on, and parallel to the bbox outside 
     *         3. Add any dimensions of edges that are not yet done. Avoid doubles
     * 
     * @param shapes Shape or ShapeCollection to dimension
     * @returns ShapeCollection
     */
    //@checkInput(['ShapeOrCollection', ['DimensionOptions', null]], ['ShapeCollection', 'auto'])
    autoDimPart(shapes:AnyShapeCollection, options?:DimensionOptions):AnyShapeCollection
    {
        const OFFSET_PER_LEVEL = 30;
        const DIMENSION_MIN_DISTANCE = 1;
        const LEVEL_COORD_ROUND_DECIMALS = 0; // round to full units
        const LEVEL_CHECK_VERTICES_TOLERANCE = 3; // when check
        const SIDE_VERTICES_UNIQUE_TOLERANCE = 1;

        // Take some settings from optional settings
        const dimLevelOffset = options?.offset || OFFSET_PER_LEVEL;

        const dimUnits = options?.units;
        
        const part = shapes.first();
        const newAnnotations = [] as Array<Annotation>;

        // NOTE: check the bbox, not only part.is2D() — a meshup Polygon reports is2D() true by
        // definition (it is planar), even when it sits tilted in space. Part dimensioning needs
        // a part that is actually flat along an axis.
        if(!part.is2D() || !(part as any).bbox()?.is2D())
        {
            throw new Error('Annotator.autoDimPart(): Please make sure you have a 2D part on the XY plane! Use layflat() to lay a tilted part down first.');
        }

        // Level 1: stock size (bbox)
        // NOTE: dimension the bbox side edges through makeDimensionLine() rather than
        // sideEdge.dimension() — a bbox side is a throwaway Shape that carries no modeler
        // (and so no annotator) in the mesh kernel.
        const partBbox = (part as any).bbox(false) as Bbox; // brep takes a 'add to scene' flag, meshup ignores it
        [partBbox.back(), partBbox.left()].forEach(sideEdge =>
        {
            if(typeof (sideEdge as any)?.start !== 'function'){ return; } // 3D/degenerate bbox: no side edge
            const stockDim = this.makeDimensionLine(
                (sideEdge as Curve).start() as any,
                (sideEdge as Curve).end() as any,
                {
                    offset: dimLevelOffset * 3,
                    units: dimUnits,
                    offsetVec: (sideEdge as Curve).center().toVector().subtracted(partBbox.center()).normalize(),
                });
            stockDim.link(part);
            newAnnotations.push(stockDim);
        });


        // Level 2: edges on and parallel to sides of bbox
        const bboxRect = partBbox.rect(); // null when the bbox is not flat (both kernels warn)
        const bboxSideEdges = (bboxRect ? bboxRect.edges().toArray() : []) as Array<Curve>;
        // NOTE: cache the part's edges — both kernels hand out fresh Shape instances per
        // edges() call, and sideEdgesUsed.has() below matches on identity.
        const partEdges = (part as any).edges() as AnyShapeCollection;
        // A collection of the PART's kernel, not the script's: a bbox rect in a brep script is a
        // meshup Curve, whose edges brep's has() refuses (and brep's has() matches OC-same edges)
        const sideEdgesUsed = new ((partEdges as any).constructor)() as AnyShapeCollection;

        bboxSideEdges.forEach((sideEdge,i) => 
        {
            const sideDir = sideEdge.direction().normalized().round().abs();
            const sideDir90 = sideDir.copy().rotateZ(90).abs();
            
            const sideAlongAxis = (sideDir.equals([1,0,0])) ? 'x' : (sideDir.equals([0,1,0])) ? 'y' : false;
            const sideIsOrtho = !!sideAlongAxis;
            const levelCoordAxis = (sideIsOrtho) ? (sideAlongAxis === 'x') ? 'y' : 'x' : null; // dimension level coord that stays same
            const levelCoordValue = roundTo(sideEdge.center()[levelCoordAxis],LEVEL_COORD_ROUND_DECIMALS);

            // These are the original edges on the sides of the part (this can also be only with one vertex)
            const sideEdges = partEdges
                            .intersecting(sideEdge)
                            .filter(e => {
                                return !(e as Curve).direction().normalize().abs().round().equals(sideDir90) // no perpendicular
                                    && (!e.direction().isOrtho() || (e.direction().isOrtho() && roundTo(e.center()[levelCoordAxis], LEVEL_COORD_ROUND_DECIMALS) === levelCoordValue)) // ortho edges need to be on side, other we allow
                            });

            // We keep track of those, so we don't use them twice
            sideEdgesUsed.addUnique(sideEdges);

            const sideDimOffsetVec = sideEdge.center().toVector().subtracted(part.bbox().center()).normalize();
            /*
            // Not really needed
            if (part.bbox().center().distance(sideEdge.center().copy(false).move(sideDimOffsetVec)) 
                    < part.bbox().center().distance(sideEdge.center().copy(false).move(sideDimOffsetVec.reversed())))
            {
                sideDimOffsetVec.reverse();
            }
            */
            
            // Generate dimension lines along sides
            const dimLevelVertices = (sideEdges
                    .vertices() as any)
                    .add(sideEdge.start(), sideEdge.end())
                    .unique(SIDE_VERTICES_UNIQUE_TOLERANCE) // again: tolerance to be more robust!
                     // make sure we don't include points that are not on level, with tolerance
                    .filter((v) => Math.abs(roundTo(v[levelCoordAxis],LEVEL_COORD_ROUND_DECIMALS) - levelCoordValue) < LEVEL_CHECK_VERTICES_TOLERANCE )
                    .sort((v1,v2) => {
                        // sort x,y ascending. 
                        if(sideAlongAxis === 'x')
                        {
                            // sort on x-axis
                            return v1.x - v2.x;
                        }
                        else {
                            // sort on y-axis
                            return v1.y - v2.y;
                        }
                    })
                    .toArray();

            // Only more than 2 points, otherwise the bbox is sufficient
            if(dimLevelVertices.length > 2)
            {
                dimLevelVertices.forEach((v,i,arr) => 
                {
                    if(i !== 0) // skip first
                    {
                        if(v.distance(arr[i-1]) >= DIMENSION_MIN_DISTANCE)
                        {
                            const dim = this.makeDimensionLine(
                                arr[i-1] as PointLike,
                                v as PointLike, 
                                { 
                                    offsetVec: sideDimOffsetVec, 
                                    offset: dimLevelOffset * 2, 
                                    units: dimUnits,
                                    ortho: sideAlongAxis // always orthogonal
                                });
                            dim.link(part); // link to part as main shape
                            newAnnotations.push(dim)
                        }
                    }
                })
            }
        })

        
        // Level 3 - remaining Edges by direction and length
        // NOTE: skip closed edges (a circle/ellipse). They are loops with no distinct start and
        // end, so they cannot become a single dimension line — fromEdge() would build a
        // zero-length line and throw. Their extent is already covered by the level-1 bbox dims.
        //       The sides a round hole is drawn with (a mesh Polygon) are no lengths of the part either.
        const circles = shapes.toArray().flatMap(circlesOf);
        const remainingEdges = partEdges
                                .filter(e => !sideEdgesUsed.has(e)
                                    && !DimensionLine.isClosedProfile(e)
                                    && !circles.some(circle => isSideOf(e, circle)));
                                    //&& bboxSideEdges.every(bboxEdge => !e.intersects(bboxEdge)));

        remainingEdges.forEach((e,i) =>
        {
            const dim = this.makeDimensionLine()
                            .fromEdge(e as Curve, { offset: dimLevelOffset * 1  })
            newAnnotations.push(dim)
        });
        
        // Level 4 - the diameters of the holes
        newAnnotations.push(...this._dimensionCircles(shapes, { units: dimUnits, roundDecimals: options?.roundDecimals }));

        // Check all annotations one last time and make sure they are unique
        const uniqueAnnotations = this.unique(newAnnotations);
        part.addAnnotations(uniqueAnnotations);
        this.addAnnotations(uniqueAnnotations); // Add to list 
        this.removeSameAtSmallDistance(dimLevelOffset); // Also remove dimensions lines that are too close too each other

        return shapes;
    }

    /** Dimension a flat drawing, like an elevation: its overall width and height, the diameters of
     *  its circles, and with `steps` where its outline jumps, like the head of a bolt. A section is
     *  measured on what it cuts: the walls, not the eaves beyond them.
     *
     *  make.foldoutView() dimensions its views with it.
     *
     *  @param view    Shapes that lie flat on XY, like those of elevation() or section()
     *  @param options See ViewDimensionOptions. `offset`: from the drawing to the overall sizes
     *                 (default a tenth of its largest side); the steps go halfway
     *  @returns the new dimension lines
     *
     *  @example
     *  collection(bolt).elevation('front').autoDim('view', { steps: true })
     */
    autoDimView(view:AnyShapeCollection, options:ViewDimensionOptions = {}):Array<DimensionLine>
    {
        const { sides = ['bottom', 'left'], diameters = true, steps = false, given } = options;
        const units = options.units ?? this._archiyou.modeler.units();
        const roundDecimals = options.roundDecimals ?? 1;

        const drawing = view.bbox();
        const cut = (view as any).groupNames?.().includes('cut') ? (view as any).group('cut') : null;
        const measured = cut?.toArray().length ? cut.bbox() : drawing;
        const [min, max] = [measured.min(), measured.max()];
        const offset = options.offset ?? Math.max(drawing.width(), drawing.depth()) / 10;

        // a dimension along a side, `distance` out of the whole drawing
        const dimension = (side:ViewSide, from:number, to:number, distance:number) =>
        {
            const axis:Axis = isWidth(side) ? 'x' : 'y';
            const across:Axis = isWidth(side) ? 'y' : 'x';
            const sign = (side === 'bottom' || side === 'left') ? -1 : 1;
            const edge = (sign < 0) ? min[across] : max[across];
            const outside = (sign < 0) ? edge - drawing.min()[across] : drawing.max()[across] - edge;
            const at = (position:number) => ((axis === 'x') ? [position, edge, 0] : [edge, position, 0]) as [number, number, number];
            const toward = new this.classes.Vector(...((axis === 'x') ? [0, sign, 0] : [sign, 0, 0]) as [number, number, number]);

            const dim = this.makeDimensionLine(at(from), at(to),
                            { offset: outside + distance, offsetVec: toward, units, roundDecimals });
            dim._planeNormalFixed = [0, 0, 1]; // drawn on XY
            dim.link(view.first());
            dim.setOffsetVec(toward); // link() recalculates it
            return dim;
        };
        const isWidth = (side:ViewSide) => side === 'bottom' || side === 'top';

        const overall = sides.map(side => isWidth(side)
            ? dimension(side, min.x, max.x, offset)
            : dimension(side, min.y, max.y, offset));

        const stepSides = steps
            ? [sides.find(isWidth) ?? 'bottom', sides.find(side => !isWidth(side)) ?? 'left'] as Array<ViewSide>
            : [];
        const segments = steps ? this._segmentsOf(cut?.toArray().length ? cut : view) : [];
        const chains = stepSides.flatMap(side =>
        {
            const axis:Axis = isWidth(side) ? 'x' : 'y';
            const isGiven = (size:number) => (given?.[axis] ?? []).some(other => Math.abs(other - size) <= size * 1e-3);
            return stepsAlong(segments, axis)
                .filter(([from, to]) => !isGiven(to - from))
                .map(([from, to]) => dimension(side, from, to, offset / 2));
        });

        const circles = diameters ? this._dimensionCircles(view, { units, roundDecimals }) : [];
        const dims = [...overall, ...chains, ...circles];
        this.addAnnotations(dims);
        return dims;
    }

    /** Every straight piece of the lines of a flat drawing */
    _segmentsOf(drawing:AnyShapeCollection):Array<Segment2D>
    {
        return drawing.toArray().flatMap((curve:any) =>
        {
            const points:Array<Point2D> = curve?.points?.().map((p:any) => ({ x: p.x, y: p.y })) ?? [];
            const closing = (points.length > 2 && (curve.isClosed?.() ?? curve.closed?.())) ? [points[0]!] : [];
            return [...points, ...closing]
                .slice(1)
                .map((point, i) => [points[i]!, point] as Segment2D);
        });
    }

    /** Dimension the circles in a flat drawing or part, like the holes in the top view of a plate:
     *  a line across the circle, with its diameter as 'Ø5'. Every diameter is given once, with how
     *  many there are of it: '4x Ø5'. A circle as large as the whole drawing is left out: its size
     *  is that of the drawing.
     *
     *  @param shapes  Shapes that lie flat on XY, like those of elevation() or section()
     *  @param options units, and roundDecimals (default 1: a hole of 4.5 is not one of 5)
     *  @returns the new dimension lines
     *
     *  @example
     *  plate = box(100, 60, 5).subtract(cylinder(4.5, 20))
     *  collection(plate).elevation('top').autoDim('circles')
     */
    autoDimCircles(shapes:AnyShapeCollection, options?:DimensionOptions):Array<DimensionLine>
    {
        const dims = this._dimensionCircles(shapes, options);
        this.addAnnotations(dims);
        return dims;
    }

    /** The dimension lines of autoDimCircles(), linked to their circles but not in the list yet */
    _dimensionCircles(shapes:AnyShapeCollection, options?:DimensionOptions):Array<DimensionLine>
    {
        const SAME_DIAMETER = 1e-3; // as a part of the diameter
        const TURN = Math.PI / 4;   // of a line across a circle that has another one in it

        const bbox = shapes.bbox();
        const isOutline = ({ diameter }:FlatCircle) =>
            [bbox.width(), bbox.depth()].every(size => Math.abs(size - diameter) <= 0.01 * diameter);

        // how far a circle is from the sides of the drawing: the more, the more room for its value
        const [min, max] = [bbox.min(), bbox.max()];
        const room = ({ x, y }:FlatCircle) => roundTo(Math.min(x - min.x, max.x - x, y - min.y, max.y - y), 3);

        // from the smallest up, the ones of a diameter from the one with the most room on
        const sizes = shapes.toArray()
            .flatMap(circlesOf)
            .filter(circle => !isOutline(circle))
            .sort((a, b) => a.diameter - b.diameter)
            .reduce((groups:Array<Array<FlatCircle>>, circle) =>
            {
                const group = groups.at(-1);
                const same = group && circle.diameter - group[0]!.diameter <= SAME_DIAMETER * circle.diameter;
                return same ? [...groups.slice(0, -1), [...group, circle]] : [...groups, [circle]];
            }, [])
            .map(group => group.sort((a, b) => (room(b) - room(a)) || (b.y - a.y) || (a.x - b.x)));

        // a circle around one that has its line already: take another one of that diameter, or turn
        const used = [] as Array<FlatCircle>;
        const linesAt = (circle:FlatCircle) => used
            .filter(({ x, y }) => Math.hypot(x - circle.x, y - circle.y) < circle.diameter / 2)
            .length;

        return sizes.map(group =>
        {
            const circle = group.find(c => linesAt(c) === 0) ?? group[0]!;
            const angle = linesAt(circle) * TURN;
            used.push(circle);

            const [dx, dy] = [Math.cos(angle), Math.sin(angle)].map(v => v * circle.diameter / 2) as [number, number];
            const across = new this.classes.Vector(-Math.sin(angle), Math.cos(angle), 0);
            const dim = this.makeDimensionLine(
                [circle.x - dx, circle.y - dy, circle.z],
                [circle.x + dx, circle.y + dy, circle.z],
                {
                    ...(options?.units ? { units: options.units } : {}),
                    offset: 0,
                    offsetVec: across,
                    roundDecimals: options?.roundDecimals ?? 1,
                    prefix: (group.length > 1) ? `${group.length}x Ø` : 'Ø',
                });
            dim._planeNormalFixed = [0, 0, 1]; // drawn on XY
            dim.link(circle.shape);
            dim.setOffsetVec(across); // link() recalculates it
            return dim;
        });
    }

    /** Make (semi) automatic dimension lines through the Shapes of this collection at levels (in percentage of total size or absolute coords) along MainAxis within bbox
     *    @param options:AutoDimSettings
     *    {
     *       levels: Array< Record<MainAxis,number>
     *       minDistance: number (0-1)
     *       dashed: boolean (default false): measure to dashed lines too (grid lines, hidden lines)
     *    }
     * 
     */
    //@checkInput(['ShapeOrCollection','DimensionLevelSettings'], ['ShapeCollection', 'auto'])
    autoDimLevels(collection:AnyShapeCollection, settings?:DimensionLevelSettings):Array<DimensionLine>
    {
        const BBOX_MARGIN = 10;
        const SECTION_PLANE_DEPTH = 2;
        const DIMENSION_LINE_OFFSET_FROM_BBOX = 30;
        const DEFAULT_MIN_DISTANCE = 0;
        const ADD_BBOX_OUTLINE_TO_LEVEL_SECTION = true;

        if(!settings || !Array.isArray(settings?.levels)){ throw new Error('Annotator.autoDimLevels(options): No autoDim settings given. Please supply levels ({ axis:x|y|z, at:number }]). Level options are minDistance, coordType, and offset')}

        const collectionBbox = collection.bbox(false); // No annotations here!
        const autoDimLines = [];

        /*  Where the Shapes cross a level: the coordinates along rangeAxis of a line through the
            whole bbox at levelAxis = coord. The dimension lines are built from these only, and a
            span measured at two levels is checked with them (measuredBefore below). */
        const crossingsCache = new Map<string, Array<number>>();
        // the line-work a level is cut through: without its dashed lines unless asked for them
        let solid:AnyShapeCollection|null = null;
        const linework = (dashed:boolean):AnyShapeCollection =>
            dashed ? collection : (solid ??= this._withoutDashed(collection));

        /*  With dimensions from the bbox too, section its outline along with the Shapes. Only a
            flat bbox has an outline - a 3D collection sectioned at levels (the main use of this
            strategy) has none. brep hands back a Face, meshup the outline Curve itself. Made
            once, and kept out of the scene: brep's raw rect is never in it, meshup's rect()
            puts itself there. */
        const bboxRect:any = (ADD_BBOX_OUTLINE_TO_LEVEL_SECTION && collectionBbox.is2D())
            ? ((collectionBbox as any)._rectRaw?.() ?? collectionBbox.rect())
            : null;
        bboxRect?.removeFromScene?.();
        // The outline is read off its edges on both kernels: a collection() measures itself with
        // meshup's Bbox, so on brep too its outline can be a meshup Curve, which no brep Face cuts.
        const bboxOutline = (typeof bboxRect?._toWire === 'function') ? bboxRect._toWire() : bboxRect;
        const crossingsAt = (levelAxis:MainAxis, rangeAxis:MainAxis, depthAxis:MainAxis, coord:number, dashed:boolean):Array<number> =>
        {
            const key = `${levelAxis}${rangeAxis}${roundTo(coord, 4)}${dashed ? 'dashed' : ''}`;
            const cut = linework(dashed) as any;
            if(crossingsCache.has(key)){ return crossingsCache.get(key)! }
            const start = new this.classes.Point(0,0,0)['set'+rangeAxis.toUpperCase()](collectionBbox.min()[rangeAxis] - BBOX_MARGIN);
            const end = new this.classes.Point(0,0,0)['set'+rangeAxis.toUpperCase()](collectionBbox.max()[rangeAxis] + BBOX_MARGIN);
            const line = this.classes.Curve.Line(start, end)['move'+levelAxis.toUpperCase()](coord);

            let crossings:Array<number> = [];

            if(typeof (line as any)._extruded === 'function')
            {
                // BREP: section with a real Face, given some depth to deal with accuracy issues
                const sectionPlaneNormal = new this.classes.Vector(0,0,0)['set'+depthAxis.toUpperCase()](1);
                const sectionPlane = (line as any)._extruded(SECTION_PLANE_DEPTH, sectionPlaneNormal)
                                        ['move'+depthAxis.toUpperCase()](-SECTION_PLANE_DEPTH/2);

                // NOTE: we can get intersections of Shapes: points, lines, planes
                // We just check all their points
                const onShapes:Array<number> = cut['_intersections'](sectionPlane).toArray()
                                    .flatMap((int:any) => int.vertices().toArray().map((v:any) => roundTo(v[rangeAxis], 4)));
                const onOutline = this._levelCrossingCoords([bboxOutline], levelAxis, coord, rangeAxis);
                crossings = Array.from(new Set([...onShapes, ...onOutline]));
            }
            else {
                // MESH kernel: it has no section-plane extrude, but sectioning here only ever
                // serves to find where the geometry crosses the level - so read those crossings
                // off the geometry directly (see _levelCrossingCoords).
                crossings = this._levelCrossingCoords(
                        [ ...cut.toArray(), bboxOutline ],
                        levelAxis, coord, rangeAxis);
            }

            crossings.sort((a,b) => a - b); // min first
            crossingsCache.set(key, crossings);
            return crossings;
        }

        /*  A span an earlier level measured between the same edges is not measured again: the
            edges at its ends run from that level to this one, as the studs of a wall run through
            every row across it. Cut between the two levels, its ends are still crossings there.
            Two parts at different heights that are as wide only happen to be: their edges stop
            in between, and both are measured. */
        /*  A level is not compared with itself: its spans lie side by side (another level at the
            same height is, and draws nothing new). Rows drawn on the
            two opposite sides of the drawing (align 'min' and 'max') are both asked for, and
            both kept. Ends this close are the same: a ten-thousandth of the drawing's size, half
            a millimetre on a wall of five metres drawn in mm, as small in a model in metres. */
        const SAME_SPAN = 1e-4 * Math.hypot(collectionBbox.width(), collectionBbox.depth(), collectionBbox.height());
        type Span = { levelAxis:MainAxis, rangeAxis:MainAxis, depthAxis:MainAxis, start:number, end:number, at:number, dashed:boolean, side:'min'|'max'|null, level:number };
        const measured:Array<Span> = [];
        const measuredBefore = (span:Span):boolean =>
            measured.some(m => m.levelAxis === span.levelAxis && m.rangeAxis === span.rangeAxis
                && m.level !== span.level
                && !(m.side && span.side && m.side !== span.side)
                && Math.abs(m.start - span.start) < SAME_SPAN && Math.abs(m.end - span.end) < SAME_SPAN
                && [0.25, 0.5, 0.75].every(t =>
                {
                    const between = crossingsAt(span.levelAxis, span.rangeAxis, span.depthAxis, m.at + t * (span.at - m.at), span.dashed);
                    return [span.start, span.end].every(c => between.some(b => Math.abs(b - c) < SAME_SPAN));
                }));

        // For every level make a section shape, gather intersection points and draw dimension lines
        settings.levels.forEach((lvl,i) => 
        {
            lvl = lvl as DimensionLevel;

            const levelAxis = lvl?.axis // axis of dimension cutting line
            let levelCoord = lvl?.at; // percentage of size along levelAxis
            
            // NOTE: if coordType not given, We take it that if the level is given in 0 < coord > 1.0 it is absolute
            const levelCoordType = !lvl?.coordType && ((levelCoord < 0 || levelCoord > 1 ) ? 'absolute' : 'relative');

            if(levelCoordType === 'relative')
            {
                levelCoord = (levelCoord > 1.0) ? 1.0 : levelCoord; 
                levelCoord = (levelCoord < 0) ? 0.0 : levelCoord;
            }
            
            const bboxSize = collectionBbox.sizeAlongAxis(levelAxis);
            const rangeAxis = (['x','y','z'] as Array<MainAxis>).find((a) => a !== levelAxis && collectionBbox.axisMissingIn2D() !== a); // dimension section line along this axis

            const sectionLineDepthAxis = (['x','y','z'] as Array<MainAxis>).find(a => a !== levelAxis && a !== rangeAxis); // this axis is not really in play
            const sectionLineRangeStart = collectionBbox.min()[rangeAxis] - BBOX_MARGIN;
            const sectionLineRangeEnd = collectionBbox.max()[rangeAxis] + BBOX_MARGIN;
            const sectionLineStart = new this.classes.Point(0,0,0)['set'+rangeAxis.toUpperCase()](sectionLineRangeStart);
            const sectionLineEnd = new this.classes.Point(0,0,0)['set'+rangeAxis.toUpperCase()](sectionLineRangeEnd);
            const sectionLineLevelCoord = (levelCoordType === 'relative') 
                                                ? collectionBbox.minAtAxis(levelAxis) + levelCoord*bboxSize 
                                                : levelCoord;

            const sectionLine = this.classes.Curve.Line(sectionLineStart,sectionLineEnd) // set basic section line
                                            ['move'+levelAxis.toUpperCase()](sectionLineLevelCoord); // move line to level coord

            if(lvl?.showLine){ sectionLine.color('red').addToScene() };


            // Coordinates along rangeAxis where the Shapes cross this level - the only thing
            // the dimension lines below are built from.
            const dashed = lvl?.dashed ?? settings?.dashed ?? false;
            const level = i;
            const intersectionPointsAlongRangeAxis = crossingsAt(levelAxis, rangeAxis, sectionLineDepthAxis, sectionLineLevelCoord, dashed);

            if(intersectionPointsAlongRangeAxis.length === 0)
            {
                /*  An absolute level is a WORLD coordinate: moving the drawing after picking
                    the levels (elevation(...).move(...)) leaves them behind, which is by far
                    the most common way this happens - so say where the Shapes actually are. */
                const lvlMin = roundTo(collectionBbox.minAtAxis(levelAxis), 2);
                const lvlMax = roundTo(collectionBbox.minAtAxis(levelAxis) + bboxSize, 2);
                const outside = (sectionLineLevelCoord < lvlMin) || (sectionLineLevelCoord > lvlMax);

                console.warn(`Annotator::autoDimLevels(): level "${levelAxis}=${levelCoord}" [${levelCoordType}] `
                    + `did not cut any Shapes` 
                    + (outside
                        ? `: ${levelAxis}=${roundTo(sectionLineLevelCoord,2)} is OUTSIDE the Shapes, which are at `
                          + `${levelAxis}=[${lvlMin},${lvlMax}]. An absolute level is a world coordinate - if you `
                          + `moved these Shapes (elevation().move(...)) the level did not move with them. Use a `
                          + `relative level (0-1) or set the level after moving.`
                        : `.`))
            }

            
            // Now make the dimension lines at a given coord (parallel to section line) 
            // based on align ('min','max,'auto') and offset
            let dimLinesLevelCoord = sectionLineLevelCoord;
            let side:'min'|'max'|null = null; // the side of the drawing the row is drawn on, if any

            if(lvl?.align === false)
            {
                // user diabled align by setting it to false. Default is auto align (see below)
            }
            else if ( lvl?.align === true || lvl?.align === 'auto' || (lvl?.align ?? true) === true ) // last term checks nullish
            {
                // section line on side of bbox at levelAxis that is closest to given sectionLineLevelCoord
                const minSide = collectionBbox['min'+levelAxis.toUpperCase()]();
                const maxSide = collectionBbox['max'+levelAxis.toUpperCase()]();
                side = Math.abs(sectionLineLevelCoord - minSide) <  Math.abs(sectionLineLevelCoord - maxSide) ? 'min' : 'max';
                dimLinesLevelCoord = (side === 'min') ? minSide : maxSide;
            }
            else if(['min','max'].includes(lvl?.align as string))
            {
                side = lvl.align as 'min'|'max';
                dimLinesLevelCoord = collectionBbox[lvl.align+levelAxis.toUpperCase()]() 
            }

            const minDistance = lvl?.minDistance ?? DEFAULT_MIN_DISTANCE;

            /*  Offset Vector for the dimension lines: perpendicular to the section line within
                the XY workplane, then flipped so it always points away from the collection.
                Computed from the direction rather than via Curve.normal(): that is brep
                Edge.normal()'s own definition, but meshup's Curve.normal() is the PLANE normal
                (z for a line in XY), which would push the dimension lines out of the drawing. */
            const sectionDir = sectionLine.direction();
            const sectionDirLength = Math.hypot(sectionDir.x, sectionDir.y, sectionDir.z);
            const dirIsAlongZ = (sectionDirLength > 0) && (Math.abs(sectionDir.z) / sectionDirLength > 1 - 1e-9);
            const workplaneNormal = new this.classes.Vector(0, dirIsAlongZ ? 1 : 0, dirIsAlongZ ? 0 : 1);
            // brep's Vector.crossed() copies; meshup's cross() mutates the (freshly made) receiver
            const offsetVec = (typeof (workplaneNormal as any).crossed === 'function')
                                ? (workplaneNormal as any).crossed(sectionDir).normalize()
                                : (workplaneNormal as any).cross(sectionDir).normalize();

            const collectionCenter = collection.center();
            const sectionCenter = sectionLine.center();
            const outwards = sectionCenter.copy().move([offsetVec.x, offsetVec.y, offsetVec.z]);
            const inwards = sectionCenter.copy().move([-offsetVec.x, -offsetVec.y, -offsetVec.z]);
            if(collectionCenter.distance(outwards) < collectionCenter.distance(inwards))
            {
                offsetVec.reverse();
            }

            intersectionPointsAlongRangeAxis.forEach((v,i,arr) => 
            {
                if(i < arr.length -1 )
                {
                    const lineStartCoord = v;
                    const lineEndCoord = arr[i+1];
                    const distance = lineEndCoord - lineStartCoord;
                    const span = { levelAxis, rangeAxis, depthAxis: sectionLineDepthAxis, start: lineStartCoord, end: lineEndCoord, at: sectionLineLevelCoord, dashed, side, level };
                    if(roundTo(distance,3) > minDistance && !measuredBefore(span)) // TODO: Use the dimension value rounding settings to avoid zero values in dim lines
                    {
                        measured.push(span);
                        const dimLineStartPoint = new this.classes.Point(0,0,0)
                                                    ['set'+rangeAxis.toUpperCase()](lineStartCoord)
                                                    ['set'+levelAxis.toLocaleUpperCase()](dimLinesLevelCoord);

                        const dimLineEndPoint = new this.classes.Point(0,0,0)
                                                ['set'+rangeAxis.toUpperCase()](lineEndCoord)
                                                ['set'+levelAxis.toLocaleUpperCase()](dimLinesLevelCoord);

                        const dimLine = this.dimensionLine(
                                            dimLineStartPoint,
                                            dimLineEndPoint,
                                            {  
                                                offset: (lvl?.offset ?? DIMENSION_LINE_OFFSET_FROM_BBOX), 
                                                offsetVec: offsetVec,
                                                roundDecimals: 0,
                                            }
                                        ).link(collection);

                        autoDimLines.push(dimLine);
                    }
                }
            })
        })

        return autoDimLines;
    }

    /** Whether a Shape is drawn dashed: a dash pattern in its style, its own or its layer's
     *  (a Shape that sets it unbroken, continuous(), is not), or a hidden line of a drawing,
     *  which the drawing dashes. The same test the SVG export makes (styleClasses). */
    _isDashed(shape:any):boolean
    {
        const own = shape?.style?.explicitData?.() ?? {};
        const dash = own.stroke?.dash ?? shape?.node?.()?.effectiveStyle?.()?.explicitData?.()?.stroke?.dash;
        return (dash?.length ?? 0) > 0 || (own.classes ?? []).includes('hidden')
            || shape?.attributes?.hidden === true; // a hidden edge of a brep projection
    }

    /** The Shapes of a collection that are not drawn dashed (_isDashed), nor in the 'hidden'
     *  group of a meshup projection: its occluded edges, which the drawing dashes. The group
     *  asked for only when it is there, as the SVG export does (prepareCurves). */
    _withoutDashed(collection:AnyShapeCollection):AnyShapeCollection
    {
        const c = collection as any;
        const hidden = new Set<any>(c?._groups?.has?.('hidden') ? (c.group('hidden')?.toArray?.() ?? []) : []);
        return c.filter((s:any) => !hidden.has(s) && !this._isDashed(s));
    }

    /** Coordinates along `rangeAxis` where Shapes cross the plane `levelAxis = levelCoord`.
     *
     *  The mesh kernel has no section-plane extrude (brep sections with a real Face and
     *  intersects it with the Shapes), but the 'levels' strategy only ever needs the
     *  coordinates at which geometry crosses a level - so read them off the geometry itself:
     *  every edge that spans the level contributes the point where it crosses, and edges
     *  lying IN the level plane contribute both their ends (that is what gives a horizontal
     *  member sectioned along its own face its real extents).
     *
     *  Works for any main axis and for flat drawings (Curves, from elevation()/iso()) as well
     *  as 3D bodies (Meshes) - unlike a WASM slice(), which is tied to the XY plane.
     *
     *  @param shapes - Shapes (nullish entries and nested collections are fine)
     *  @param tolerance - distance from the level plane still counted as lying in it
     */
    _levelCrossingCoords(shapes:Array<any>, levelAxis:MainAxis, levelCoord:number, rangeAxis:MainAxis, tolerance:number=1e-4):Array<number>
    {
        const DEDUPE_DECIMALS = 4; // a level cut hits the same coordinate from many faces/edges
        const coords = new Set<number>();

        const addCoord = (c:number) =>
        {
            if(typeof c !== 'number' || !isFinite(c)){ return }
            coords.add(roundTo(c, DEDUPE_DECIMALS));
        }

        const addSegment = (a:any, b:any) =>
        {
            const da = a[levelAxis] - levelCoord;
            const db = b[levelAxis] - levelCoord;
            const aOnLevel = Math.abs(da) <= tolerance;
            const bOnLevel = Math.abs(db) <= tolerance;

            if(aOnLevel){ addCoord(a[rangeAxis]) }
            if(bOnLevel){ addCoord(b[rangeAxis]) }
            if(aOnLevel || bOnLevel){ return } // touching/lying in the plane: the ends are the crossings
            if((da > 0) === (db > 0)){ return } // both on the same side: no crossing

            const t = da / (da - db);
            addCoord(a[rangeAxis] + t * (b[rangeAxis] - a[rangeAxis]));
        }

        /** Points come in as Point/Vertex (x/y/z) or as raw wasm VertexJs (toArray() only) */
        const asPoint = (v:any):{x:number,y:number,z:number}|null =>
        {
            if(!v){ return null }
            if(typeof v.x === 'number'){ return v }
            if(typeof v.toArray === 'function')
            {
                const [x,y,z] = Array.from(v.toArray() as ArrayLike<number>);
                return { x: x ?? 0, y: y ?? 0, z: z ?? 0 };
            }
            return null;
        }

        const addPolyline = (pnts:Array<any>, closed:boolean) =>
        {
            const p = pnts.map(asPoint).filter(Boolean) as Array<{x:number,y:number,z:number}>;
            for(let i = 0; i < p.length - 1; i++){ addSegment(p[i], p[i+1]) }
            if(closed && p.length > 2){ addSegment(p[p.length-1], p[0]) }
        }

        const addShape = (shape:any) =>
        {
            if(!shape){ return }
            if(typeof shape.isShapeCollection === 'function' && shape.isShapeCollection())
            {
                shape.toArray().forEach(addShape);
            }
            else if(typeof shape.polygons === 'function') // Mesh: every face is a closed loop
            {
                shape.polygons().toArray().forEach((p:any) => addPolyline(p.vertices().toArray(), true));
            }
            else if(typeof shape.tessellate === 'function') // Curve, including compound ones
            {
                addPolyline(shape.tessellate(), false); // a closed Curve tessellates back to its start
                (shape.holes?.() ?? []).forEach(addShape); // copies of the kernel-owned holes
            }
            else if(typeof shape.vertices === 'function') // Polygon and other face-like Shapes
            {
                addPolyline(shape.vertices().toArray(), true);
                const holes = shape.inner?.()?.holes?.() ?? []; // interior holes live on the kernel polygon
                holes.forEach((hole:Array<any>) => addPolyline(hole, true));
            }
            else if(typeof shape[levelAxis] === 'number') // Vertex / Point
            {
                if(Math.abs(shape[levelAxis] - levelCoord) <= tolerance){ addCoord(shape[rangeAxis]) }
            }
        }

        shapes.forEach(addShape);

        return Array.from(coords);
    }

    //// MANAGING MULTIPLE ANNOTATIONS 

    /** Filter out the same annotations
     *  See isSame for config flags
     */
    unique(annotations:Array<Annotation>, flags:Record<string,any> = {}):Array<Annotation>
    {
        if(!Array.isArray(annotations))
        {
            console.error(`Annotator::unique(annotations): Please supply annotations in Array!`);
            return annotations;
        }

        const annotationsById = annotations
                                    .filter(a => BaseAnnotation.isAnnotation(a))
                                    .reduce((acc,a) => {
                                        const id = a.sameId(flags);
                                        if(!acc[id]) acc[id] = a; // first only
                                        return acc;
                                    }, {} as Record<string,Annotation>); // NOTE: first ones are keps                                

        const uniqueAnnotations = Object.values(annotationsById);

        return uniqueAnnotations;
    }

    /** Remove annotations that have same value and are close to each other */
    removeSameAtSmallDistance(d:number, sameFlags:Record<string,any>={}):this
    {
        // Annotations grouped by same id
        const annotationsGroups = this.getAnnotations()
                                        .reduce((acc,a) => 
                                        {
                                                const sameId = a.sameId({ ...sameFlags, compareWithShape: false }); // exclude shape
                                                (!acc[sameId]) ? acc[sameId] = [a] : acc[sameId].push(a);
                                                return acc;
                                        }, {});

        const selectedAnnotations = [] as Array<Annotation>;
        
        Object.keys(annotationsGroups).forEach( id => 
        {
            const groupedAnnotations = annotationsGroups[id];
            if(groupedAnnotations.length === 1)
            {
                selectedAnnotations.push(groupedAnnotations[0]); // add single - this goes through
            }
            else {
                // consider the same annotations (without shape) and check distance
                const fa = groupedAnnotations[0];
                selectedAnnotations.push(fa); // first goes through
                groupedAnnotations.forEach((a,i) => {
                    if(i > 0)
                    {
                        if(fa.toShape().distance(a.toShape()) > d )
                        {
                            selectedAnnotations.push(a);
                        }
                    }
                })
            }
        })

        this.setAnnotations(selectedAnnotations);
        return this;
    }
}
