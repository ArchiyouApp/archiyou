import { Container } from './Container'
import type { ContainerData, ContainerContent, PageSVGContext } from './types'
import { ShapeCollection } from '@archiyou/meshup'
import { isKernelShapeOrCollection, kernelShapeToSVG } from '../modeler/typeguards'
import type { AnyShapeOrCollection } from '../modeler/types'
import { stripOuterSVGTags, getPreserveAspectRatio, convertValueFromToUnit } from './utils'
import { collectAnnotations, DIMENSION_ROW_SPACING_MM } from '../annotator/annotationLayer'
import { describeConflict, type Conflict } from '../annotator/layout'
import { drawableLayer, renderDrawingFromLayer, drawingAnnotations, type SVGLayer } from '../exporters/SVGExporter'
import { STYLER_DEFAULT_RULES, toStylerRuleEntries, drawnClassLists, unmatchedSelectors, unmatchedMessage, type Styler, type StylerRule, type StylerRuleEntry } from './styler/Styler'
import { withContentNeeds } from '../modules/sdkTypes'
import { resolveScale, scaleLabel, scaleLadder, parseScaleRatio, AUTO_SCALES, type ResolvedScale, type RoomMm } from './scale'
import type { ViewOptions, CaptionOptions, BarOptions, ScaleInput, WidthHeightInput, ContainerHAlignment } from './types'
import type { ModelUnits } from '../modeler/types'
import type { OutputTranslator } from '../i18n/output'
import { escapeXml, SVG_TEXT_FONT_FAMILY } from './utils'
import { MM_PER_UNIT, formatLength } from '../units/UnitConverter'
import type { ImperialNotation } from '../units/UnitConverter'

/** The least share of a view's width, and of its height, the drawing keeps for itself when its
 *  annotations want more room beside it than the view has. Their room is squeezed into the
 *  rest, and they reach past the view's edges: better than a drawing shrunk to nothing. */
const MIN_DRAWING_SHARE = 0.25;

export class View extends Container
{
    _shapes:ShapeCollection|string; // either a real reference to a ShapeCollection or the name of it that is suppose to be available after running the Doc pipeline
    _resolvedShapesSVG:string; // cached resolved SVG string
    /** The Shapes the SVG above was drawn from, once resolved. A name is looked up in the
     *  pipeline scope, which is gone by the time a component's doc is rendered — so a
     *  re-render (see _resolveShapesToSVGForPage) works from this reference, not the name. */
    _resolvedShapes:ShapeCollection|null = null;
    /** The line-work of this view, drawn once. Re-framing for a page (a different size, a
     *  different scale) re-uses it rather than serializing the drawing again. */
    _resolvedLayer:SVGLayer|null = null;
    /** The scale this view was last drawn at — see _resolveScale(). */
    _resolvedScale:ResolvedScale|null = null;
    /** The room the annotations take beside the drawing, per scale they were measured at */
    _rooms:Map<number, RoomMm> = new Map();
    /** Warned once already that the annotations want more room than the view has */
    _warnedRoom = false;
    /** The warnings given about annotations on each other (see _warnConflicts) */
    _warnedConflicts:Set<string> = new Set();
    /** In-band caption and scale bar — see setOptions(). Both opt-in: a scale on its own
     *  draws nothing, so setting one never changes what an existing drawing looks like.
     *  NOTE: distinct from Container._caption, which is drawn BELOW the container's frame. */
    _viewCaption:boolean|string|CaptionOptions|null = null;
    _viewBar:boolean|BarOptions|null = null;
    /** The run's translator, set by Document._localize(): the caption is translated by what it says */
    _translator:OutputTranslator|undefined;
    /** What to do when a requested scale does not fit — see ViewOptions.overflow. */
    _overflow:'clip'|'fit' = 'clip';
    /** The sides the script gave (width(), height()): a side left open follows the drawing,
     *  like one set to 'auto' (see _autoSizeMm) */
    _widthSet:boolean = false;
    _heightSet:boolean = false;
    /** Line weight on the page in mm. Default DRAWING_LINE_WIDTH_MM. */
    _lineWeightMm:number|undefined = undefined;
    /** The dimension rows' spacing on the page (mm): undefined is the Annotator's, 0 none */
    _dimSpacingMm:number|undefined = undefined;
    _calloutLayout:'columns'|'radial'|undefined = undefined;
    /** Extra CSS rules for this view's drawing — see css(). */
    _css:Record<string,string>|null = null;
    /** How classes are drawn in this view, on top of the styler's — see style(). */
    _styleRules:Array<StylerRuleEntry> = [];
    _styleWarned:boolean = false;
    _dimension:any; // TODO
    _forceAll:boolean = false;

    constructor()
    {
        super(); // no name needed?
        this._type = 'view';
    }

    _setDefaults()
    {
        super._setDefaults();
        // the defaults are no statement about size: see _widthSet
        this._widthSet = false;
        this._heightSet = false;
    }

    width(n:WidthHeightInput)
    {
        super.width(n);
        this._widthSet = true;
    }

    height(n:WidthHeightInput)
    {
        super.height(n);
        this._heightSet = true;
    }

    //// OUTPUT ////

    async toData():Promise<ContainerData> // TODO
    {
        return {
            ...this._toContainerData(),
            content: { 
                data: this._resolveShapesToSVGForPage(...this._sizeMm()), 
                settings: {} 
            } as ContainerContent,
            // What the drawing is ACTUALLY at, as opposed to what was asked for (`scale`).
            // Resolved by the render just above, so the two can never disagree.
            resolvedScale: this._resolvedScale
                ? {
                    ratio: this._resolvedScale.ratio,
                    label: this._resolvedScale.label,
                    unitsPerMm: this._resolvedScale.unitsPerMm,
                    fitted: this._resolvedScale.fitted,
                    fits: this._resolvedScale.fits,
                  }
                : null,
            viewCaption: this._captionText(),
        }
    }

    /** This view's size on the page in millimeters ([0,0] when it is not on a page yet). */
    _sizeMm():[number, number]
    {
        if(!this._page){ return [0, 0] }
        const units = this._page._units;
        // through _autoSizeMm, or toData() would report a different size than was drawn
        return this._autoSizeMm(
            convertValueFromToUnit(this._calculateAbsWidth(), units, 'mm'),
            convertValueFromToUnit(this._calculateAbsHeight(), units, 'mm'),
        );
    }

