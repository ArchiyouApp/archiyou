/**
 *  DXFExporter.ts
 *
 *  A small, self-contained ASCII DXF writer for the Modeler pipeline.
 *
 *  Scope:
 *    - Writes the drawing in the plane the 2D geometry actually lies on (XY, XZ, YZ or an
 *      oblique one), so an elevation modelled on XZ exports without the script rotating
 *      anything. The scene is never touched — see ./utils.
 *    - Maps scene layers onto DXF layers and resolves the style cascade, so the colour and
 *      linetype an author set on `layer('rafters')` reach the file — see LAYERS & STYLE.
 *    - Emits DXF R2000 (AC1015) so we can use true-colour (group 420) styling and
 *      real DIMENSION entities (which reference an anonymous *D block).
 *    - Native geometry entities: LINE, LWPOLYLINE (with bulges), CIRCLE, ARC, ELLIPSE,
 *      SPLINE (spans the kernel cannot describe fall back to chords).
 *    - Dimensions are written both as a DIMENSION entity (CAD-editable, a rotated linear
 *      dimension) AND as a baked *D block (lines + arrow SOLIDs + MTEXT) so every viewer
 *      renders them even without regenerating. Text and arrows are sized on paper and
 *      scaled by the drawing scale (DIMSCALE), see DXFDocument.drawingScale().
 *
 *  This file is dependency-free and pure-TS (no WASM, no meshup edits). Geometry comes
 *  from meshup Curve's exportSpans(), which reports what each exact span is along with
 *  the circle or ellipse it lies on. Deliberately not subtype(): that names the whole
 *  curve and has no name for "lines and arcs mixed", so it answers "Spline" for a filleted
 *  rectangle — which is how this exporter used to emit malformed SPLINE entities built
 *  from the arcs' chords.
 *
 *  See buildDXF() for the top-level assembly used by ShapeCollection.toDXF(),
 *  SceneNode.toDXF() and Modeler.toDXF() (all via shapeAnnotations.ts).
 */

import type * as meshup from '@archiyou/meshup'
import type { SpanParams, SpanPoint } from '@archiyou/meshup'
import type { ModelUnits } from '../modeler/types'
import type { AnyShape } from '../modeler/types'
import { MM_PER_UNIT } from '../units/UnitConverter'
import { Color } from '@archiyou/meshup'
import { resolveStylerRule, stylerExportRules, stylerOf, stylerHatch, type StylerRuleEntry } from '../docs/styler/Styler'
import { detectExportFrame, isOnPlane, planeTolerance, projectorFor, shapeBox, IDENTITY_PROJECTOR,
    PLANE_TOLERANCE, type Box, type ExportPlane, type Projector, type Vec3 } from '../modeler/utils'

export type { ExportPlane } from '../modeler/utils'

//// TYPES ////

export interface toDXFOptions
{
    all?: boolean          // also export hidden shapes
    annotations?: boolean  // include dimension lines
    units?: ModelUnits     // model unit (for $INSUNITS)
    plane?: ExportPlane    // drawing plane (default 'auto' — detected from the geometry)
    scale?: number         // drawing scale for dimension text and arrows: 50 for 1:50 (default: from the drawing's size)
    rules?: ReadonlyArray<StylerRuleEntry> // how classes are drawn (default: the run's styler, with model colours)
}

type RGB = [number, number, number]
/** The ellipse a conic span lies on. Read off SpanParams rather than imported: meshup keeps
 *  the interface internal, only the union is on its public surface. */
type SpanEllipse = NonNullable<Extract<SpanParams, { kind: 'conic' }>['ellipse']>

/** DXF $INSUNITS codes. Decimeter has no standard code → unitless (0). */
const UNITS_TO_INSUNITS: Record<ModelUnits, number> = {
    mm: 4, cm: 5, dm: 0, m: 6, km: 7, inch: 1, feet: 2, yd: 10, mi: 3,
}

//// SMALL UTILS ////

const fmt = (n: number): string => (Object.is(n, -0) ? 0 : +n.toFixed(6)).toString()
const degOf = (rad: number): number => (rad * 180) / Math.PI

/** Parse a CSS hex colour ('#rrggbb' / '#rgb') to [r,g,b]. Returns null on miss. */
function hexToRgb(hex: string | undefined | null): RGB | null
{
    if (typeof hex !== 'string') return null
    let h = hex.trim().replace(/^#/, '')
    if (h.length === 3) h = h.split('').map(c => c + c).join('')
    if (h.length !== 6 || /[^0-9a-fA-F]/.test(h)) return null
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
}


/** True colour as DXF group 420 packs it: 0x00RRGGBB. */
const packRGB = (c: RGB): number => (c[0] << 16) | (c[1] << 8) | c[2]

/** Nearest of the standard ACI colours, for group 62.
 *
 *  Group 420 carries the exact colour, but plenty of readers (and every DXF older than
 *  R2000) know only the colour index, and would otherwise draw the whole drawing in one
 *  colour. Only 1-7 plus the two greys are matched: those are what every palette agrees on,
 *  while the rest of the 255 are a table a reader is free to redefine. */
function nearestACI(c: RGB): number
{
    const ACI: Array<[number, RGB]> = [
        [1, [255, 0, 0]], [2, [255, 255, 0]], [3, [0, 255, 0]], [4, [0, 255, 255]],
        [5, [0, 0, 255]], [6, [255, 0, 255]], [7, [255, 255, 255]], [8, [128, 128, 128]],
        [9, [192, 192, 192]],
    ]
    let best = 7
    let bestDist = Infinity
    ACI.forEach(([index, rgb]) =>
    {
        const d = (c[0] - rgb[0]) ** 2 + (c[1] - rgb[1]) ** 2 + (c[2] - rgb[2]) ** 2
        if (d < bestDist) { bestDist = d; best = index }
    })
    return best
}


//// DXF DOCUMENT ////

/** Colour, linetype and lineweight (mm on paper), what DXF lets a LAYER carry and an entity override. */
export interface EntityStyle
{
    colorRgb: RGB | null; dashed: boolean; lineweight?: number | null
    /** Colour and linetype as the layer's: only the lineweight is the entity's own */
    byLayer?: boolean
}

/** The lineweights DXF knows, in hundredths of a millimeter (group 370) */
const DXF_LINEWEIGHTS = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211]

/** The DXF lineweight nearest to a weight in mm */
function dxfLineweight(mm: number): number
{
    const want = mm * 100
    return DXF_LINEWEIGHTS.reduce((best, w) => Math.abs(w - want) < Math.abs(best - want) ? w : best, DXF_LINEWEIGHTS[0])
}

interface LayerDef extends EntityStyle { name: string; handle: string }
interface DimBlock { blockName: string; recordHandle: string; body: string }
interface DimData { defStart: Vec3; defEnd: Vec3; dimStart: Vec3; dimEnd: Vec3; text: string; layer: string }

/** Drawing scales a drawing gets: 1, 2, 2.5 and 5 per decade, so 1:20, 1:25, 1:50, ... and 2:1 */
const SCALE_STEPS = [1, 2, 2.5, 5]

/**
 *  Minimal DXF R2000 (AC1015) document. Handles are allocated monotonically as
 *  hex strings; owner pointers (group 330) are wired so strict readers accept it.
 */
export class DXFDocument
{
    /*  Dimension styling, in millimeters ON PAPER (ISO-25). CAD multiplies these by DIMSCALE,
        which is the drawing scale expressed in model units per paper millimeter, and the baked
        blocks are drawn the same way. They used to be model units, so a 3 m wall in mm got
        2.5 mm text: invisible next to the geometry, and invisible again in CAD on a regen. */
    ARROW_SIZE = 2.5   // DIMASZ
    TEXT_HEIGHT = 2.5  // DIMTXT
    TEXT_GAP = 0.625   // DIMGAP: between the dimension line and its text
    EXT_OFFSET = 0.625 // DIMEXO: gap between the measured shape and the extension line
    EXT_EXTEND = 1.25  // DIMEXE: extension line past the dimension line

    /** Drawing scale (50 for 1:50); null picks one from the drawing's size, see drawingScale() */
    scale: number | null = null

    private _units: ModelUnits = 'mm'
    private _handleSeq = 0x100