    /** The drawing, as the kernel draws it — no page in particular. Cached: the page-sized
     *  render (see below) re-draws only the annotations on top of this. */
    resolveShapesToSVG():string
    {
        if(this._resolvedShapesSVG)
        {
            return this._resolvedShapesSVG
        }

        const resolved = this._resolvedShapes ?? (isKernelShapeOrCollection(this._shapes) ? this._shapes as ShapeCollection : null);

        // NOTE: remember what we drew. The page-sized re-render reads the annotations off
        // these Shapes — without this a view handed a Shape reference directly (rather than
        // the name of a pipeline variable) re-drew an EMPTY annotation block, and every
        // dimension vanished from the page.
        if(resolved){ this._resolvedShapes = resolved as ShapeCollection; }

        const svg = (resolved)
                        ? kernelShapeToSVG(resolved)
                        :  this.resolveShapeNameToSVG(this._shapes as string)

        this._resolvedShapesSVG = svg; // set to avoid double use

        return this._resolvedShapesSVG;
    }

    /** This view's line-work, drawn once. See renderDrawingFromLayer(). */
    _drawingLayer():SVGLayer|null
    {
        if(this._resolvedLayer){ return this._resolvedLayer }

        this.resolveShapesToSVG(); // resolves a name reference and sets _resolvedShapes
        if(!this._resolvedShapes){ return null }

        this._resolvedLayer = drawableLayer(this._resolvedShapes, { all: this._forceAll });
        return this._resolvedLayer;
    }

    /** What the drawing's line-work spans, in SVG coordinates. Null when there is nothing to
     *  draw. Its annotations take room of their own beside it on the page: _annotationRoomMm(). */
    _drawingBox():{ minX:number, minY:number, maxX:number, maxY:number }|null
    {
        const geometry = this._drawingLayer();
        return geometry?.box ? { ...geometry.box } : null;
    }

    /** The room this drawing's annotations take beside its line-work on each side, in
     *  millimeters on the page, drawn at `unitsPerMm`: measured on what they draw, as they are
     *  placed together, texts and all (SVGExporter.drawingAnnotations). Plus the blank room a
     *  script asks for around them (annotator.DIMENSION_MARGIN_MM). */
    _annotationRoomMm(unitsPerMm:number):RoomMm
    {
        const none = { left: 0, right: 0, top: 0, bottom: 0 };
        const geometry = this._drawingLayer();
        if(!geometry?.box || !(unitsPerMm > 0)){ return none }

        const known = this._rooms.get(unitsPerMm);
        if(known){ return known }

        const drawn = drawingAnnotations(geometry, this._resolvedShapes, {
            unitsPerMm, format: this._drawFormat(), calloutLayout: this._calloutLayout, dimSpacingMm: this._dimSpacing() });
        const box = drawn.elements.length ? drawn.box : null;
        const extra = (this._page?._docs?._archiyou as any)?.annotator?.DIMENSION_MARGIN_MM;
        const blank = (typeof extra === 'number' && extra > 0) ? extra : 0;
        const g = geometry.box;
        const mm = (units:number) => Math.max(0, units) / unitsPerMm + blank;
        const room = box
            ? { left: mm(g.minX - box.minX), right: mm(box.maxX - g.maxX), top: mm(g.minY - box.minY), bottom: mm(box.maxY - g.maxY) }
            : none;
        this._rooms.set(unitsPerMm, room);
        return room;
    }

    /** How this view's annotations write their values: in the document's unit system, which may
     *  differ from the run's; metric documents write their bare numbers in mm, whatever the
     *  model unit */
    _drawFormat()
    {
        return { unitSystem: this._page?._doc?.resolveUnitSystem(), unit: 'mm' as const };
    }

    /** The spacing of the dimension rows on the page (mm); 0 when they stay where they are */
    _dimSpacing():number
    {
        if(this._dimSpacingMm !== undefined){ return this._dimSpacingMm }
        const setting = (this._page?._docs?._archiyou as any)?.annotator?.DIMENSION_ROW_SPACING_MM;
        return (typeof setting === 'number' && setting >= 0) ? setting : DIMENSION_ROW_SPACING_MM;
    }

    /** The scale this view is drawn at, for a `wMm` x `hMm` box on the page.
     *
     *  Also cached on the instance: Container.toSVG() draws the frame and its caption without
     *  a return channel from _toSVGContent(), and toData() has to report the same number the
     *  renderer used. Two derivations of one scale is exactly how they drift apart.
     */
    _resolveScale(wMm:number, hMm:number):ResolvedScale|null
    {
        const box = this._drawingBox();
        if(!box){ return null }

        const extents = { width: box.maxX - box.minX, height: box.maxY - box.minY };
        if(!(extents.width > 0) || !(extents.height > 0)){ return null }

        const resolved = this._scaleFor(extents, wMm, hMm, this._scale);

        /*  A requested scale that does not fit is honoured and clipped by default — the
            script said 1:100 and a drawing set says what it says. `overflow:'fit'` opts out
            for anyone who would rather see the whole drawing than the right scale. */
        if(!resolved.fits && this._overflow === 'fit')
        {
            console.warn(`View::_resolveScale(): view "${this.name}" asked for ${resolved.label}, which does not `
                + `fit — falling back to fitting the drawing (overflow:'fit').`);
            this._resolvedScale = this._scaleFor(extents, wMm, hMm, 'fit');
            return this._resolvedScale;
        }

        // Zoom sits on top of the scale: 2 means twice as big as the scale says.
        const zoom = (typeof this._zoom === 'number' && this._zoom > 0) ? this._zoom : 1;
        this._resolvedScale = (zoom === 1)
            ? resolved
            : { ...resolved, ratio: resolved.ratio * zoom, unitsPerMm: resolved.unitsPerMm / zoom,
                label: scaleLabel(resolved.ratio * zoom, this._page?._doc?.resolveUnitSystem()),
                fitted: false };

        return this._resolvedScale;
    }

    /** The scale the drawing goes at, with room beside it for its annotations.
     *
     *  That room depends on the scale. Part of it is millimeters on the page whatever the
     *  scale (texts, arrowheads, the spacing of rows of dimensions) and part of it is in the
     *  model (a dimension line where the script put it, a text beside a part that sticks out).
     *  Measured at two scales, the two parts come apart: the part in the model is added to what
     *  the drawing spans, and the part on the page is the room the scale is worked out with. */
    _scaleFor(extents:{ width:number, height:number }, wMm:number, hMm:number, input:ScaleInput|undefined):ResolvedScale
    {
        const archiyou = this._page?._docs?._archiyou as any;
        const base = { extents, wMm, hMm, input, name: this.name,
                       modelUnits: archiyou?.modeler?.units?.(),
                       unitSystem: this._page?._doc?.resolveUnitSystem() };
        if(!collectAnnotations(this._resolvedShapes).length){ return resolveScale(base) }

        // A scale picked from a list (autoScale()): the room is measured at each, from the
        // largest down, and the first that fits is taken. Two measurements are not enough to
        // go on there: the values of short dimensions that crowd at a smaller scale are spread
        // out along their row, so the room jumps, and drawn through two scales it came out
        // absurd (a 6 m roof at 1:200, its values on leaders 17 m out)
        const listed = this._scaleFromList(base, extents, wMm, hMm, input);
        if(listed){ return listed }

        const u1 = resolveScale({ ...base, quiet: true }).unitsPerMm;
        const u2 = u1 * 2;
        const [r1, r2] = [this._annotationRoomMm(u1), this._annotationRoomMm(u2)];

        // the room on a side in model units at a scale `u` is `units + mm * u`
        const split = (side:keyof RoomMm) =>
        {
            const mm = (r2[side] * u2 - r1[side] * u1) / (u2 - u1);
            return { mm: Math.max(0, mm), units: Math.max(0, r1[side] * u1 - mm * u1) };
        };
        const [left, right, top, bottom] = (['left', 'right', 'top', 'bottom'] as const).map(split);
        const room = this._roomThatFits({ left: left!.mm, right: right!.mm, top: top!.mm, bottom: bottom!.mm }, wMm, hMm);

        return resolveScale({ ...base,
            extents: { width: extents.width + left!.units + right!.units, height: extents.height + top!.units + bottom!.units },
            roomMm: room });
    }

    /** From the scales asked for (a list, or 'auto' for the ladder), the largest at which the
     *  drawing and the room its annotations take there fit the view; null when none does (or
     *  no scale was asked from a list), for _scaleFor() to work it out as before */
    _scaleFromList(base:any, extents:{ width:number, height:number }, wMm:number, hMm:number, input:ScaleInput|undefined):ResolvedScale|null
    {
        if(!(input === 'auto' || Array.isArray(input))){ return null }
        const ratios = (Array.isArray(input) ? input.map(c => parseScaleRatio(c as any)) : scaleLadder(base.unitSystem))
            .filter((r):r is number => r !== null && r > 0)
            .sort((a, b) => b - a);
        // measured in order, and no further once one fits: each measurement lays the annotations out
        const fitting = ratios.reduce((found:{ ratio:number, room:RoomMm }|null, ratio) =>
        {
            if(found){ return found }
            const scale = resolveScale({ ...base, input: [ratio], quiet: true });
            const room = this._annotationRoomMm(scale.unitsPerMm);
            const fits = extents.width / scale.unitsPerMm + room.left + room.right <= wMm + 1e-6
                      && extents.height / scale.unitsPerMm + room.top + room.bottom <= hMm + 1e-6;
            return fits ? { ratio, room } : null;
        }, null);
        return fitting ? resolveScale({ ...base, input: [fitting.ratio], roomMm: fitting.room }) : null;
    }

    /** The annotations' room beside the drawing, squeezed where it would leave the drawing less
     *  than MIN_DRAWING_SHARE of the view across or down (warned once) */
    _roomThatFits(room:RoomMm, wMm:number, hMm:number):RoomMm
    {
        const squeeze = (a:number, b:number, size:number) =>
        {
            const most = size * (1 - MIN_DRAWING_SHARE);
            return (a + b > most) ? most / (a + b) : 1;
        };
        const across = squeeze(room.left, room.right, wMm);
        const down = squeeze(room.top, room.bottom, hMm);
        if((across < 1 || down < 1) && !this._warnedRoom)
        {
            this._warnedRoom = true;
            console.warn(`View: the annotations of view "${this.name}" want `
                + `${Math.round(room.left + room.right)}x${Math.round(room.top + room.bottom)}mm beside the drawing, `
                + `more than its ${Math.round(wMm)}x${Math.round(hMm)}mm leave. They will reach past its edges: `
                + `make the view bigger, or the annotations fewer or shorter.`);
        }
        return { left: room.left * across, right: room.right * across, top: room.top * down, bottom: room.bottom * down };
    }

    /** The drawing, drawn for a view of `wMm` x `hMm` on the page.
     *
     *  The line-work is drawn once and re-used; only the annotations are drawn again, because
     *  they are sized in page millimeters and so depend on the scale. Re-assembling is a
     *  string join and a new header, which is what keeps a page of views at page speed.
     */
    _resolveShapesToSVGForPage(wMm:number, hMm:number):string
    {
        const geometry = this._drawingLayer();
        if(!geometry?.box || !(wMm > 0) || !(hMm > 0)){ return this.resolveShapesToSVG() }

        const scale = this._resolveScale(wMm, hMm);
        if(!scale){ return this.resolveShapesToSVG() }

        /*  A fitted drawing is framed by its own extents and shown with preserveAspectRatio,
            exactly as before. A drawing at a REQUESTED scale is framed by the view instead:
            the viewBox spans the page area it was given, in model units, so the drawing comes
            out at that scale and whatever falls outside the frame is simply outside it. */
        const svg = renderDrawingFromLayer(geometry, this._resolvedShapes, {
                        unitsPerMm: scale.unitsPerMm,
                        lineWidthMm: this._lineWeightMm,
                        dimSpacingMm: this._dimSpacing(),
                        calloutLayout: this._calloutLayout,
                        all: this._forceAll,
                        scoped: this._svgScope(),
                        css: this._scopedCss(),
                        rules: this._rules(),
                        format: this._drawFormat(),
                        onConflicts: (conflicts) => this._warnConflicts(conflicts),
                        // a fitted drawing is framed by everything it draws, its annotations
                        // too, which is what its scale was worked out with
                        frame: scale.fitted
                                ? undefined
                                : { mode: 'scale', unitsPerMm: scale.unitsPerMm, wMm, hMm,
                                    align: this._contentAlign ?? this.CONTENT_ALIGN_DEFAULT },
                    });

        if(svg){ this._noteStyled(svg) }
        return svg ?? this.resolveShapesToSVG();
    }

    /** Say what the annotations of this view still draw on each other once they are placed: a
     *  text on a text, a line through a text (annotator/layout/check). Once: a view is drawn
     *  for every output. */
    _warnConflicts(conflicts:Array<Conflict>):void
    {
        if(!conflicts.length){ return }
        const MOST = 8;
        const said = conflicts.slice(0, MOST).map(describeConflict);
        const more = conflicts.length > MOST ? `, and ${conflicts.length - MOST} more` : '';
        const message = `View "${this.name}": ${conflicts.length} annotation${conflicts.length === 1 ? '' : 's'} `
            + `still lie on each other after the layout: ${said.join('; ')}${more}. Make the view bigger, `
            + `or the annotations fewer`;
        if(this._warnedConflicts.has(message)){ return }
        this._warnedConflicts.add(message);
        console.warn(message);
    }