    private _layers = new Map<string, LayerDef>()
    private _entityStyle: EntityStyle | null = null   // per-entity override, see withEntityStyle()
    private _entities: string[] = []          // ENTITIES section body (geometry + DIMENSION)
    private _dims: DimData[] = []              // dimensions, written at stringify() once the scale is known
    private _dimBlocks: DimBlock[] = []        // anonymous *D blocks
    private _dimSeq = 0
    private _extent: { min: Vec3; max: Vec3 } | null = null  // of the drawing, in drawing coordinates

    // Forward-referenced handles.
    private _modelSpaceRecord!: string
    private _paperSpaceRecord!: string

    constructor(units: ModelUnits = 'mm')
    {
        this._units = units
        // Pre-allocate block-record handles referenced by ENTITIES owners and BLOCKS.
        this._modelSpaceRecord = this._nextHandle()
        this._paperSpaceRecord = this._nextHandle()
        // Layer '0' always exists.
        this.ensureLayer('0')
    }

    private _nextHandle(): string { return (this._handleSeq++).toString(16).toUpperCase() }

    private _pair(code: number, value: string | number): string { return `${code}\n${value}\n` }

    //// SCALE ////

    /** Grow the drawing's extent by a point in drawing coordinates. The geometry's is given by
     *  buildDXF(); dimensions add their own points. */
    includeExtent(p: Vec3): void
    {
        const e = this._extent
        this._extent = e
            ? { min: { x: Math.min(e.min.x, p.x), y: Math.min(e.min.y, p.y), z: 0 },
                max: { x: Math.max(e.max.x, p.x), y: Math.max(e.max.y, p.y), z: 0 } }
            : { min: { x: p.x, y: p.y, z: 0 }, max: { x: p.x, y: p.y, z: 0 } }
    }

    /** The drawing scale, as its denominator: 50 for 1:50, 0.5 for 2:1.
     *
     *  Without one set it fits the drawing to a ~200 mm wide view, as SVG export does when it
     *  has no page (DimensionLine.toSVG(): text at drawing/80), then snaps to the nearest
     *  usual scale so DIMSCALE reads as one in CAD. */
    drawingScale(): number
    {
        if (this.scale && this.scale > 0) return this.scale
        const e = this._extent
        const size = e ? Math.max(e.max.x - e.min.x, e.max.y - e.min.y) * (MM_PER_UNIT[this._units] ?? 1) : 0
        if (!(size > 0)) return 1
        const wanted = size / 200
        const decade = Math.floor(Math.log10(wanted))
        const candidates = [decade - 1, decade, decade + 1]
            .flatMap(d => SCALE_STEPS.map(m => m * 10 ** d))
        return candidates.reduce((best, c) =>
            Math.abs(Math.log(c / wanted)) < Math.abs(Math.log(best / wanted)) ? c : best)
    }

    /** Model units per millimeter on paper: DIMSCALE */
    unitsPerMm(): number
    {
        return this._unitsPerMm()
    }

    private _unitsPerMm(): number
    {
        return this.drawingScale() / (MM_PER_UNIT[this._units] ?? 1)
    }

    //// LAYERS ////

    /** Declare a layer, or restyle one already declared. Layer '0' exists from the start
     *  with no style of its own, so the shapes that land on it can still give it one. */
    ensureLayer(name: string, opts: Partial<EntityStyle> = {}): string
    {
        const key = name || '0'
        const existing = this._layers.get(key)
        if (existing)
        {
            if (opts.colorRgb !== undefined) existing.colorRgb = opts.colorRgb
            if (opts.dashed !== undefined) existing.dashed = opts.dashed
            return existing.name
        }
        this._layers.set(key, {
            name: key,
            colorRgb: opts.colorRgb ?? null,
            dashed: Boolean(opts.dashed),
            handle: this._nextHandle(),
        })
        return key
    }

    /** Write everything `body()` emits with an explicit colour/linetype instead of the
     *  layer's — DXF's per-entity override (groups 62/420 and 6).
     *
     *  Carried on the document rather than threaded through eleven `addX()` signatures: an
     *  override applies to every entity one shape produces, and a shape is written by exactly
     *  one call. Restored afterwards, so nothing leaks into the next shape. */
    withEntityStyle(style: EntityStyle | null, body: () => void): void
    {
        const previous = this._entityStyle
        this._entityStyle = style
        try { body() }
        finally { this._entityStyle = previous }
    }

    //// GEOMETRY ENTITIES ////

    private _entityHeader(type: string, layer: string, subclass: string): string
    {
        // Group order inside AcDbEntity is fixed: layer (8), then linetype (6), then colour
        // (62 index, 420 true colour). Readers that only understand the 255-colour index
        // still get a recognisable colour from 62; 420 carries what the author actually set.
        const style = this._entityStyle
        return this._pair(0, type)
            + this._pair(5, this._nextHandle())
            + this._pair(330, this._modelSpaceRecord)
            + this._pair(100, 'AcDbEntity')
            + this._pair(8, layer)
            + (style && !style.byLayer ? this._pair(6, style.dashed ? 'DASHED' : 'CONTINUOUS') : '')
            + (style?.colorRgb && !style.byLayer
                ? this._pair(62, nearestACI(style.colorRgb)) + this._pair(420, packRGB(style.colorRgb))
                : '')
            + (typeof style?.lineweight === 'number' ? this._pair(370, dxfLineweight(style.lineweight)) : '')
            + this._pair(100, subclass)
    }

    addLine(a: Vec3, b: Vec3, layer = '0'): void
    {
        this._entities.push(
            this._entityHeader('LINE', layer, 'AcDbLine')
            + this._pair(10, fmt(a.x)) + this._pair(20, fmt(a.y)) + this._pair(30, fmt(a.z ?? 0))
            + this._pair(11, fmt(b.x)) + this._pair(21, fmt(b.y)) + this._pair(31, fmt(b.z ?? 0)),
        )
    }

    /** A lightweight polyline, optionally with per-vertex bulges.
     *
     *  `bulges[i]` is `tan(theta / 4)` for the arc leaving vertex `i` — the DXF way of
     *  storing line and arc runs in one entity, and what a filleted outline should be
     *  written as. Group 42 is emitted only where a bulge is non-zero, and the spec's
     *  order within a vertex (10, 20, [40], [41], [42]) is what readers expect. */
    /** A HATCH over closed loops (outer edges and holes alike: CAD fills by odd parity, so a loop
     *  inside another is a hole). Solid, or with pattern lines in drawing coordinates. `name` is a
     *  standard pattern name for readers that draw by name and not by the lines given (LibreCAD);
     *  `angle` and `scale` say how that standard pattern is turned and scaled. */
    addHatch(loops: Vec3[][], layer: string,
        pattern: { solid: true } | { name: string, angle: number, scale: number, lines: DXFHatchLine[] }): void
    {
        const usable = loops.filter(l => l.length >= 3)
        if (usable.length === 0) return
        const solid = 'solid' in pattern
        let s = this._entityHeader('HATCH', layer, 'AcDbHatch')
            + this._pair(10, 0) + this._pair(20, 0) + this._pair(30, 0)
            + this._pair(210, 0) + this._pair(220, 0) + this._pair(230, 1)
            + this._pair(2, solid ? 'SOLID' : pattern.name)
            + this._pair(70, solid ? 1 : 0)
            + this._pair(71, 0)
            + this._pair(91, usable.length)
        usable.forEach((loop, i) =>
        {
            s += this._pair(92, i === 0 ? 3 : 2) // a polyline loop; the first one external
                + this._pair(72, 0) + this._pair(73, 1) + this._pair(93, loop.length)
            loop.forEach(p => { s += this._pair(10, fmt(p.x)) + this._pair(20, fmt(p.y)) })
            s += this._pair(97, 0)
        })
        s += this._pair(75, 0) // odd parity: a loop inside a loop is a hole
            + this._pair(76, 1)
        if (!solid)
        {
            s += this._pair(52, fmt(pattern.angle)) + this._pair(41, fmt(pattern.scale))
                + this._pair(77, 0) + this._pair(78, pattern.lines.length)
            pattern.lines.forEach(l =>
            {
                s += this._pair(53, fmt(l.angle)) + this._pair(43, fmt(l.base[0])) + this._pair(44, fmt(l.base[1]))
                    + this._pair(45, fmt(l.offset[0])) + this._pair(46, fmt(l.offset[1]))
                    + this._pair(79, l.dashes.length)
                l.dashes.forEach(d => { s += this._pair(49, fmt(d)) })
            })
        }
        s += this._pair(98, 0)
        this._entities.push(s)
    }