    /** Tell the styler what this drawing has, and say which rules of this view match nothing in it */
    _noteStyled(svg:string):void
    {
        const styler = (this._page?._docs?._archiyou as any)?.styler as Styler|undefined;
        styler?._noteDrawing(svg);

        if(this._styleWarned || this._styleRules.length === 0){ return }
        this._styleWarned = true;
        const drawn = drawnClassLists(svg);
        unmatchedSelectors(this._styleRules.map(r => r.selector), drawn)
            .forEach(selector => console.warn(unmatchedMessage(`View '${this.name}' style`, selector, drawn)));
    }

    /** What this view needs on the page, where it was told to size itself to its content.
     *
     *  At a REQUESTED scale this is exact arithmetic: the drawing spans so many model units,
     *  the scale says how many of those go in a millimeter, and the annotations and any
     *  caption band add their room on top. At 'fit' there is no such size — a fitted drawing
     *  takes whatever it is given — so an auto side is derived from the other one through the
     *  drawing's aspect ratio, which makes the drawing fill the view exactly. With BOTH sides
     *  auto and no scale to go on there is nothing to compute, and the view keeps its size.
     */
    _autoSizeMm(wMm:number, hMm:number):[number, number]
    {
        // A side the script left open, with the other one given, follows the drawing too: a view
        // of width(0.5) is as high as its drawing, its caption right under it. Unlike 'auto' it
        // never takes more than the room it had by default (a fitted drawing taller than that).
        const openW = this._heightSet && !this._widthSet && !this._widthAuto && !this._heightAuto;
        const openH = this._widthSet && !this._heightSet && !this._heightAuto && !this._widthAuto;
        if(openW || openH)
        {
            this._widthAuto = openW;
            this._heightAuto = openH;
            try
            {
                const [w, h] = this._autoSizeMm(wMm, hMm);
                return [Math.min(w, wMm), Math.min(h, hMm)];
            }
            finally
            {
                this._widthAuto = false;
                this._heightAuto = false;
            }
        }
        if(!this._widthAuto && !this._heightAuto){ return [wMm, hMm] }

        const box = this._drawingBox();
        if(!box){ return [wMm, hMm] }

        const extentW = box.maxX - box.minX;
        const extentH = box.maxY - box.minY;
        if(!(extentW > 0) || !(extentH > 0)){ return [wMm, hMm] }

        const bandMm = this._buildFooter(wMm, hMm).bandMm;

        // A fixed ratio is a statement about real size, so the millimeters follow from it
        // whatever room the page offered.
        const scale = this._resolveScale(wMm, hMm);
        const room = scale ? this._annotationRoomMm(scale.unitsPerMm) : { left: 0, right: 0, top: 0, bottom: 0 };
        const acrossMm = room.left + room.right;
        const downMm = room.top + room.bottom;
        if(scale && !scale.fitted && scale.unitsPerMm > 0)
        {
            return [
                this._widthAuto  ? extentW / scale.unitsPerMm + acrossMm : wMm,
                this._heightAuto ? extentH / scale.unitsPerMm + downMm + bandMm : hMm,
            ];
        }

        // Fitted: no size of its own, but one side plus the drawing's shape gives the other.
        if(this._widthAuto && this._heightAuto)
        {
            console.warn(`View::width|height('auto'): view "${this.name}" has no scale to size itself by, `
                + `and both sides are 'auto'. Give it a scale, or a width or height to fit into. `
                + `Kept ${+wMm.toFixed(1)}x${+hMm.toFixed(1)}mm.`);
            return [wMm, hMm];
        }

        // the drawing keeps its share of the side that was given, however much room it wants
        const aspect = extentW / extentH;
        return this._widthAuto
                ? [Math.max(hMm - bandMm - downMm, (hMm - bandMm) * MIN_DRAWING_SHARE) * aspect + acrossMm, hMm]
                : [wMm, Math.max(wMm - acrossMm, wMm * MIN_DRAWING_SHARE) / aspect + downMm + bandMm];
    }

    /** Where the drawing's geometry lands across the view, in page millimeters.
     *
     *  The drawing is a nested <svg> with a model-space viewBox, fitted by
     *  preserveAspectRatio — so the shapes fill neither the viewBox (a scaled view frames the
     *  whole container) nor the container (a fitted view letterboxes on one axis). Both steps
     *  are undone here, from the viewBox the renderer actually emitted rather than by
     *  re-deriving the framing.
     */
    _drawingExtentMm(drawingSVG:string, wMm:number, hMm:number):{ min:number, max:number }|undefined
    {
        const box = this._drawingBox();
        const vb = drawingSVG.match(/viewBox="([^"]+)"/)?.[1].split(/[\s,]+/).map(Number);
        if(!box || !vb || vb.length < 4 || !(vb[2] > 0) || !(vb[3] > 0)){ return undefined }

        // preserveAspectRatio 'meet': the smaller scale wins, and the slack is distributed
        // by the alignment (xMin / xMid / xMax).
        const scale = Math.min(wMm / vb[2], hMm / vb[3]);
        const drawnWMm = vb[2] * scale;

        /*  Read the slack from the SAME preserveAspectRatio the drawing was emitted with,
            rather than from _contentAlign: with no alignment set those two disagree
            (getPreserveAspectRatio defaults to xMidYMid, the container's own default is
            left/top), and a fitted view — the only kind that letterboxes — would be measured
            against the wrong edge. */
        const par = getPreserveAspectRatio(this._contentAlign);
        const slack = par.startsWith('xMid') ? (wMm - drawnWMm)/2
                    : par.startsWith('xMax') ? (wMm - drawnWMm)
                    : 0;