    addLWPolyline(pts: Vec3[], closed: boolean, layer = '0', bulges?: number[]): void
    {
        if (pts.length < 2) return
        let s = this._entityHeader('LWPOLYLINE', layer, 'AcDbPolyline')
            + this._pair(90, pts.length)
            + this._pair(70, closed ? 1 : 0)
        pts.forEach((p, i) =>
        {
            s += this._pair(10, fmt(p.x)) + this._pair(20, fmt(p.y))
            const b = bulges?.[i]
            if (b !== undefined && b !== 0 && Number.isFinite(b)) { s += this._pair(42, fmt(b)) }
        })
        this._entities.push(s)
    }

    /** An exact ellipse or elliptical arc.
     *
     *  `majorAxis` is the centre-to-major-axis-endpoint vector (groups 11/21/31) and
     *  `ratio` the minor/major ratio (40); the parameters (41/42) are eccentric anomalies
     *  running counter-clockwise from start to end, with `0 .. 2*PI` meaning a full
     *  ellipse. */
    addEllipse(c: Vec3, majorAxis: Vec3, ratio: number, startParam: number, endParam: number,
        layer = '0'): void
    {
        this._entities.push(
            this._entityHeader('ELLIPSE', layer, 'AcDbEllipse')
            + this._pair(10, fmt(c.x)) + this._pair(20, fmt(c.y)) + this._pair(30, fmt(c.z ?? 0))
            + this._pair(11, fmt(majorAxis.x)) + this._pair(21, fmt(majorAxis.y))
            + this._pair(31, fmt(majorAxis.z ?? 0))
            + this._pair(210, 0) + this._pair(220, 0) + this._pair(230, 1)
            + this._pair(40, fmt(ratio))
            + this._pair(41, fmt(startParam))
            + this._pair(42, fmt(endParam)),
        )
    }

    addCircle(c: Vec3, r: number, layer = '0'): void
    {
        this._entities.push(
            this._entityHeader('CIRCLE', layer, 'AcDbCircle')
            + this._pair(10, fmt(c.x)) + this._pair(20, fmt(c.y)) + this._pair(30, fmt(c.z ?? 0))
            + this._pair(40, fmt(r)),
        )
    }

    /** startAngle/endAngle in degrees, CCW (DXF convention). */
    addArc(c: Vec3, r: number, startAngleDeg: number, endAngleDeg: number, layer = '0'): void
    {
        this._entities.push(
            this._entityHeader('ARC', layer, 'AcDbCircle')
            + this._pair(10, fmt(c.x)) + this._pair(20, fmt(c.y)) + this._pair(30, fmt(c.z ?? 0))
            + this._pair(40, fmt(r))
            + this._pair(100, 'AcDbArc')
            + this._pair(50, fmt(startAngleDeg))
            + this._pair(51, fmt(endAngleDeg)),
        )
    }

    addSpline(degree: number, ctrlPts: Vec3[], knots: number[], weights: number[] | null, closed: boolean, layer = '0'): void
    {
        // A clamped B-spline of degree d over n control points has exactly n + d + 1 knots.
        // This used to be assumed rather than checked, and the assumption was wrong for any
        // curve with a fillet in it: subtype() called it "Spline", the kernel had no spline
        // data to give, and what reached the file was 71=2, 72=2, 73=8 — two knots where
        // eleven were needed, over control points that were really the arcs' chords.
        // Readers reject that outright, so a polyline through the same points is strictly
        // better than emitting it.
        if (ctrlPts.length === 0 || knots.length !== ctrlPts.length + degree + 1
            || ctrlPts.length <= degree)
        {
            console.warn(`DXFExporter: refusing to write a SPLINE with ${knots.length} knots for `
                + `${ctrlPts.length} control points at degree ${degree} `
                + `(expected ${ctrlPts.length + degree + 1}); writing a polyline instead.`)
            this.addLWPolyline(ctrlPts, closed, layer)
            return
        }
        const rational = Array.isArray(weights) && weights.some(w => Math.abs(w - 1) > 1e-8)
        // 70: 1=closed, 2=periodic, 4=rational, 8=planar (bit flags)
        const flag = (closed ? 1 : 0) | (rational ? 4 : 0) | 8
        let s = this._entityHeader('SPLINE', layer, 'AcDbSpline')
            + this._pair(210, 0) + this._pair(220, 0) + this._pair(230, 1) // normal (planar XY)
            + this._pair(70, flag)
            + this._pair(71, degree)
            + this._pair(72, knots.length)
            + this._pair(73, ctrlPts.length)
            + this._pair(74, 0)
        knots.forEach(k => { s += this._pair(40, fmt(k)) })
        if (rational) weights!.forEach(w => { s += this._pair(41, fmt(w)) })
        ctrlPts.forEach(p =>
        {
            s += this._pair(10, fmt(p.x)) + this._pair(20, fmt(p.y)) + this._pair(30, fmt(p.z ?? 0))
        })
        this._entities.push(s)
    }

    /** Filled triangle (used for dimension arrowheads inside a *D block). */
    private _solidTriangle(p0: Vec3, p1: Vec3, p2: Vec3, layer: string): string
    {
        // SOLID vertex order is a "bow-tie": 0,1,3,2 — repeat p2 as the 4th point.
        return this._pair(0, 'SOLID')
            + this._pair(5, this._nextHandle())
            + this._pair(100, 'AcDbEntity')
            + this._pair(8, layer)
            + this._pair(100, 'AcDbTrace')
            + this._pair(10, fmt(p0.x)) + this._pair(20, fmt(p0.y)) + this._pair(30, 0)
            + this._pair(11, fmt(p1.x)) + this._pair(21, fmt(p1.y)) + this._pair(31, 0)
            + this._pair(12, fmt(p2.x)) + this._pair(22, fmt(p2.y)) + this._pair(32, 0)
            + this._pair(13, fmt(p2.x)) + this._pair(23, fmt(p2.y)) + this._pair(33, 0)
    }

    private _blockLine(a: Vec3, b: Vec3, layer: string): string
    {
        return this._pair(0, 'LINE')
            + this._pair(5, this._nextHandle())
            + this._pair(100, 'AcDbEntity')
            + this._pair(8, layer)
            + this._pair(100, 'AcDbLine')
            + this._pair(10, fmt(a.x)) + this._pair(20, fmt(a.y)) + this._pair(30, 0)
            + this._pair(11, fmt(b.x)) + this._pair(21, fmt(b.y)) + this._pair(31, 0)
    }

    private _blockMText(at: Vec3, text: string, angleRad: number, height: number, layer: string): string
    {
        return this._pair(0, 'MTEXT')
            + this._pair(5, this._nextHandle())
            + this._pair(100, 'AcDbEntity')
            + this._pair(8, layer)
            + this._pair(100, 'AcDbMText')
            + this._pair(10, fmt(at.x)) + this._pair(20, fmt(at.y)) + this._pair(30, 0)
            + this._pair(40, fmt(height))
            + this._pair(71, 5) // attachment: middle-center
            + this._pair(7, 'STANDARD')
            + this._pair(1, text)
            // The text direction as a vector (group 11), not as a rotation (group 50): the DXF
            // reference says 50 is in radians, AutoCAD and ezdxf read degrees, so vertical text
            // came out level. A direction vector means the same to everyone and wins over 50.
            + this._pair(11, fmt(Math.cos(angleRad))) + this._pair(21, fmt(Math.sin(angleRad))) + this._pair(31, 0)
    }

    /**
     *  Add a dimension between two definition points. It is written at stringify(), when the
     *  drawing's extent and so its scale are known: the text, arrows and the text position
     *  in the DIMENSION entity all depend on it.
     *  @param defStart first extension-line origin (on the measured shape)
     *  @param defEnd   second extension-line origin
     *  @param dimStart offset dimension-line endpoint above defStart
     *  @param dimEnd   offset dimension-line endpoint above defEnd
     *  @param valueText text to show (already formatted, incl. units if wanted)
     */
    addDimension(
        defStart: Vec3, defEnd: Vec3,
        dimStart: Vec3, dimEnd: Vec3,
        valueText: string,
        layer = 'dimensions',
    ): void
    {
        this.ensureLayer(layer)
        this._dims.push({ defStart, defEnd, dimStart, dimEnd, text: valueText, layer });
        [defStart, defEnd, dimStart, dimEnd].forEach(p => this.includeExtent(p))
    }