        return {
            min: slack + (box.minX - vb[0]) * scale,
            max: slack + (box.maxX - vb[0]) * scale,
        };
    }

    /** A CSS class unique to this view on its page.
     *
     *  A page holds several drawings and their stylesheets all end up in ONE document — the
     *  view's outer <svg> is stripped when it is placed (see _toSVGContent). An unscoped
     *  `.line{stroke-width:…}` from one view therefore restyled every other drawing on the
     *  page, last one winning, in the browser and in svg2pdf alike. */
    _svgScope():string
    {
        const slug = (s:string) => (s ?? '').toString().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        return `ay-${slug(this._page?.name) || 'page'}-${slug(this.name) || 'view'}`;
    }

    resolveShapeNameToSVG(shapesRef:string):string
    {
        if(typeof shapesRef !== 'string')
        {
            throw new Error(`View::resolveShapeNameToSVG(): Given shapes reference is not a string (got ${typeof shapesRef}). Pass either a ShapeCollection or the name (string) of a variable returned from the pipeline.`)
        }

        const archiyou = this._page?._docs?._archiyou as any;
        if(!archiyou)
        {
            console.warn(`View::resolveShapeNameToSVG(): No archiyou modules wired into Doc — cannot resolve shapes reference "${shapesRef}". Was the Doc constructed via the Runner?`);
            return null;
        }

        // Primary path: same scope the pipeline writes to (Doc.executePipelines uses
        // runner.getActiveScope()). Fall back to legacy worker locations.
        const workerScope = archiyou?.runner?.getActiveScope?.()
                            ?? archiyou?.scope
                            ?? archiyou?.worker?.self
                            ?? archiyou?.worker;

        if (!workerScope)
        {
            console.warn(`View::resolveShapeNameToSVG(): Could not determine execution scope for view "${this.name}" — looked at archiyou.runner.getActiveScope(), archiyou.scope, archiyou.worker.self, archiyou.worker. Shapes reference "${shapesRef}" cannot be resolved.`);
            return null;
        }

        // What a pipeline of the document made comes first (see Pipeline.ts: a pipeline keeps
        // its variables to itself); then the scope, for shapes of the model
        const fromPipeline = this._page?._doc?._pipelineVar?.(shapesRef) ?? { found: false };

        if(!fromPipeline.found && !(shapesRef in workerScope))
        {
            const scopeKeys = Object.keys(workerScope).filter(k => !k.startsWith('_')).slice(0, 40);
            throw new Error(`View::resolveShapeNameToSVG(): Variable "${shapesRef}" was not found in the execution scope for view "${this.name}". Make sure your pipeline function returns it, e.g. \`pipeline(() => { ${shapesRef} = ...; return { ${shapesRef} } })\`. Available top-level scope keys: ${scopeKeys.join(', ') || '(none)'}.`);
        }

        const realShapes = fromPipeline.found ? fromPipeline.value : workerScope[shapesRef];

        if(realShapes === undefined || realShapes === null)
        {
            // Most often because the document's pipeline threw before it got to set the variable
            const pipelineError = this._page?._doc?._pipelineError;
            // a pipeline that failed for content the run was not given (the make database) asks for
            // it: without that, a component's document stopped its parent's run
            throw withContentNeeds(new Error(pipelineError
                ? `View::resolveShapeNameToSVG(): Variable "${shapesRef}" for view "${this.name}" is empty because the pipeline of document "${this._page?._doc?._name}" failed: ${pipelineError.name}: ${pipelineError.message}`
                : `View::resolveShapeNameToSVG(): Variable "${shapesRef}" resolved to ${realShapes} for view "${this.name}". The pipeline function returned it but the value is empty.`), pipelineError);
        }

        if(!isKernelShapeOrCollection(realShapes))
        {
            const got = (realShapes as any)?.constructor?.name || typeof realShapes;
            throw new Error(`View::resolveShapeNameToSVG(): Variable "${shapesRef}" for view "${this.name}" is not a Shape or ShapeCollection (got ${got}). Return a Shape/ShapeCollection from your pipeline, e.g. \`${shapesRef} = myMainBox.iso()\`.`);
        }

        this._resolvedShapes = realShapes as ShapeCollection; // so a re-render needs no scope
        return kernelShapeToSVG(realShapes);
    }

    /** Caption this view — inside its frame, in the band at the bottom.
     *
     *  With no argument the view says what it is: its name, and the scale it came out at
     *  ("elevation — 1:20"). A fitted view leaves the scale off, having none worth printing.
     *  Pass a string for the text, or the options object for the rest (format, alignment,
     *  size, colour, whether to append the scale).
     *
     *  This is NOT Container.caption(), which writes below the frame and claims no room. A
     *  drawing's caption belongs to the drawing: it sits inside the view's own box, in space
     *  reserved for it, so it can neither collide with a neighbour nor overlap the geometry.
     *  `caption(false)` removes it.
     */
    caption(value?:string|boolean|CaptionOptions):this
    {
        this._viewCaption = (value === undefined) ? true : (value as any);
        return this;
    }

    /** Draw at the largest of the usual construction scales that fits the view: 1:5, 1:10,
     *  1:20, 1:25, 1:30, 1:40, 1:50, 1:60, 1:75, 1:100, 1:150, 1:200 or 1:500 (see AUTO_SCALES). Short for
     *  scale() with that list. */
    autoScale():this
    {
        return this.scale(AUTO_SCALES);
    }

    /** Style parts of this view's drawing beyond the default line-work.
     *
     *  Takes selector → declarations, and prefixes each selector with this view's own scope
     *  (see _svgScope) so the rules cannot leak into the other drawings on the page — a page
     *  holds several drawings and they all end up in ONE document, which is the bug that
     *  scoping exists to prevent.
     *
     *  The classes to aim at are the group names the drawing carries: a projection tags its
     *  output per source shape and per visibility, and `meshGroupClasses()` writes those
     *  group names out as CSS classes. So an instructable draws its context parts back like
     *  this:
     *
     *      view.css({ '.instruct-context': 'stroke:#aaa' })
     *
     *  It has to be CSS rather than colouring the shapes: meshup writes a shape's own style
     *  as presentation ATTRIBUTES, and in SVG a stylesheet rule beats an attribute, so the
     *  drawing's own `.line{stroke:black}` would win.
     */
    css(rules:Record<string,string>):this
    {
        this._css = { ...(this._css ?? {}), ...rules };
        return this;
    }

    /** How classes are drawn in this view only, on top of the styler's rules (see Styler):
     *  `view.style({ cut: { weight: 0.7 }, hidden: { visible: false } })`. Weights and
     *  dashes in millimeters on paper. */
    style(rules:Record<string,StylerRule>):this
    {
        toStylerRuleEntries(rules, 'View.style()').forEach(entry =>
        {
            const at = this._styleRules.findIndex(r => r.selector === entry.selector);
            if(at >= 0){ this._styleRules[at] = { ...this._styleRules[at], ...entry } }
            else { this._styleRules.push(entry) }
        });
        return this;
    }

    /** The rules this view is drawn by: the run's styler (or the defaults), then this view's own */
    _rules():Array<StylerRuleEntry>
    {
        const styler = (this._page?._docs?._archiyou as any)?.styler as Styler|undefined;
        const rules = (styler?.rules() ?? STYLER_DEFAULT_RULES).map(r => ({ ...r }));
        // in place, as Styler.set(): a view's `.line` must not jump ahead of `.cut`
        this._styleRules.forEach(entry =>
        {
            const at = rules.findIndex(r => r.selector === entry.selector);
            if(at >= 0){ rules[at] = { ...rules[at], ...entry } }
            else { rules.push({ ...entry }) }
        });
        return rules;
    }

    /** This view's extra rules, scoped, as a stylesheet body. */
    _scopedCss():string|undefined
    {
        if(!this._css || Object.keys(this._css).length === 0){ return undefined }

        const scope = this._svgScope();
        return Object.entries(this._css)
                .map(([selector, declarations]) => `.${scope} ${selector}{${declarations}}`)
                .join('');
    }

    /** Apply the options object of `view('elevation', { scale: 1/100, caption: true })`. */
    setOptions(options?:ViewOptions):this
    {
        if(!options || typeof options !== 'object'){ return this }

        if(options.scale !== undefined){ this.scale(options.scale) }
        if(options.zoom !== undefined){ this.zoom(options.zoom) }
        if(options.caption !== undefined){ this._viewCaption = options.caption }
        if(options.bar !== undefined){ this._viewBar = options.bar }
        if(options.lineWeight !== undefined){ this._lineWeightMm = options.lineWeight }
        if(options.dimSpacing !== undefined)
        {
            this._dimSpacingMm = options.dimSpacing === false ? 0 : (parseFloat(String(options.dimSpacing)) || 0);
        }
        if(options.callouts === 'columns' || options.callouts === 'radial'){ this._calloutLayout = options.callouts }
        if(options.overflow !== undefined){ this._overflow = options.overflow }
        if(options.css !== undefined){ this.css(options.css) }
        if(options.style !== undefined){ this.style(options.style) }

        return this;
    }

    /** Bind ShapeCollection to View */
    shapes(shapes:AnyShapeOrCollection|string, all:boolean=false)
    {
        this._forceAll = all;
        // a reference to a ShapeCollection from main script
        if (isKernelShapeOrCollection(shapes))
        {
            // Keep the shape/collection as the kernel made it — only that kernel can draw it.
            this._shapes = shapes as ShapeCollection;
        }
        else if(typeof shapes === 'string')
        {
            this._shapes = shapes as string;
        }
        else {
            throw new Error('DocPageContainer:shapes(): Please supply either a reference to ShapeCollection or the name of one that will be available after running the pipeline!');
        }
    }

    //// OUTPUT: SVG ////

    async _toSVGContent(_ctx: PageSVGContext, wMm: number, hMm: number): Promise<string>
    {
        const fmt = (n: number) => +n.toFixed(4);

        /*  The footer (a caption, a scale bar) is drawn in a band at the BOTTOM of the view,
            and the drawing gets what is left. Reserving the room before the drawing is scaled
            is the whole point: shrinking the drawing afterwards would leave it running under
            its own caption, since preserveAspectRatio still fits into the full height.

            Two passes, because the two depend on each other in one direction only: the band's
            height needs the scale (a bar is a round MODEL length, drawn at the view's scale),
            and the scale needs the height. So: resolve against the full view to size the band,
            then resolve for real against what is left. */
        const footer = this._buildFooter(wMm, hMm);
        const drawingHMm = hMm - footer.bandMm;

        if(!(drawingHMm > 0))
        {
            console.warn(`View::_toSVGContent(): view "${this.name}" (${fmt(hMm)}mm tall) has no room left `
                + `for the drawing after its caption and scale bar (${fmt(footer.bandMm)}mm). Drew it without them.`);
            return this._drawingSVG(wMm, hMm);
        }

        const drawing = this._drawingSVG(wMm, drawingHMm);
        if(!drawing){ return '' }

        // No footer: emit exactly what a view has always emitted, a single <svg>.
        if(!footer.svg){ return drawing }

        /*  Re-lay the footer now that the drawing has been framed, so it can align to
            where the geometry ACTUALLY sits rather than to the container. Only the x
            positions change — the band's height does not depend on them — so the box
            measured above still holds. */
        const placed = this._buildFooter(wMm, hMm, this._drawingExtentMm(drawing, wMm, drawingHMm));

        /*  Nested: the outer <svg> is the view's own box in page millimeters — the space the
            footer is laid out in — and the inner one is the drawing. A nested <svg> clips
            to its own bounds in browsers and in svg2pdf alike, which is also what keeps a
            drawing at a scale too large for its view inside the frame. */
        return `<svg x="0" y="0" width="${fmt(wMm)}" height="${fmt(hMm)}" viewBox="0 0 ${fmt(wMm)} ${fmt(hMm)}">`
            + drawing
            + (placed.svg || footer.svg)
            + `</svg>`;
    }

    /** The drawing itself, framed for a `wMm` x `hMm` box (no footer). */
    _drawingSVG(wMm:number, hMm:number):string
    {
        const svgData = this._resolveShapesToSVGForPage(wMm, hMm);
        if (!svgData || typeof svgData !== 'string')
        {
            console.warn(`View::_toSVGContent(): No SVG data in view "${this.name}". Skipped.`);
            return '';
        }

        const fmt = (n: number) => +n.toFixed(4);
        const viewBoxMatch = svgData.match(/viewBox\s*=\s*["']([^"']+)["']/);
        const viewBox      = viewBoxMatch ? viewBoxMatch[1] : '';
        const innerContent = stripOuterSVGTags(svgData);
        const par          = getPreserveAspectRatio(this._contentAlign);
        const vbAttr       = viewBox ? ` viewBox="${viewBox}"` : '';

        return `<svg x="0" y="0" width="${fmt(wMm)}" height="${fmt(hMm)}"${vbAttr} preserveAspectRatio="${par}">${innerContent}</svg>`;
    }

    /** This view's caption and scale bar, and the room they need. */
    _buildFooter(wMm:number, hMm:number, drawingXMm?:{ min:number, max:number }):ViewFooter
    {
        if(!this._viewCaption && !this._viewBar){ return { bandMm: 0, svg: '' } }

        const archiyou = this._page?._docs?._archiyou as any;

        return buildViewFooter({
            wMm, hMm,
            drawingXMm,
            // Sized against the full view for now; _toSVGContent resolves the real scale
            // against what is left once this band is taken off.
            scale: this._resolveScale(wMm, hMm),
            name: this.name,
            caption: this._translatedCaption(),
            bar: this._viewBar ?? undefined,
            modelUnits: archiyou?.modeler?.units?.(),
            unitSystem: this._page?._doc?.resolveUnitSystem(),
            hasRequestedScale: this._scale !== undefined && this._scale !== 'fit',
        });
    }

    /** The caption as written, without its scale ('Top view'); null when there is none. caption()
     *  without a text says the view's name */
    _captionText():string|null
    {
        const c = this._viewCaption;
        if(!c){ return null; }
        const text = (c === true) ? this.name : (typeof c === 'string') ? c : (c.text ?? this.name);
        return (typeof text === 'string' && text.trim()) ? text : null;
    }

    /** The caption in the user's language: its text by what it says (OutputTranslator.text()),
     *  before the scale is added, so 'Top view' is one text at every scale */
    _translatedCaption():boolean|string|CaptionOptions|undefined
    {
        const c = this._viewCaption ?? undefined;
        const text = this._captionText();
        if(!c || !text || !this._translator){ return c; }
        const translated = this._translator.text(text);
        if(translated === text){ return c; }
        return (typeof c === 'object') ? { ...c, text: translated } : translated;
    }

    //// UTIL ////

    /** Used to remove DocDocument instances from execution scope
     *  Used in components
     */
    resolveScopeReferences():this
    {
        this.resolveShapesToSVG(); // also sets _resolvedShapes, which the page render needs

        /*  Drop the reference into the execution scope — a component's doc travels without
            it. NOTE: `_shapes`, not `shapes`: assigning `this.shapes` shadowed the METHOD of
            that name on the instance, so the scope reference stayed alive in `_shapes` and a
            later `view.shapes(...)` threw "not a function". */
        this._shapes = null;
        return this;
    }


}

//// VIEW FOOTER ////

/*  What a drawing carries besides its geometry, in a footer under it: a caption saying what it
    is and at what scale, and a graduated bar saying the same thing in geometry rather than in
    words (which is the half that survives being photocopied or rescaled).

    It is drawn in PAGE MILLIMETERS — the page SVG's user unit is 1mm throughout — in a band
    reserved at the bottom of the view. The drawing above it is given the rest, so nothing
    ever overlaps and the view's footprint on the page is exactly what the script asked for.

    Reaching the PDF costs nothing: the exporter paints the page SVG through svg2pdf, so
    whatever is written here is drawn there too — provided every `<text>` carries BOTH
    `dominant-baseline` (browsers) and `alignment-baseline` (svg2pdf), which is the same pair
    Container.toSVG() uses for its own captions. */

// Sizes, in millimeters on the page

const CAPTION_SIZE_MM = 3
const CAPTION_GAP_MM  = 4 // between the drawing (or the scale bar) and the caption: clearly its own line under it
const BAR_HEIGHT_MM   = 1.5
const BAR_LABEL_SIZE_MM = 2.5
const BAR_GAP_MM      = 1.5
const BAR_LINE_MM     = 0.25
/** How much of the view's width an 'auto' bar aims to take. */
const BAR_TARGET_FRACTION = 1/3