    /**
     *  Write one dimension: a DIMENSION entity, plus a baked *D block (lines + arrow SOLIDs +
     *  MTEXT) so every viewer renders it even without regenerating.
     *
     *  Written as a ROTATED linear dimension along its own dimension line (type 0, angle in
     *  group 50), as AutoCAD's DIMLINEAR and ezdxf write one, not as an ALIGNED one (type 1):
     *  readers that regenerate dimensions take the direction from group 50, which an aligned
     *  dimension does not carry, so ezdxf drew every vertical one as a horizontal "0". It is
     *  also what the dimension measures: with `ortho` the dimension line runs along an axis
     *  while the points it measures are not level, and an aligned one would measure the slant.
     */
    private _writeDim(d: DimData, k: number): void
    {
        const { defStart, defEnd, dimStart, dimEnd, text, layer } = d
        const blockName = `*D${this._dimSeq++}`
        const recordHandle = this._nextHandle()

        const len = Math.hypot(dimEnd.x - dimStart.x, dimEnd.y - dimStart.y)
        const ux = len > 0 ? (dimEnd.x - dimStart.x) / len : 1
        const uy = len > 0 ? (dimEnd.y - dimStart.y) / len : 0
        const px = -uy, py = ux // perpendicular

        // Paper sizes into model units
        const h = this.TEXT_HEIGHT * k, a = this.ARROW_SIZE * k, gap = this.TEXT_GAP * k

        // Text reads along the line, never upside down: a vertical dimension reads bottom to
        // top with its text on the left, as ISO has it (and DimensionLine._labelAngle()).
        const flip = ux < -1e-9 || (Math.abs(ux) <= 1e-9 && uy < 0)
        const rx = flip ? -ux : ux, ry = flip ? -uy : uy
        const textPos = {
            x: (dimStart.x + dimEnd.x) / 2 - ry * (gap + h / 2),
            y: (dimStart.y + dimEnd.y) / 2 + rx * (gap + h / 2),
            z: 0,
        }

        // Arrows go outside when two of them do not fit between the extension lines (DIMTOFL off)
        const inside = len >= 3 * a
        const arrow = (tip: Vec3, sign: number): string =>
        {
            const s = inside ? sign : -sign
            const bx = tip.x + s * ux * a, by = tip.y + s * uy * a
            const p1 = { x: bx + px * a * 0.3, y: by + py * a * 0.3, z: 0 }
            const p2 = { x: bx - px * a * 0.3, y: by - py * a * 0.3, z: 0 }
            return this._solidTriangle(tip, p1, p2, layer)
        }
        const outside = inside ? 0 : a
        const lineStart = { x: dimStart.x - ux * outside, y: dimStart.y - uy * outside, z: 0 }
        const lineEnd = { x: dimEnd.x + ux * outside, y: dimEnd.y + uy * outside, z: 0 }

        let body = ''
        body += this._extensionLine(defStart, dimStart, k, layer)
        body += this._extensionLine(defEnd, dimEnd, k, layer)
        body += this._blockLine(lineStart, lineEnd, layer)
        body += arrow(dimStart, +1)
        body += arrow(dimEnd, -1)
        body += this._blockMText(textPos, text, Math.atan2(ry, rx), h, layer)

        this._dimBlocks.push({ blockName, recordHandle, body })

        this._entities.push(
            this._pair(0, 'DIMENSION')
            + this._pair(5, this._nextHandle())
            + this._pair(330, this._modelSpaceRecord)
            + this._pair(100, 'AcDbEntity')
            + this._pair(8, layer)
            + this._pair(100, 'AcDbDimension')
            + this._pair(2, blockName)
            // the dimension line, where it crosses the second extension line
            + this._pair(10, fmt(dimEnd.x)) + this._pair(20, fmt(dimEnd.y)) + this._pair(30, 0)
            + this._pair(11, fmt(textPos.x)) + this._pair(21, fmt(textPos.y)) + this._pair(31, 0)
            + this._pair(70, 32)          // rotated (0), its block used by this dimension only (32)
            + this._pair(71, 5)           // text attachment: middle center
            + this._pair(42, fmt(len))    // actual measurement
            + this._pair(1, text)         // text override
            + this._pair(3, 'AY')         // dimstyle
            + this._pair(100, 'AcDbAlignedDimension')
            + this._pair(13, fmt(defStart.x)) + this._pair(23, fmt(defStart.y)) + this._pair(33, 0)
            + this._pair(14, fmt(defEnd.x)) + this._pair(24, fmt(defEnd.y)) + this._pair(34, 0)
            + this._pair(50, fmt(degOf(Math.atan2(uy, ux))))
            + this._pair(100, 'AcDbRotatedDimension'),
        )
    }

    /** An extension line from the measured point to just past the dimension line, starting
     *  a little off the shape (DIMEXO, DIMEXE). None when the dimension line runs over the
     *  point it measures, as a chain inside a frame does. */
    private _extensionLine(from: Vec3, to: Vec3, k: number, layer: string): string
    {
        const len = Math.hypot(to.x - from.x, to.y - from.y)
        const offset = this.EXT_OFFSET * k, extend = this.EXT_EXTEND * k
        if (len <= offset) return ''
        const dx = (to.x - from.x) / len, dy = (to.y - from.y) / len
        return this._blockLine(
            { x: from.x + dx * offset, y: from.y + dy * offset, z: 0 },
            { x: to.x + dx * extend, y: to.y + dy * extend, z: 0 },
            layer)
    }

    //// SERIALISATION ////

    private _headerSection(): string
    {
        return this._pair(0, 'SECTION') + this._pair(2, 'HEADER')
            + this._pair(9, '$ACADVER') + this._pair(1, 'AC1015')
            + this._pair(9, '$HANDSEED') + this._pair(5, (this._handleSeq + 0x1000).toString(16).toUpperCase())
            + this._pair(9, '$INSUNITS') + this._pair(70, UNITS_TO_INSUNITS[this._units] ?? 0)
            + this._pair(9, '$MEASUREMENT') + this._pair(70, 1) // 1 = metric
            + this._pair(9, '$LWDISPLAY') + this._pair(290, 1)  // show the lineweights (see the styler)
            + this._pair(0, 'ENDSEC')
    }