export interface ViewFooterInput
{
    /** The view's box on the page. */
    wMm:number
    hMm:number
    /*  Where the DRAWING actually sits across that box, in page millimeters.
        A caption belongs under the drawing, not under the container: a view at a fixed scale
        frames the whole box and anchors the geometry in a corner of it, so the two are only
        the same thing when the drawing happens to fill its view. Left/center/right are read
        against this span; without one they fall back to the box. */
    drawingXMm?:{ min:number, max:number }
    /** Resolved by the view — the bar's length and the caption's label both come from it. */
    scale:ResolvedScale|null
    /** Default caption text. */
    name?:string
    caption?:boolean|string|CaptionOptions
    bar?:boolean|BarOptions
    modelUnits?:ModelUnits
    unitSystem?:'metric'|'imperial'
    notation?:ImperialNotation
    /** True when the script asked for a scale, rather than the view fitting the drawing.
     *  A fitted drawing has no scale worth printing. */
    hasRequestedScale?:boolean
}

export interface ViewFooter
{
    /** Height reserved at the bottom of the view. 0 when there is nothing to draw. */
    bandMm:number
    /** SVG elements, in page millimeters, positioned within the view's own box. */
    svg:string
}

/** Lay out and draw a view's caption and scale bar. */
export function buildViewFooter(input:ViewFooterInput):ViewFooter
{
    const caption = normalizeCaption(input);
    const bar = normalizeBar(input);

    if(!caption && !bar){ return { bandMm: 0, svg: '' } }

    const barBlockMm = bar ? bar.heightMm + (bar.labels ? BAR_GAP_MM + BAR_LABEL_SIZE_MM : 0) : 0;
    const captionBlockMm = caption ? caption.sizeMm : 0;

    const bandMm = (bar ? BAR_GAP_MM + barBlockMm : 0)
                 + (caption ? CAPTION_GAP_MM + captionBlockMm : 0);

    // The band hangs off the bottom of the view box.
    let y = input.hMm - bandMm;
    const parts:Array<string> = [];

    if(bar)
    {
        y += BAR_GAP_MM;
        parts.push(drawBar(bar, input.wMm, y, input.drawingXMm));
        y += barBlockMm;
    }

    if(caption)
    {
        y += CAPTION_GAP_MM;
        parts.push(drawCaption(caption, input.wMm, y, input.drawingXMm));
    }

    return { bandMm, svg: `<g class="view-footer">${parts.join('')}</g>` };
}

//// CAPTION ////

interface ResolvedCaption { text:string, sizeMm:number, align:ContainerHAlignment, color:string }

function normalizeCaption(input:ViewFooterInput):ResolvedCaption|null
{
    const o = input.caption;
    if(!o){ return null }

    const options:CaptionOptions = (o === true) ? {}
                                 : (typeof o === 'string') ? { text: o }
                                 : o;

    const name = options.text ?? input.name ?? '';
    // A fitted drawing is at no particular scale, so saying one would be noise — unless the
    // script asks for it outright.
    const withScale = options.scale ?? !!input.hasRequestedScale;
    // and not twice: a caption that already says it ('Section 1:50') gets no second one
    const said = !!input.scale?.label && name.includes(input.scale.label) && options.scale === undefined;
    const label = (withScale && !said) ? (input.scale?.label ?? '') : '';

    const format = options.format ?? '{name} — {scale}';
    let text = (name && label) ? format.replace('{name}', name).replace('{scale}', label)
             : (name || label);
    text = text.trim();

    if(!text){ return null }

    return {
        text,
        sizeMm: options.size ?? CAPTION_SIZE_MM,
        align: options.align ?? 'center',
        color: options.color ?? 'black',
    };
}