    private _tablesSection(): string
    {
        const layers = [...this._layers.values()]
        let s = this._pair(0, 'SECTION') + this._pair(2, 'TABLES')

        // --- LTYPE table (CONTINUOUS + DASHED) ---
        s += this._pair(0, 'TABLE') + this._pair(2, 'LTYPE') + this._pair(5, this._nextHandle())
            + this._pair(100, 'AcDbSymbolTable') + this._pair(70, 2)
        const ltype = (name: string, pattern: number[]): string =>
        {
            const total = pattern.reduce((t, p) => t + Math.abs(p), 0)
            let e = this._pair(0, 'LTYPE') + this._pair(5, this._nextHandle())
                + this._pair(100, 'AcDbSymbolTableRecord') + this._pair(100, 'AcDbLinetypeTableRecord')
                + this._pair(2, name) + this._pair(70, 0) + this._pair(3, '') + this._pair(72, 65)
                + this._pair(73, pattern.length) + this._pair(40, fmt(total))
            pattern.forEach(p => { e += this._pair(49, fmt(p)) + this._pair(74, 0) })
            return e
        }
        s += ltype('CONTINUOUS', [])
        s += ltype('DASHED', [5, -2.5])
        s += this._pair(0, 'ENDTAB')

        // --- LAYER table ---
        s += this._pair(0, 'TABLE') + this._pair(2, 'LAYER') + this._pair(5, this._nextHandle())
            + this._pair(100, 'AcDbSymbolTable') + this._pair(70, layers.length)
        layers.forEach(l =>
        {
            s += this._pair(0, 'LAYER') + this._pair(5, l.handle)
                + this._pair(100, 'AcDbSymbolTableRecord') + this._pair(100, 'AcDbLayerTableRecord')
                + this._pair(2, l.name) + this._pair(70, 0)
                // ACI index for readers that ignore true colour; 420 below is the real value.
                + this._pair(62, l.colorRgb ? nearestACI(l.colorRgb) : 7)
            if (l.colorRgb) s += this._pair(420, packRGB(l.colorRgb))
            s += this._pair(6, l.dashed ? 'DASHED' : 'CONTINUOUS')
                + this._pair(370, 0) // lineweight
        })
        s += this._pair(0, 'ENDTAB')

        // --- STYLE table (one text style) ---
        s += this._pair(0, 'TABLE') + this._pair(2, 'STYLE') + this._pair(5, this._nextHandle())
            + this._pair(100, 'AcDbSymbolTable') + this._pair(70, 1)
            + this._pair(0, 'STYLE') + this._pair(5, this._nextHandle())
            + this._pair(100, 'AcDbSymbolTableRecord') + this._pair(100, 'AcDbTextStyleTableRecord')
            + this._pair(2, 'STANDARD') + this._pair(70, 0) + this._pair(40, 0) + this._pair(41, 1)
            + this._pair(50, 0) + this._pair(71, 0) + this._pair(42, this.TEXT_HEIGHT)
            + this._pair(3, 'txt') + this._pair(4, '')
            + this._pair(0, 'ENDTAB')

        // --- DIMSTYLE table (one style "AY") ---
        s += this._pair(0, 'TABLE') + this._pair(2, 'DIMSTYLE') + this._pair(5, this._nextHandle())
            + this._pair(100, 'AcDbSymbolTable') + this._pair(70, 1)
            + this._pair(0, 'DIMSTYLE') + this._pair(105, this._nextHandle())
            + this._pair(100, 'AcDbSymbolTableRecord') + this._pair(100, 'AcDbDimStyleTableRecord')
            + this._pair(2, 'AY') + this._pair(70, 0)
            + this._pair(40, fmt(this._unitsPerMm())) // DIMSCALE: model units per paper mm
            + this._pair(41, fmt(this.ARROW_SIZE))   // DIMASZ arrow size
            + this._pair(42, fmt(this.EXT_OFFSET))   // DIMEXO
            + this._pair(44, fmt(this.EXT_EXTEND))   // DIMEXE
            + this._pair(140, fmt(this.TEXT_HEIGHT)) // DIMTXT text height
            + this._pair(147, fmt(this.TEXT_GAP))    // DIMGAP
            + this._pair(73, 0) + this._pair(74, 0)  // DIMTIH, DIMTOH off: text along the line
            + this._pair(77, 1)                      // DIMTAD: text above the line
            + this._pair(0, 'ENDTAB')

        // --- BLOCK_RECORD table ---
        const dimRecords = this._dimBlocks
        s += this._pair(0, 'TABLE') + this._pair(2, 'BLOCK_RECORD') + this._pair(5, this._nextHandle())
            + this._pair(100, 'AcDbSymbolTable') + this._pair(70, 2 + dimRecords.length)
        const blockRecord = (name: string, handle: string): string =>
            this._pair(0, 'BLOCK_RECORD') + this._pair(5, handle)
            + this._pair(100, 'AcDbSymbolTableRecord') + this._pair(100, 'AcDbBlockTableRecord')
            + this._pair(2, name) + this._pair(70, 0)
        s += blockRecord('*Model_Space', this._modelSpaceRecord)
        s += blockRecord('*Paper_Space', this._paperSpaceRecord)
        dimRecords.forEach(d => { s += blockRecord(d.blockName, d.recordHandle) })
        s += this._pair(0, 'ENDTAB')

        s += this._pair(0, 'ENDSEC')
        return s
    }

    private _blocksSection(): string
    {
        let s = this._pair(0, 'SECTION') + this._pair(2, 'BLOCKS')
        const block = (name: string, recordHandle: string, body: string): string =>
            this._pair(0, 'BLOCK') + this._pair(5, this._nextHandle()) + this._pair(330, recordHandle)
            + this._pair(100, 'AcDbEntity') + this._pair(8, '0') + this._pair(100, 'AcDbBlockBegin')
            + this._pair(2, name) + this._pair(70, 0)
            + this._pair(10, 0) + this._pair(20, 0) + this._pair(30, 0)
            + this._pair(3, name) + this._pair(1, '')
            + body
            + this._pair(0, 'ENDBLK') + this._pair(5, this._nextHandle()) + this._pair(330, recordHandle)
            + this._pair(100, 'AcDbEntity') + this._pair(8, '0') + this._pair(100, 'AcDbBlockEnd')

        s += block('*Model_Space', this._modelSpaceRecord, '')
        s += block('*Paper_Space', this._paperSpaceRecord, '')
        this._dimBlocks.forEach(d => { s += block(d.blockName, d.recordHandle, d.body) })
        s += this._pair(0, 'ENDSEC')
        return s
    }

    private _entitiesSection(): string
    {
        return this._pair(0, 'SECTION') + this._pair(2, 'ENTITIES')
            + this._entities.join('')
            + this._pair(0, 'ENDSEC')
    }

    private _objectsSection(): string
    {
        // Minimal root dictionary — required by R2000 consumers.
        const rootHandle = this._nextHandle()
        return this._pair(0, 'SECTION') + this._pair(2, 'OBJECTS')
            + this._pair(0, 'DICTIONARY') + this._pair(5, rootHandle) + this._pair(330, 0)
            + this._pair(100, 'AcDbDictionary') + this._pair(281, 1)
            + this._pair(0, 'ENDSEC')
    }

    stringify(): string
    {
        // Order matters: sections that allocate handles run before HEADER emits $HANDSEED.
        // Dimensions first: they add the *D blocks the tables list, at the drawing's scale.
        const k = this._unitsPerMm()
        this._dims.forEach(d => this._writeDim(d, k))
        this._dims = []
        const tables = this._tablesSection()
        const blocks = this._blocksSection()
        const entities = this._entitiesSection()
        const objects = this._objectsSection()
        return this._headerSection() + tables + blocks + entities + objects + this._pair(0, 'EOF')
    }
}
//// CURVE → DXF ////

/** Write a single meshup Curve as native DXF geometry on `layer`.
 *
 *  Driven by `exportSpans()`, which reports what each exact span *is* and the parameters
 *  of the circle or ellipse it lies on. The previous version dispatched on `subtype()`,
 *  which names the whole curve and has no name for "lines and arcs mixed" — it answered
 *  "Spline" for a filleted rectangle, and the exporter dutifully asked for spline data the
 *  kernel could not provide.
 *
 *  `to` maps model coordinates into the drawing plane; it is the identity for geometry
 *  already on XY. Every coordinate that reaches the file goes through it.
 */
export function writeCurveToDXF(doc: DXFDocument, curve: meshup.Curve, layer: string,
    to: Projector = IDENTITY_PROJECTOR): void
{
    const c = curve as any
    const spans: SpanParams[] = typeof c.exportSpans === 'function' ? c.exportSpans() : []
    const closed: boolean = c.isClosed?.() ?? false

    if (spans.length === 0)
    {
        const pts = (c.tessellate() as Vec3[]).map(p => to.point(p))
        doc.addLWPolyline(pts, closed, layer)
        return
    }

    // A closed run of arcs on one circle, covering a full turn.
    const circle = asCircle(spans, closed)
    if (circle)
    {
        doc.addCircle(to.point(circle.center), circle.radius, layer)
        return
    }

    // A lone span is always better as its own entity: LINE, ARC, ELLIPSE or SPLINE says
    // more than a one-segment polyline, and readers can edit it as the shape it is.
    if (spans.length === 1)
    {
        writeSpanToDXF(doc, spans[0], closed, layer, to)
        return
    }

    // Everything is straight: one polyline, no bulges needed.
    if (spans.every(s => s.kind === 'line'))
    {
        doc.addLWPolyline(vertexRun(spans, closed, to), closed, layer)
        return
    }

    // Lines and arcs together — a fillet, a slot, a rounded outline. LWPOLYLINE stores
    // exactly this with a bulge per vertex, and it is what CAD tools write for the shape.
    // Writing it as a SPLINE was the single worst thing this exporter did: the entity was
    // malformed *and* the corners were replaced by their chords.
    if (spans.every(s => s.kind === 'line' || s.kind === 'arc'))
    {
        // A bulge is signed by the direction the arc turns *in the drawing*, which is not
        // what `span.bulge` is signed by — see drawnTurn().
        const bulges = spans.map(s => (s.kind === 'arc' ? Math.abs(s.bulge) * drawnTurn(s, to) : 0))
        if (!closed) { bulges.push(0) }   // the trailing vertex closes no segment
        doc.addLWPolyline(vertexRun(spans, closed, to), closed, layer, bulges)
        return
    }

    // Otherwise emit each span as its own entity.
    spans.forEach(span => writeSpanToDXF(doc, span, closed, layer, to))
}

/** One exact span as its own DXF entity. */
function writeSpanToDXF(doc: DXFDocument, span: SpanParams, closed: boolean, layer: string,
    to: Projector): void
{
    switch (span.kind)
    {
        case 'line':
            doc.addLine(to.point(span.start), to.point(span.end), layer)
            break

        case 'arc':
        {
            // Exact centre and radius. This used to be re-derived from three points of a
            // tessellation via a circumcircle, so the radius written to the file carried
            // the chord error of a polyline the curve never needed to build.
            const c = to.point(span.center)
            const s = to.point(span.start)
            const e = to.point(span.end)
            const a0 = Math.atan2(s.y - c.y, s.x - c.x)
            const a1 = Math.atan2(e.y - c.y, e.x - c.x)
            // DXF arcs always run counter-clockwise from start to end, so a clockwise span
            // is written by swapping its ends rather than by negating anything.
            const [from, till] = drawnTurn(span, to) > 0 ? [a0, a1] : [a1, a0]
            doc.addArc(c, span.radius, degOf(from), degOf(till), layer)
            break
        }

        case 'conic':
        {
            const el = span.ellipse
            if (!el) { doc.addLine(to.point(span.start), to.point(span.end), layer); break }
            // DXF wants the major axis as a vector and the parameters counter-clockwise
            // about +Z, which is how spanParams reports them — measured about the curve's
            // own plane normal, which the drawing may see from the other side.
            const [startParam, endParam] = drawnEllipseParams(span, el, to)
            doc.addEllipse(to.point(el.center), to.dir(el.majorAxis), el.ratio,
                startParam, endParam, layer)
            break
        }

        case 'spline':
            doc.addSpline(span.degree, span.controlPoints.map(p => to.point(p)), span.knots,
                span.rational ? span.weights : null, closed, layer)
            break

        case 'quadratic':
        case 'cubic':
        {
            // A Bezier is a clamped spline whose knots sit entirely at its ends.
            const cps = span.kind === 'cubic'
                ? [span.start, span.control1, span.control2, span.end]
                : [span.start, span.control, span.end]
            const degree = cps.length - 1
            const knots = [...Array(degree + 1).fill(0), ...Array(degree + 1).fill(1)]
            doc.addSpline(degree, cps.map(p => to.point(p)), knots, null, false, layer)
            break
        }

        default:
            // Kernel-flagged as undescribable; a chord is all that is left.
            doc.addLine(to.point(span.start), to.point(span.end), layer)
            break
    }
}

/** Which way an arc or conic span turns *in the drawing*: +1 counter-clockwise, −1 clockwise.
 *
 *  Read off the projected start → mid → end turn, never off `span.ccw`: that is measured in
 *  the curve's own plane, whose normal may point at the drawing's back (see SpanParams.mid,
 *  and Curve.toSVGElem(), which settles the same question the same way). */
function drawnTurn(span: { start: SpanPoint; mid: SpanPoint; end: SpanPoint }, to: Projector): number
{
    const a = to.point(span.start)
    const m = to.point(span.mid)
    const b = to.point(span.end)
    const cross = (m.x - a.x) * (b.y - m.y) - (m.y - a.y) * (b.x - m.x)
    return cross >= 0 ? 1 : -1
}

/** An ELLIPSE's start/end parameters as the drawing sees them.
 *
 *  Verified against the span's exact midpoint rather than assumed: DXF measures the
 *  parameters counter-clockwise about +Z, the span measures its own about the curve's plane
 *  normal, and the two disagree whenever the drawing looks at that plane from behind — which
 *  would silently mirror the arc. */
function drawnEllipseParams(span: { mid: SpanPoint }, el: SpanEllipse, to: Projector): [number, number]
{
    const wrap = (a: number): number => ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)
    const c = to.point(el.center)
    const major = to.dir(el.majorAxis)
    const mid = to.point(span.mid)
    // DXF's minor axis is the major turned a quarter turn counter-clockwise, times the ratio.
    const at = (t: number): [number, number] => [
        c.x + major.x * Math.cos(t) - major.y * el.ratio * Math.sin(t),
        c.y + major.y * Math.cos(t) + major.x * el.ratio * Math.sin(t),
    ]
    const half = el.startParam + wrap(el.endParam - el.startParam) / 2
    const distTo = (t: number): number => { const [x, y] = at(t); return Math.hypot(x - mid.x, y - mid.y) }
    return distTo(half) <= distTo(-half)
        ? [el.startParam, el.endParam]
        : [-el.endParam, -el.startParam]
}

/** The vertices of a connected span run: each span's start, plus the final end when open. */
function vertexRun(spans: SpanParams[], closed: boolean, to: Projector): Vec3[]
{
    const out = spans.map(s => to.point(s.start))
    if (!closed) { out.push(to.point(spans[spans.length - 1].end)) }
    return out
}

/** The circle these spans describe, or null if they describe anything else.
 *
 *  Every span must be an arc about one common centre and radius, and together they must
 *  close a full turn. Checked from the spans because `subtype()` calls *any* closed
 *  arcs-only contour a "Circle" — a two-arc lens included, which was being written as a
 *  CIRCLE of its bounding box. */
function asCircle(spans: SpanParams[], closed: boolean): { center: SpanPoint, radius: number } | null
{
    if (!closed || spans.length === 0) return null
    const first = spans[0]
    if (first.kind !== 'arc') return null

    let total = 0
    for (const s of spans)
    {
        if (s.kind !== 'arc') return null
        if (Math.abs(s.radius - first.radius) > first.radius * 1e-9) return null
        const d = Math.hypot(s.center[0] - first.center[0], s.center[1] - first.center[1],
            s.center[2] - first.center[2])
        if (d > first.radius * 1e-9) return null
        total += s.sweep
    }
    return Math.abs(Math.abs(total) - Math.PI * 2) < 1e-9
        ? { center: first.center, radius: first.radius }
        : null
}

//// LAYERS & STYLE ////

/*
 *  What an author calls a layer is a SceneNode: `layer('rafters').color('purple')` makes a
 *  container and styles it, and every shape added afterwards is wrapped in a leaf node
 *  beneath it (SceneNode.addShape). Style cascades down that tree and is resolved only at
 *  export time — a shape's own colour beats its layer's, which beats its parent's — which is
 *  why reading `shape.style` on its own reports the shape's untouched SHAPE_DEFAULT_STYLE
 *  red and loses every layer colour in the drawing. That, plus a layer name taken from
 *  `shape.name()` (the variable it was assigned to, not the layer it is on), is why a styled
 *  model used to arrive in CAD as one unnamed monochrome layer.
 *
 *  DXF has the same two levels, so they are mapped straight across: the layer node becomes a
 *  LAYER record carrying its cascaded colour and linetype, and only a shape that disagrees
 *  with its layer writes a per-entity override. That is what a CAD tool expects to find, and
 *  it is what lets someone recolour a whole layer after importing it.
 */

const sameStyle = (a: EntityStyle, b: EntityStyle): boolean =>
    a.dashed === b.dashed && String(a.colorRgb) === String(b.colorRgb)

/** One family of parallel lines of a hatch: through `base`, at `angle` degrees, the next one
 *  `offset` away (both in drawing coordinates), drawn as `dashes` (dash > 0, gap < 0, 0 a dot;
 *  none: unbroken). As DXF's pattern definition lines. */
export interface DXFHatchLine { angle: number, base: [number, number], offset: [number, number], dashes: number[] }

/** A styler hatch as DXF pattern lines, `unitsPerMm` model units per paper millimeter. Null for
 *  a bitmap, which a HATCH cannot carry. The SVG patterns (see the Styler) are drawn the same way. */