function drawCaption(c:ResolvedCaption, wMm:number, yMm:number, extent?:{ min:number, max:number }):string
{
    const { x, anchor } = alignX(c.align, wMm, extent);
    return `<text class="view-caption" x="${fmt(x)}" y="${fmt(yMm)}"`
        + ` font-family="${SVG_TEXT_FONT_FAMILY}" font-size="${fmt(c.sizeMm)}" fill="${c.color}"`
        + ` text-anchor="${anchor}" dominant-baseline="text-before-edge" alignment-baseline="text-before-edge"`
        + `>${escapeXml(c.text)}</text>`;
}

//// SCALE BAR ////

interface ResolvedBar
{
    /** Length on the page. */
    lengthMm:number
    /** The same length in model units, for the labels. */
    lengthUnits:number
    divisions:number
    heightMm:number
    align:ContainerHAlignment
    style:'alternating'|'ticks'
    labels:boolean
    unitSystem?:'metric'|'imperial'
    notation?:ImperialNotation
    modelUnits?:ModelUnits
}

function normalizeBar(input:ViewFooterInput):ResolvedBar|null
{
    const o = input.bar;
    if(!o){ return null }
    if(!input.scale || !(input.scale.unitsPerMm > 0)){ return null }

    const options:BarOptions = (o === true) ? {} : o;
    const unitsPerMm = input.scale.unitsPerMm;

    const lengthUnits = (typeof options.length === 'number' && options.length > 0)
                            ? options.length
                            : niceLength(input.wMm * BAR_TARGET_FRACTION * unitsPerMm);

    const lengthMm = lengthUnits / unitsPerMm;
    if(!(lengthMm > 0) || lengthMm > input.wMm){ return null } // no room for a bar

    return {
        lengthMm,
        lengthUnits,
        divisions: Math.max(1, Math.round(options.divisions ?? 4)),
        heightMm: options.height ?? BAR_HEIGHT_MM,
        align: options.align ?? 'left',
        style: options.style ?? 'alternating',
        labels: options.labels !== false,
        unitSystem: input.unitSystem,
        notation: input.notation,
        modelUnits: options.units && options.units !== 'auto' ? options.units : input.modelUnits,
    };
}

/** A round number to put on a scale bar: 1, 2 or 5 times a power of ten, at or below `n`.
 *  A bar reading "1.83m" tells you nothing you can measure with. */
function niceLength(n:number):number
{
    if(!(n > 0)){ return 0 }
    const magnitude = Math.pow(10, Math.floor(Math.log10(n)));
    for(const step of [5, 2, 1])
    {
        if(magnitude * step <= n){ return magnitude * step }
    }
    return magnitude;
}

function drawBar(b:ResolvedBar, wMm:number, yMm:number, extent?:{ min:number, max:number }):string
{
    const { x: originX, anchor } = alignX(b.align, wMm, extent);
    const x0 = (anchor === 'middle') ? originX - b.lengthMm/2
             : (anchor === 'end') ? originX - b.lengthMm
             : originX;

    const segment = b.lengthMm / b.divisions;
    const parts:Array<string> = [];

    if(b.style === 'ticks')
    {
        parts.push(`<line x1="${fmt(x0)}" y1="${fmt(yMm + b.heightMm)}" x2="${fmt(x0 + b.lengthMm)}" y2="${fmt(yMm + b.heightMm)}"`
            + ` stroke="black" stroke-width="${fmt(BAR_LINE_MM)}"/>`);
        for(let i = 0; i <= b.divisions; i++)
        {
            const x = x0 + i*segment;
            parts.push(`<line x1="${fmt(x)}" y1="${fmt(yMm)}" x2="${fmt(x)}" y2="${fmt(yMm + b.heightMm)}"`
                + ` stroke="black" stroke-width="${fmt(BAR_LINE_MM)}"/>`);
        }
    }
    else
    {
        // Alternating filled and open segments — the checkerboard on every map legend.
        for(let i = 0; i < b.divisions; i++)
        {
            parts.push(`<rect x="${fmt(x0 + i*segment)}" y="${fmt(yMm)}" width="${fmt(segment)}" height="${fmt(b.heightMm)}"`
                + ` fill="${(i % 2 === 0) ? 'black' : 'white'}" stroke="black" stroke-width="${fmt(BAR_LINE_MM)}"/>`);
        }
    }

    if(b.labels)
    {
        const labelY = yMm + b.heightMm + BAR_GAP_MM;
        const end = formatBarLength(b.lengthUnits, b);
        parts.push(barLabel('0', x0, labelY, 'middle'));
        parts.push(barLabel(end, x0 + b.lengthMm, labelY, 'middle'));
    }

    return parts.join('');
}

function barLabel(text:string, xMm:number, yMm:number, anchor:string):string
{
    return `<text class="view-bar-label" x="${fmt(xMm)}" y="${fmt(yMm)}"`
        + ` font-family="${SVG_TEXT_FONT_FAMILY}" font-size="${fmt(BAR_LABEL_SIZE_MM)}" fill="black"`
        + ` text-anchor="${anchor}" dominant-baseline="text-before-edge" alignment-baseline="text-before-edge"`
        + `>${escapeXml(text)}</text>`;
}

/** The bar's length written for a reader: "2 m", "500 mm", "6'-0"" — in the unit system the
 *  rest of the drawing's numbers use. */
function formatBarLength(units:number, b:ResolvedBar):string
{
    const mmPerUnit = MM_PER_UNIT[b.modelUnits as ModelUnits];
    if(!(mmPerUnit > 0)){ return `${roundNice(units)}` }

    return formatLength(units * mmPerUnit, b.unitSystem ?? 'metric', { withUnit: true, notation: b.notation });
}

//// SHARED ////

function alignX(align:ContainerHAlignment, wMm:number, extent?:{ min:number, max:number }):{ x:number, anchor:string }
{
    const min = extent?.min ?? 0;
    const max = extent?.max ?? wMm;

    switch(align)
    {
        case 'left':   return { x: min, anchor: 'start' }
        case 'right':  return { x: max, anchor: 'end' }
        default:       return { x: (min + max)/2, anchor: 'middle' }
    }
}

const fmt = (n:number) => +n.toFixed(4)
const roundNice = (n:number) => (Math.abs(n - Math.round(n)) < 0.005) ? Math.round(n) : +n.toFixed(2)