export function dxfHatchPattern(hatch: ReturnType<typeof stylerHatch>, unitsPerMm: number):
    { name: string, angle: number, scale: number, lines: DXFHatchLine[] } | null
{
    if (!hatch || hatch.image) return null
    const s = (hatch.anchor === 'model') ? hatch.spacing : hatch.spacing * unitsPerMm
    const a = hatch.angle ?? 0
    const rad = (d: number) => d * Math.PI / 180
    // turned by the hatch's angle, about the origin
    const turn = ([x, y]: [number, number]): [number, number] =>
        [x * Math.cos(rad(a)) - y * Math.sin(rad(a)), x * Math.sin(rad(a)) + y * Math.cos(rad(a))]
    const family = (angle: number, base: [number, number], offset: [number, number], dashes: number[]): DXFHatchLine =>
        ({ angle: angle + a, base: turn(base), offset: turn(offset), dashes })

    // the standard patterns these come closest to, for readers that only read the name:
    // ANSI31 and ANSI37 are 45 degrees at 3.175 apart, ZIGZAG and DOTS are 0.125 and 0.0625 apart
    switch (hatch.pattern)
    {
        case 'cross':
            return { name: 'ANSI37', angle: a - 45, scale: s / 3.175,
                lines: [family(0, [0, 0], [0, s], []), family(90, [0, 0], [-s, 0], [])] }
        case 'dots':
            return { name: 'DOTS', angle: a, scale: s / 0.0625,
                lines: [family(0, [s / 2, s / 2], [0, s], [0, -s])] }
        case 'zigzag':
        {
            // up from (0,0) to (s/2,s), down to (s,0); each its own family of dashes, rows s apart
            const up = Math.atan2(2, 1) * 180 / Math.PI
            const len = s * Math.sqrt(5) / 2
            return { name: 'ZIGZAG', angle: a, scale: s / 0.125,
                lines: [family(up, [0, 0], [0, s], [len, -len]), family(-up, [s / 2, s], [0, s], [len, -len])] }
        }
        default:
            return { name: 'ANSI31', angle: a - 45, scale: s / 3.175, lines: [family(0, [0, 0], [0, s], [])] }
    }
}

/** The fills and hatches of the closed shapes, as HATCH entities: one per layer and kind of part,
 *  its shapes as loops, so a hole in a part (rings of a cut inside each other) stays open. Written
 *  before the lines, which then lie over them. A white fill is left out: on paper it covers what
 *  lies beyond a cut, in CAD it would be a white blot on the screen. A bitmap hatch has no DXF
 *  form: its fill is written, if it has one. */
function writeFillsToDXF(doc: DXFDocument, shapes: any[], rules: ReadonlyArray<StylerRuleEntry>, to: Projector): void
{
    const toRgb = (c: string): RGB | null => { try { return hexToRgb(new Color(c as any).toHex()) } catch { return null } }
    const groups = new Map<string, { layer: string, loops: Vec3[][], fill: RGB | null, hatch: ReturnType<typeof stylerHatch> }>()

    shapes.forEach(shape =>
    {
        const curve = toCurve(shape) as any
        if (!curve?.isClosed?.()) return
        const classes = ['line', ...(shape?.style?.classes ?? [])]
        const rule = resolveStylerRule(rules, classes)
        if (rule.visible === false) return

        const model = entityStyleOf(cascadedStyleData(shape?.node?.(), shape))
        const fill = (typeof rule.fill !== 'string' || rule.fill === 'none') ? null
                   : (rule.fill === 'model') ? model.colorRgb : toRgb(rule.fill)
        const white = fill && fill.every(v => v >= 250)
        const hatch = stylerHatch(rule.hatch)
        const lines = hatch && !hatch.image ? hatch : null
        if ((!fill || white) && !lines) return

        const layer = layerNameOf(layerNodeOf(shape))
        const key = JSON.stringify([layer, classes])
        const pts = (curve.tessellate() as Vec3[]).map(p => to.point(p))
        const loop = (pts.length > 1 && pts[0].x === pts.at(-1)!.x && pts[0].y === pts.at(-1)!.y) ? pts.slice(0, -1) : pts
        const group = groups.get(key) ?? { layer, loops: [], fill: white ? null : fill, hatch: lines }
        group.loops.push(loop)
        groups.set(key, group)
    })

    groups.forEach(g =>
    {
        if (g.fill)
        {
            doc.withEntityStyle({ colorRgb: g.fill, dashed: false }, () => doc.addHatch(g.loops, g.layer, { solid: true }))
        }
        const pattern = dxfHatchPattern(g.hatch, doc.unitsPerMm())
        if (pattern)
        {
            doc.withEntityStyle({ colorRgb: toRgb(g.hatch!.color ?? '#000000') ?? [0, 0, 0], dashed: false, lineweight: g.hatch!.weight },
                () => doc.addHatch(g.loops, g.layer, pattern))
        }
    })
}

/** How a shape is drawn in the DXF: by the styler's rules for its classes (what it is in the
 *  drawing, `cut`, `outline`, …, and what it is, `timber`, …), as a drawing on paper is. Its
 *  colour and dashes in the model apply where a rule says `color: 'model'` (an export's rules do,
 *  see stylerExportRules) or says nothing. Null: the rules say it is not drawn. */
function styledEntityStyle(shape: any, rules: ReadonlyArray<StylerRuleEntry>): EntityStyle | null
{
    const model = entityStyleOf(cascadedStyleData(shape?.node?.(), shape))
    const rule = resolveStylerRule(rules, ['line', ...(shape?.style?.classes ?? [])])
    if (rule.visible === false || rule.color === 'none') return null

    const toRgb = (c: string): RGB | null => { try { return hexToRgb(new Color(c as any).toHex()) } catch { return null } }
    return {
        colorRgb: (!rule.color || rule.color === 'model') ? model.colorRgb : toRgb(rule.color),
        dashed: Array.isArray(rule.dash) ? rule.dash.length > 0 : rule.dash === 'none' ? false : model.dashed,
        lineweight: typeof rule.weight === 'number' ? rule.weight : null,
    }
}

/** The scene layer a shape belongs to: the nearest ancestor container holding no shape of its
 *  own. Null for a shape outside any scene — and for one the brep kernel converted on the way
 *  out, which is a fresh Shape that was never in the tree. */
function layerNodeOf(shape: any): any
{
    let node = shape?.node?.()?.parent?.() ?? null
    while (node && node.isLayer?.() === false) { node = node.parent?.() ?? null }
    return node
}

/** DXF layer name for a scene layer: its path from the root, dotted.
 *
 *  DXF layers are flat and the scene is a tree, so a nested layer has to be spelled out —
 *  and a dot is already how Archiyou spells one, since `addLayer('walls.inner')` reads the
 *  same path back. Nesting turns up without being asked for: an operation that returns a
 *  collection (`.subtract(...)`) is grouped under a node of its own, so flattening the path
 *  to its last segment would put shapes on a layer named after a local variable, and
 *  flattening to its first would merge layers the author kept apart.
 *
 *  The root is not a layer anyone made: what sits directly in it goes on DXF's default '0'.
 *  Characters DXF forbids in a name are replaced rather than passed through, since a name
 *  can come from a variable and a bad one makes the file unreadable. */
function layerNameOf(node: any): string
{
    const parts: string[] = []
    for (let n = node; n && n.parent?.(); n = n.parent())
    {
        if (typeof n.name === 'string' && n.name) parts.unshift(n.name)
    }
    // Forbidden by the DXF spec: < > / \ " : ; ? * | = ' and control characters.
    const name = parts.join('.').replace(/[<>/\\":;?*|=']/g, '_').trim()
    return name || '0'
}

/** Every style property explicitly set on a node chain, colours already canonicalised.
 *
 *  effectiveStyle() merges the ancestors into a FRESH Style, so this reads the cascade
 *  without touching anything in the scene. Taking explicitData() back off that merge is what
 *  separates a colour somebody chose from SHAPE_DEFAULT_STYLE's red — a DXF should not be
 *  flooded with a colour nobody asked for, and CAD's own default (ByLayer, index 7) is the
 *  right answer for an unstyled shape. */
export function cascadedStyleData(node: any, shape?: any): Partial<Record<string, any>>
{
    const merged = node?.effectiveStyle?.()
    if (!merged) { return shape?.style?.explicitData?.() ?? {} }
    if (shape) { merged.merge(shape.style?.explicitData?.() ?? {}) }
    return merged.explicitData()
}

/** DXF colour + linetype for resolved style data. `color` is meshup's shorthand that sets
 *  fill and stroke together; a stroke colour set on its own is the more specific of the two. */
function entityStyleOf(data: any): EntityStyle
{
    return {
        colorRgb: hexToRgb(data?.stroke?.color ?? data?.color),
        dashed: Array.isArray(data?.stroke?.dash) && data.stroke.dash.length > 0,
    }
}

//// TOP-LEVEL ASSEMBLY ////

/** A shape counts as "curve-like" (has DXF geometry) if it exposes subtype(). */
function toCurve(shape: any): meshup.Curve | null
{
    if (typeof shape?.subtype === 'function') return shape as meshup.Curve
    // SmartMeshPolygon / closed faces → export boundary as tessellated polyline via a Curve-like.
    if (typeof shape?.tessellate === 'function') return shape as meshup.Curve
    return null
}

/**
 *  Assemble a full DXF string from a set of meshup shapes + dimension annotations.
 *
 *  The drawing plane is detected from the geometry (see detectExportFrame) unless
 *  `opts.plane` names one, and every coordinate is mapped into it on the way out — the
 *  shapes are not moved, so a model standing on XZ exports without being rotated first.
 *  Returns null (with a warning) when nothing is flat enough to draw.
 */
/** A drawing's straight lines joined into runs: one polyline per outline, where the drawing had
 *  one line per edge.
 *
 *  A projection joins its edges only where one continues the other smoothly (see meshup's
 *  Mesh._joinPolylines), so in an elevation every corner ends a line, and in CAD a part falls
 *  apart into loose lines that are selected one by one. Here lines are joined at any angle,
 *  wherever exactly two of them meet: two lines of the same layer, style and classes, so the
 *  outline of one kind of part does not run into the next. A run that comes back to where it
 *  started is closed. Where three or more lines meet, each run stops: which two belong together
 *  is not something the lines say. */
function joinedLineRuns<T extends { shape: any, curve: any, layerName: string, style: EntityStyle | null }>(placed: T[]):
    { runs: Array<{ points: SpanPoint[], closed: boolean, layerName: string, style: EntityStyle | null }>, rest: T[] }
{
    // the open curves that are only straight spans, as their points
    const pointsOf = (p: T): SpanPoint[] | null =>
    {
        const c = p.curve as any
        if (c.isClosed?.()) return null
        const spans: SpanParams[] = typeof c.exportSpans === 'function' ? c.exportSpans() : []
        if (spans.length === 0 || !spans.every(sp => sp.kind === 'line')) return null
        return [...spans.map(sp => sp.start), spans[spans.length - 1].end]
    }
    const groupOf = (p: T) => JSON.stringify([p.layerName, p.style, p.shape?.style?.classes ?? []])

    const lines = placed.map(p => ({ p, points: pointsOf(p), group: groupOf(p) }))
    const pointKey = (q: SpanPoint) => q.map(v => Math.round(v * 1e4)).join(',')
    const ends = new Map<string, number[]>() // group + end point: the lines that end there
    const endKey = (i: number, atStart: boolean) =>
    {
        const pts = lines[i].points!
        return `${lines[i].group}|${pointKey(atStart ? pts[0] : pts[pts.length - 1])}`
    }
    lines.forEach((l, i) => { if (l.points) [true, false].forEach(atStart =>
        ends.set(endKey(i, atStart), [...(ends.get(endKey(i, atStart)) ?? []), i])) })

    const used = new Set<number>()
    // the line that goes on from line `i` at its end `atStart`: there must be exactly one
    const next = (i: number, atStart: boolean): number | null =>
    {
        const there = ends.get(endKey(i, atStart)) ?? []
        if (there.length !== 2) return null
        const other = there[0] === i ? there[1] : there[0]
        return (other === i || used.has(other)) ? null : other
    }
    // walk on from line `i`, leaving it at its start or its end, appending the points passed
    const walk = (i: number, leaveAtStart: boolean, points: SpanPoint[]): SpanPoint[] =>
    {
        let at = i, atStart = leaveAtStart
        for (let n = next(at, atStart); n !== null; n = next(at, atStart))
        {
            used.add(n)
            const from = atStart ? lines[at].points![0] : lines[at].points!.at(-1)!
            const pts = lines[n].points!
            const enteredAtStart = pointKey(pts[0]) === pointKey(from)
            points.push(...(enteredAtStart ? pts : [...pts].reverse()).slice(1))
            at = n
            atStart = !enteredAtStart   // leave it at its other end
        }
        return points
    }

    const runs: Array<{ points: SpanPoint[], closed: boolean, layerName: string, style: EntityStyle | null }> = []
    lines.forEach((l, i) =>
    {
        if (!l.points || used.has(i)) return
        used.add(i)
        const forward = walk(i, false, [...l.points])                 // on from its end
        const back = walk(i, true, [l.points[0]]).slice(1).reverse()   // and back from its start
        const points = [...back, ...forward]
        const closed = points.length > 3 && pointKey(points[0]) === pointKey(points[points.length - 1])
        if (points.length > l.points.length || closed)
        {
            runs.push({ points: closed ? points.slice(0, -1) : points, closed, layerName: l.p.layerName, style: l.p.style })
        }
        else { used.delete(i) } // alone: written as the curve it is
    })

    return { runs, rest: lines.filter((l, i) => !(l.points && used.has(i))).map(l => l.p) }
}

export function buildDXF(
    shapes: meshup.ShapeCollection | AnyShape[],
    annotations: Array<any>,
    opts: toDXFOptions = {},
): string | null
{
    const options = { all: false, annotations: true, units: 'mm' as ModelUnits, plane: 'auto' as ExportPlane, ...opts }
    const shapeArr: any[] = Array.isArray(shapes) ? shapes : (shapes as any).all?.() ?? (shapes as any).toArray?.() ?? []
    const rules = options.rules ?? stylerExportRules(stylerOf(shapeArr[0]))

    // `all` finally means something: a Shape has no visible() method — only hide()/show()
    // setting style.visible — so the old typeof-check filtered nothing, and a hidden shape
    // (or everything under a hidden layer) was drawn anyway.
    const visible = options.all
        ? shapeArr
        : shapeArr.filter(s => cascadedStyleData(s?.node?.(), s).visible !== false)

    const frame = detectExportFrame(visible, options.plane)
    if (!frame)
    {
        console.warn('buildDXF(): no 2D geometry found to export to DXF — every shape has extent on all three axes.')
        return null
    }

    const tol = planeTolerance(visible.map(shapeBox).filter((b): b is Box => b !== null))
    const exportShapes = visible.filter(s => isOnPlane(s, frame, tol))

    if (exportShapes.length === 0)
    {
        console.warn(`buildDXF(): No 2D shapes on the ${frame.name} plane found to export to DXF.`)
        return null
    }

    const offCentre = Math.abs(frame.offset) > tol
    if (frame.name !== 'XY' || offCentre)
    {
        console.info(`buildDXF(): drawing the ${frame.name} plane`
            + (offCentre ? ` at ${fmt(frame.offset)}` : '')
            + ' — coordinates are mapped onto XY on the way out; the scene is not changed.')
    }

    const to = projectorFor(frame)
    const doc = new DXFDocument(options.units)
    doc.scale = options.scale ?? null

    // The drawing's size picks the scale its dimensions are drawn at
    exportShapes.map(shapeBox).filter((b): b is Box => b !== null).forEach(b =>
        [b.min.x, b.max.x].forEach(x => [b.min.y, b.max.y].forEach(y => [b.min.z, b.max.z].forEach(z =>
            doc.includeExtent(to.point({ x, y, z }))))))

    // How each shape goes out: its layer, and its style where it differs from the layer's
    const placed = exportShapes.map(shape =>
    {
        const curve = toCurve(shape)
        if (!curve) return null

        const layerNode = layerNodeOf(shape)
        const layerName = layerNameOf(layerNode)
        const layerStyle = entityStyleOf(cascadedStyleData(layerNode))
        doc.ensureLayer(layerName, layerStyle)

        // ByLayer unless this shape actually differs from its layer — an override on every
        // entity would say nothing and would make the layer's own colour unusable. The
        // lineweight is the styler's, on every entity.
        const style = styledEntityStyle(shape, rules)
        if (!style) return null // the styler draws no line here
        return { shape, curve, layerName, style: { ...style, byLayer: sameStyle(style, layerStyle) } }
    }).filter((p): p is NonNullable<typeof p> => p !== null)

    // fills and hatches first: the lines go over them
    writeFillsToDXF(doc, exportShapes, rules, to)

    const { runs, rest } = joinedLineRuns(placed)
    runs.forEach(run => doc.withEntityStyle(run.style,
        () => doc.addLWPolyline(run.points.map(p => to.point(p)), run.closed, run.layerName)))
    rest.forEach(p => doc.withEntityStyle(p.style, () => writeCurveToDXF(doc, p.curve, p.layerName, to)))

    if (options.annotations && Array.isArray(annotations))
    {
        annotations.forEach(a =>
        {
            if (a && typeof a.toDXF === 'function' && (a._type === 'DimensionLine' || a.type?.() === 'dimensionLine'))
            {
                try { a.toDXF(doc, 'dimensions', to) }
                catch (e) { console.warn('buildDXF(): failed to write a dimension line:', e) }
            }
        })
    }

    return doc.stringify()
}
