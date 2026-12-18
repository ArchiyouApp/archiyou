/**
 *  shapeAnnotations.ts
 *
 *  The single place the app-specific "visual" methods live. The modeler works with plain
 *  meshup shapes directly (the old Smart* wrapper layer is gone), so these methods — which
 *  forward into core's Annotator / MaterialManager / Interactor / DXFExporter — are
 *  prototype-augmented onto the meshup classes at module load.
 *
 *  Runtime: patch `meshup.Shape.prototype` (and SceneNode / ShapeCollection for toDXF).
 *  Types:   declaration-merge the signatures onto the meshup interfaces so `box().dim()`
 *           type-checks without any subclass or prototype-swap.
 *
 *  Each method reaches the app via the shape's own opaque `_modeler` reference (set by
 *  Modeler when the shape is adopted). meshup itself never calls `_modeler`.
 *
 *  Import this module for its side effects once, before any script runs (see Modeler.ts).
 */

import * as meshup from '@archiyou/meshup'
import { buildDXF, type toDXFOptions } from '../exporters/DXFExporter'
import type { ProductForOptions } from '../make/Make'
// Type-only — see the dynamic import in SceneNode.toDAE() below.
import type { toDAEOptions } from '../exporters/DAEExporter'
import type { DimensionOptions, DimensionLevelLine, LabelOptions, CalloutOptions } from '../annotator/types'
import { collectAnnotations } from '../annotator/annotationLayer'
import { renderDrawing, sceneSVG } from '../exporters/SVGExporter'
import { layoutShapes } from './Layouter'
import { tagIs, tagCollectionIs } from './ifcTag'

/** meshup's own collection serializer, kept as the fallback for a drawing with nothing
 *  core can add to it (an empty collection, which meshup answers with a placeholder). */
const kernelCollectionToSVG = (meshup.ShapeCollection.prototype as any).toSVG

//// TYPE AUGMENTATION (declaration merging) ////

declare module '@archiyou/meshup' {
    interface Shape {
        /** Kernel a shape belongs to. meshup shapes are always the mesh kernel. */
        readonly mode: 'mesh'
        /** Access the archiyou modules (annotator, materials, interactor, …) via the host modeler. */
        readonly _ay: any
        /** Create dimension line(s) for this shape (Annotator). */
        dimension(options?: DimensionOptions): any
        /** Alias for dimension(). */
        dim(options?: DimensionOptions): any
        /** Automatic dimensioning of this shape (Annotator). `dim()` routes here by itself
         *  for shapes a single bbox dimension cannot describe. Levels go as the lines they cut
         *  at: `{ y: 219 }` is the line y = 219, dimensioning what it crosses along x.
         *  @param levels levels as { x | y | z } (or in an array), the options of a part, or a
         *                strategy: 'part' or 'levels' */
        autoDim(...levels: Array<DimensionLevelLine | Array<DimensionLevelLine> | DimensionOptions | string>): any
        /** Attach a free-text label at this shape's center (Annotator). */
        label(value: string, options?: LabelOptions): any
        /** Text outside the model with a leader to a point on this shape: the middle of a face,
         *  an edge or a curve, the middle of a solid's front, or `{ at: point }`. Placed together
         *  with the other callouts of a view so they clear the model and each other (Annotator). */
        callout(text: string, options?: CalloutOptions): any
        /** Assign (setter, chainable) or read (getter → BoundMaterial) this shape's material.
         *  options.color: its colour on this shape only (the texture stays, tinted); texture: false
         *  shows the colour only. */
        material(name?: string, options?: { color?: string, texture?: boolean }): any
        /** Give this shape a product of the make database by name ('SLS', 'stud', 'osb 18'); its size
         *  chooses among what the name can mean. Chainable. Without a name: what it is. See make/catalog. */
        product(name?: string | Array<string>, options?: ProductForOptions): any
        /** Make this shape stand for a component script: make.parts() brings its parts, scaled to
         *  the shape (`wall.component($component('timberwall'))`). Chainable. Without one: what it is. */
        component(component?: any): any
        /** Drawn, but reckoned as part of something else: a component ('dak') or the shape it is on.
         *  make.parts() neither counts it nor lists it as having no product. Chainable. */
        partOf(what: any): any
        /** Mass/weight in the active unit system. Shortcut for material().weight(). */
        weight(): number | undefined
        /** Embodied carbon (kgCO2e) of this shape. Defaults to cradle-to-gate A1-A3. */
        carbon(modules?: any): number | undefined
        /** True when this shape is currently selected (clicked) in the viewer. */
        selected(): boolean
        /** Make this shape clickable in the viewer and react to selection. */
        onClick(cb: (shape: this) => void): this
        /** Add this shape to the modeler's active scene layer. */
        addToScene(): this
        /** What this is in a building model, for the IFC export: `'ifc:IfcWindow'`, `'ifc:door'`,
         *  `'IfcRoof'`. The exporter takes it before its own guess. Chainable.
         *  @example
         *  box(2000, 200, 2400).is('ifc:IfcWall')
         */
        is(tag: string, options?: Record<string, any>): this
    }
}

declare module '@archiyou/meshup' {
    interface SceneNode {
        /** Export this subtree's 2D shapes (+ linked dimension lines) to DXF. */
        toDXF(options?: toDXFOptions): string | null
        /** Export this subtree to COLLADA (.dae), preserving the node hierarchy. */
        toDAE(options?: toDAEOptions): Promise<string | null>
        /** Total mass (kg) of the materialized shapes in this subtree. */
        weight(): number | undefined
        /** Total embodied carbon (kgCO2e) of the materialized shapes in this subtree. */
        carbon(): number | undefined
        /** Per-material mass/carbon breakdown — feed to calc.table('carbon', …). */
        materialTotals(): any
        /** What this is in a building model, for the IFC export: `'ifc:IfcWindow'`, `'ifc:door'`,
         *  `'IfcRoof'`. The exporter takes it before its own guess. Chainable.
         *  @example
         *  layer('windows').is('ifc:IfcElementAssembly')
         */
        is(tag: string, options?: Record<string, any>): this
    }
}

declare module '@archiyou/meshup' {
    interface ShapeCollection {
        /** Give every solid in it a product of the make database by name: each the product its
         *  size fits; with `{ asOne: true }` they are one product together (the shaft and head of
         *  a pile). Chainable. Without a name: what each shape is. */
        product(name?: string | Array<string>, options?: ProductForOptions): any
        /** Make every shape in it stand for a component script ($component('timberwall')). Chainable. */
        component(component?: any): any
        /** Every shape in it drawn, but reckoned as part of something else. Chainable. */
        partOf(what: any): any
        /** Export the 2D shapes in this collection (+ linked dimension lines) to DXF. */
        toDXF(options?: toDXFOptions): string | null
        /** Dimension automatically. Give the levels as the lines they cut at: `{ y: 219 }` is the
         *  line y = 219, dimensioning what it crosses along x; `{ x: 0.25 }` a line at a quarter of
         *  the width (a number from 0 to 1 is a fraction of the size). Give as many as you want, as
         *  arguments or in an array. Without levels a single flat part is dimensioned as a part.
         *  @param levels levels as { x | y | z } with their options (offset, minDistance, align,
         *                showLine), or in an array; a string forces a strategy: 'part' or 'levels'
         *  @example
         *  // two bars in plan, 600 apart: a line x = 500 across them dimensions them along y
         *  plan = collection(rect(2000, 100), rect(2000, 100).moveY(600));
         *  plan.autoDim({ x: 500, offset: 300 })
         */
        autoDim(...levels: Array<DimensionLevelLine | Array<DimensionLevelLine> | DimensionOptions | string>): any
        /** Total mass (kg) of the materialized shapes in this collection. */
        weight(): number | undefined
        /** Total embodied carbon (kgCO2e) of the materialized shapes in this collection. */
        carbon(): number | undefined
        /** Per-material mass/carbon breakdown — feed to calc.table('carbon', …). */
        materialTotals(): any
        /** Lay the shapes out, moving them: 'packed' (in bins, by the 3D load planner),
         *  'partstack' (stacks of stock), 'row' (laid flat in a row) or 'exploded'. Short for
         *  `new Layouter(collection).packed(options).apply()`, see Layouter. */
        layout(name: string, options?: Record<string, any>): this
        /** What this is in a building model, for the IFC export, as one element when it has a layer of its
         *  own (a group, make.frame()), else every shape in it: `'ifc:IfcWindow'`, `'ifc:door'`,
         *  `'IfcRoof'`. The exporter takes it before its own guess. Chainable.
         *  @example
         *  make.frame(1000, 1400, 100, 100).is('ifc:IfcWindow')
         */
        is(tag: string, options?: Record<string, any>): this
    }
}

//// RUNTIME AUGMENTATION ////

const ShapeProto = meshup.Shape.prototype as any

Object.defineProperty(ShapeProto, 'mode', {
    get() { return 'mesh' },
    configurable: true,
})

Object.defineProperty(ShapeProto, '_ay', {
    get(this: any) { return this._modeler?.modules },
    configurable: true,
})

/** The host Annotator, or null with an explicit warning. A Shape reaches the app through
 *  `_modeler`; a Shape built outside it (or by a helper that forgot to carry the reference)
 *  has none, and annotating it used to be a silent no-op — the annotation simply never
 *  appeared, with nothing in the console to say why. */
function annotatorOf(shape: any, method: string): any
{
    const annotator = shape?._ay?.annotator
    if (!annotator)
    {
        console.warn(`Shape::${method}(): no Annotator reachable from this ${shape?.type ?? 'Shape'} `
            + `(it carries no modeler reference), so the annotation was skipped.`)
        return null
    }
    return annotator
}

/** Create dimension line(s) for this shape. Centralized in the Annotator. */
ShapeProto.dimension = function (this: any, options?: DimensionOptions) {
    return annotatorOf(this, 'dim')?.dimensionLine()?.fromShape(this, options) ?? null
}

/** Alias for dimension() */
ShapeProto.dim = function (this: any, options?: DimensionOptions) {
    return this.dimension(options)
}

/** Automatic dimensioning of this shape. `dim()` already routes here for shapes a single
 *  bbox dimension cannot describe; call it directly to force it (or to pick a strategy). */
ShapeProto.autoDim = function (this: any, ...levels: Array<any>) {
    const annotator = annotatorOf(this, 'autoDim')
    if (!annotator) return null
    return annotator.autoDim(new meshup.ShapeCollection(this), ...levels)
}

/** Attach a free-text label at this shape's center. Rendered by the viewer as an overlay. */
ShapeProto.label = function (this: any, value: string, options?: LabelOptions) {
    return annotatorOf(this, 'label')?.label()?.fromShape(this, value, options) ?? null
}

/** Text outside the model with a leader to a point on this shape. See Annotator.callout(). */
ShapeProto.callout = function (this: any, text: string, options?: CalloutOptions) {
    return annotatorOf(this, 'callout')?.callout()?.fromShape(this, text, options) ?? null
}

/**
 *  Assign or read the material of this shape.
 *  Setter (chainable): stores the material name and mirrors it onto the render style so the
 *  GLTF export can apply PBR + textures. Getter (no arg): returns a BoundMaterial with
 *  derived calculations (.weight(), .mass(), …), or null.
 *  `options.color` gives the material another colour on this shape (a dark grey lining): what it
 *  is stays, and so does its texture, which is a greyscale mask over the colour, unless
 *  `options.texture` is false: then the colour only.
 *
 *      lining.material('plasterboard', { color: '#4a4a4a', texture: false })
 */
ShapeProto.material = function (this: any, name?: string, options?: { color?: string, texture?: boolean }) {
    const manager = this._ay?.materials
    if (name === undefined) {
        return manager?.resolve(this._material, this) ?? null
    }
    const before = materialClasses(manager, this._material)
    this._material = name
    // mirror onto the render style (best-effort — used by GLTF export)
    const style = this.style
    if (style) {
        const spec = manager?.get(name) ? manager.renderSpec(manager.get(name)) : name
        // its own colour over the material's (the material's colour otherwise wins over .color())
        const own = (spec && typeof spec === 'object') ? {
            ...spec,
            ...(options?.color ? { pbr: { ...(spec as any).pbr, color: options.color } } : {}),
            ...(options?.texture === false ? { textures: undefined } : {}),
        } : spec
        style.material = own ?? name
        // and say what it is to drawings: `.osb`, `.wood` (see Styler)
        style.removeClass?.(...before)
        style.addClass?.(...materialClasses(manager, name))
    }
    return this
}

/** The classes a material gives a shape for drawings: its name and its group (`osb`, `wood`) */
function materialClasses(manager: any, name?: string): Array<string>
{
    if (!name) return []
    const material = manager?.get?.(name)
    const asClass = (s?: string) =>
    {
        const c = String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
        return /^[a-z_]/.test(c) ? c : (c ? `m-${c}` : '')
    }
    return [...new Set([asClass(material?.name ?? name), asClass(material?.group)])].filter(Boolean)
}

//// PRODUCTS (make) ////

/** The make module a shape reaches through its modeler, or null with a warning */
function makeOf(shape: any, method: string): any
{
    // a collection: its first shape that reaches one, collections within it too
    if (shape && !shape._ay && typeof shape.toArray === 'function')
    {
        shape = shape.toArray().map((s: any) => (s?._ay ? s : (typeof s?.toArray === 'function' ? s.toArray().flat(Infinity).find((x: any) => x?._ay) : null))).find(Boolean) ?? shape
    }
    const make = shape?._ay?.modeler?.make
    if (!make)
    {
        console.warn(`Shape::${method}(): no make module reachable from this ${shape?.type ?? 'Shape'} `
            + `(it carries no modeler reference), so it was skipped.`)
        return null
    }
    return make
}

/**
 *  Give this shape a product of the make database, by its id, group or any name it is known by
 *  (English or Dutch): `box(38, 235, 2700).product('SLS')` is a sls-38x235. Without a name: what
 *  the shape is ({ id, term, groups, material, name, how, db }), or undefined.
 */
ShapeProto.product = function (this: any, name?: string, options?: any) {
    const make = makeOf(this, 'product')
    if (name === undefined) return make?.productOf(this)
    make?.productFor(this, name, options)
    return this
}

/** Make this shape stand for a component script, whose parts make.parts() scales to it
 *  (`wall.component($component('@archiyou/timberwall').preset('esb'))`); without one: what it is. */
ShapeProto.component = function (this: any, id?: any) {
    const make = makeOf(this, 'component')
    if (id === undefined) return make?.productOf(this)
    make?.componentFor(this, id)
    return this
}

/** Drawn, but reckoned as part of something else (a component, or the shape it is on). */
ShapeProto.partOf = function (this: any, what: any) {
    makeOf(this, 'partOf')?.partOfFor(this, what)
    return this
}

const CollectionProto = meshup.ShapeCollection.prototype as any

/** Every shape in the collection drawn, but reckoned as part of something else. */
CollectionProto.partOf = function (this: any, what: any) {
    makeOf(this, 'partOf')?.partOfFor(this, what)
    return this
}

/** Every solid in the collection its product, each by its size, or all of them one ({ asOne: true });
 *  without a name: what each shape is. */
CollectionProto.product = function (this: any, name?: string, options?: any) {
    const shapes = this.toArray()
    const make = makeOf(this, 'product')
    if (name === undefined) return shapes.map((s: any) => make?.productOf(s))
    make?.productFor(this, name, options)
    return this
}

/** Every shape in the collection stands for a component script; without one: what each shape is. */
CollectionProto.component = function (this: any, id?: any) {
    const shapes = this.toArray()
    const make = makeOf(this, 'component')
    if (id === undefined) return shapes.map((s: any) => make?.productOf(s))
    make?.componentFor(this, id)
    return this
}

/** Mass/weight of this shape in the active unit system (kg / lb). */
ShapeProto.weight = function (this: any): number | undefined {
    return this.material()?.weight?.()
}

/** Embodied carbon (kgCO2e) of this shape, from its material's EN 15804 data. */
ShapeProto.carbon = function (this: any, modules?: any): number | undefined {
    return this.material()?.carbon?.(modules)
}

/** True when this shape is currently selected (clicked) in the viewer. Selection identity is
 *  the scene path, so the shape must be in the scene. */
ShapeProto.selected = function (this: any): boolean {
    const path = this.node()?.path() ?? null
    return this._ay?.interactor?.isSelected(path) ?? false
}

/** Make this shape clickable in the viewer and react to selection. Identity is the scene
 *  path, so the shape must already be in the scene. */
ShapeProto.onClick = function (this: any, cb: (shape: any) => void) {
    const node = this.node()
    if (!node) {
        console.warn(`${this.constructor.name}.onClick(): shape is not in the scene — add it first (it has no path to select by)`)
        return this
    }
    const path = node.path()
    this._ay?.interactor?.markInteractive(path)
    if (this._ay?.interactor?.isSelected(path)) {
        cb(this)
    }
    return this
}

/** Add this shape to the modeler's active scene layer (clears any tmp() suppression). */
ShapeProto.addToScene = function (this: any) {
    if (!this._modeler) {
        console.warn(`${this.constructor.name}.addToScene(): no modeler set — cannot add to scene`)
        return this
    }
    if (this._node) {
        console.warn(`${this.constructor.name}.addToScene(): shape is already in the scene`)
        return this
    }
    this._suppressScene = false
    this._modeler.addToScene(this)
    return this
}

//// DXF (SceneNode + ShapeCollection) ////

/** Global dimension annotations linked to any of `shapes`. */
function linkedAnnotations(modeler: any, shapes: Array<any>): Array<any> {
    const global = modeler?.modules?.annotator?.getAnnotations?.() ?? []
    const set = new Set(shapes)
    return global.filter((a: any) => set.has(a?.linkedTo) || set.has(a?.targetShape))
}

;(meshup.SceneNode.prototype as any).toDXF = function (this: any, options: toDXFOptions = {}): string | null {
    const shapes = this.shapes().toArray()
    const modeler = shapes[0]?._modeler
    return buildDXF(shapes, linkedAnnotations(modeler, shapes), { units: modeler?.units?.(), ...options })
}

;(meshup.SceneNode.prototype as any).toDAE = async function (this: any, options: toDAEOptions = {}): Promise<string | null> {
    // Takes `this` (the node) rather than a flat shape list — the hierarchy is the point.
    // ./DAEExporter is loaded on demand: it pulls in the COLLADA WASM writer, which no
    // script needs until it actually asks for a .dae. Already returned a Promise, so
    // going async costs callers nothing.
    const { buildDAE } = await import('../exporters/DAEExporter')
    const modeler = this.shapes().toArray()[0]?._modeler
    return buildDAE(this, { units: modeler?.units?.(), ...options })
}

;(meshup.ShapeCollection.prototype as any).toDXF = function (this: any, options: toDXFOptions = {}): string | null {
    const shapes = this._shapes
    // Both routes to the same annotations: the global list filtered by what it is linked to,
    // and the two-sided links on the Shapes themselves. Merged through the shared collector so
    // DXF and SVG can never disagree about which dimensions exist, or how many times.
    const annotations = [...new Set([...linkedAnnotations(this._modeler, shapes), ...collectAnnotations(this)])]
    return buildDXF(shapes, annotations, { units: this._modeler?.units?.(), ...options })
}

//// IFC CLASS (Shape, ShapeCollection, SceneNode) ////

/*  `.is('ifc:IfcWindow')`: what it is in a building model, read first by IFC4Exporter (ifcTag.ts) */
;(meshup.Shape.prototype as any).is = function (this: any, tag: string, options?: Record<string, any>) {
    return tagIs(this, tag, options)
}
;(meshup.SceneNode.prototype as any).is = function (this: any, tag: string, options?: Record<string, any>) {
    return tagIs(this, tag, options)
}
;(meshup.ShapeCollection.prototype as any).is = function (this: any, tag: string, options?: Record<string, any>) {
    return tagCollectionIs(this, tag, options)
}

//// LAYOUT (ShapeCollection) ////

/*  `collection.layout('packed')`: the Layouter on this collection, applied. Brep's collection
    has a layout() of its own for its older 'line' and 'binpack' orders, which hands these
    names on to the same function. */
;(meshup.ShapeCollection.prototype as any).layout = function (this: any, name: string, options: Record<string, any> = {}) {
    return layoutShapes(this, name, options)
}

//// SVG (Shape + ShapeCollection) ////

/*  Drawing an Archiyou drawing is core's job, not the kernel's.
    meshup can serialize its own curves — and still does, for anyone using the package on its
    own — but it cannot draw ANNOTATIONS: those are core objects (the Annotator), and meshup
    must never import core. It also has no business deciding a document's framing, stylesheet
    or line weight, which is how those came to be implemented twice, differently, once per
    kernel. So core takes the method over here and routes it through the one assembler, the
    same one brep's ShapeCollection.toSVG() calls. */
;(meshup.ShapeCollection.prototype as any).toSVG = function (this: any, options?: any): string | null {
    return renderDrawing(this, options) ?? kernelCollectionToSVG.call(this, options)
}

/*  The SCENE drawing is core's too, for the same reason: meshup draws each shape from
    `shape.style` alone (so a model styled through `layer(...)` came out uniformly red) and
    projects by dropping z (so an elevation on XZ collapsed to a line). Same `<g id>` tree,
    resolved styling, drawn in the model's own plane. See sceneSVG in ./SVGExporter. */
;(meshup.SceneNode.prototype as any).toSVG = function (this: any): string | null {
    return sceneSVG(this)
}

/*  A single Shape draws through a collection of one — the same route brep's Shape.toSVG()
    takes. Without it a dimensioned `rect(400,500)` handed straight to a doc view came out
    with no dimensions at all, while the identical collection drew them. Curve overrides
    Shape.toSVG with its own, so it is patched too. */
function shapeToSVG(this: any, options?: any): string | null {
    return renderDrawing(new meshup.ShapeCollection(this), options)
}
;(meshup.Shape.prototype as any).toSVG = shapeToSVG
;(meshup.Curve.prototype as any).toSVG = shapeToSVG

/** Automatic dimensioning of this collection — mirrors brep's ShapeCollection.autoDim(). */
;(meshup.ShapeCollection.prototype as any).autoDim = function (this: any, ...levels: Array<any>) {
    const annotator = this._modeler?.modules?.annotator ?? this._shapes?.[0]?._ay?.annotator
    if (!annotator)
    {
        console.warn(`ShapeCollection::autoDim(): no Annotator reachable from this collection `
            + `(no shape in it carries a modeler reference), so the dimensions were skipped.`)
        return this
    }
    annotator.autoDim(this, ...levels)
    return this
}

//// PROJECTIONS ////

/*  A projection draws the dimension lines of what it projects, with their 3D values frozen
    (see Annotator.projectAnnotations). The projections nest — a collection of one Mesh runs
    Mesh.isometry() — so only the outermost call carries them over, or they come out twice. */
let projectionDepth = 0

function withProjectedDims(proto: any, method: string): void
{
    const original = proto[method]
    proto[method] = function (this: any, view?: any, options?: any, ...rest: Array<any>)
    {
        // Only an options object carries `dims`: anything else goes on as given, for the kernel to refuse
        const isOptions = options != null && typeof options === 'object' && !Array.isArray(options)
        const { dims, labels, ...projectionOptions } = isOptions ? options : {} as any
        projectionDepth++
        let projection: any
        try
        {
            projection = original.call(this, view, isOptions ? projectionOptions : options, ...rest)
        }
        finally
        {
            projectionDepth--
        }
        if (projectionDepth === 0)
        {
            const annotator = this._modeler?.modules?.annotator ?? this._ay?.annotator
                ?? this._shapes?.[0]?._ay?.annotator ?? this.toArray?.()?.[0]?._ay?.annotator
            annotator?.projectAnnotations(this, projection, dims, labels)
        }
        return projection
    }
}

withProjectedDims(meshup.Mesh.prototype, 'isometry')
withProjectedDims(meshup.Mesh.prototype, 'elevation')
withProjectedDims(meshup.Curve.prototype, 'isometry')
withProjectedDims(meshup.ShapeCollection.prototype, 'isometry')
withProjectedDims(meshup.ShapeCollection.prototype, 'iso') // runs _iso(), not isometry()
withProjectedDims(meshup.ShapeCollection.prototype, 'elevation')

//// COLLECTION / SCENE AGGREGATION ////

/** The MaterialManager reachable from a set of shapes (they all share one modeler). */
function materialsOf(shapes: Array<any>): any {
    for (const s of shapes) { const m = s?._ay?.materials; if (m) return m }
    return null
}

/** Sum a per-shape material read-out over a list of shapes, skipping what it cannot know. */
function sumOver(shapes: Array<any>, pick: (t: any) => number | undefined): number | undefined {
    const materials = materialsOf(shapes)
    if (!materials) return undefined
    const totals = materials.totals(shapes)
    return pick(totals)
}

for (const Proto of [meshup.ShapeCollection.prototype, meshup.SceneNode.prototype] as Array<any>) {
    /** Total mass (kg) of every shape in here that carries a material. */
    Proto.weight = function (this: any): number | undefined {
        return sumOver(this.shapes?.().toArray?.() ?? this._shapes ?? [], (t) => t.total.mass)
    }

    /** Total embodied carbon (kgCO2e) of every shape in here that carries a material. */
    Proto.carbon = function (this: any): number | undefined {
        return sumOver(this.shapes?.().toArray?.() ?? this._shapes ?? [], (t) => t.total.carbon)
    }

    /** Per-material breakdown of mass and carbon — feed to calc.table('carbon', …). */
    Proto.materialTotals = function (this: any): any {
        const shapes = this.shapes?.().toArray?.() ?? this._shapes ?? []
        return materialsOf(shapes)?.totals(shapes) ?? null
    }
}

//// SECOND KERNEL ////

/** Methods that are written purely against the shared Shape contract (`_modeler`, `style`,
 *  `node()`, `_material`) and therefore work unchanged on brep Shapes. */
const PORTABLE_SHAPE_METHODS = [
    'dimension', 'dim', 'label', 'callout', 'material', 'weight', 'carbon', 'selected', 'onClick',
    'product', 'component', 'partOf', // make: they reach it through the shape's modeler
] as const

const PORTABLE_COLLECTION_METHODS = ['weight', 'carbon', 'materialTotals', 'product', 'component', 'partOf'] as const

/**
 *  Give a second kernel's Shape/ShapeCollection classes the same app-level methods.
 *
 *  Called lazily from Modeler._loadBrep() rather than at import time: this module is loaded
 *  eagerly by Modeler, and reaching for the brep classes here would drag the brep barrel (and its
 *  7MB kernel) into every mesh-only run.
 *
 *  `addToScene` is deliberately NOT copied — brep Shape has its own, which knows about the
 *  kernel's tmp() flag.
 */
export function applyShapeAnnotations(ShapeCtor: any, ShapeCollectionCtor: any, mode: string): void
{
    const target = ShapeCtor?.prototype
    if (!target) return

    Object.defineProperty(target, 'mode', { get() { return mode }, configurable: true })
    Object.defineProperty(target, '_ay', {
        get(this: any) { return this._modeler?.modules },
        configurable: true,
    })

    for (const name of PORTABLE_SHAPE_METHODS)
    {
        // Don't clobber a kernel's own richer implementation if it has one on the base class.
        if (Object.prototype.hasOwnProperty.call(target, name)) continue
        target[name] = (ShapeProto as any)[name]
    }

    const colProto = ShapeCollectionCtor?.prototype
    if (!colProto) return
    for (const name of PORTABLE_COLLECTION_METHODS)
    {
        if (Object.prototype.hasOwnProperty.call(colProto, name)) continue
        colProto[name] = (meshup.ShapeCollection.prototype as any)[name]
    }

    bridgeCollectionSubtract(ShapeCtor, ShapeCollectionCtor)
    bridgeSceneNodeAdd(ShapeCtor, ShapeCollectionCtor)
    if (mode === 'brep') bridgeProjectedDims(ShapeCtor, ShapeCollectionCtor)
}

/*  brep drawings carry the dimension lines of what they draw too, as meshup's do (see
    withProjectedDims). brep Shape.isometry() maps its own dimension lines onto the drawing's
    edges already, so it stays as it is. */
const brepDimsBridged = Symbol('brepDimsBridged')

function bridgeProjectedDims(BrepShapeCtor: any, BrepCollectionCtor: any): void
{
    const colProto = BrepCollectionCtor.prototype
    if (!colProto[brepDimsBridged])
    {
        colProto[brepDimsBridged] = true
        withProjectedDims(colProto, 'isometry') // iso() runs isometry()
        withProjectedDims(colProto, 'elevation')
    }
    const shapeProto = BrepShapeCtor.prototype
    if (!shapeProto[brepDimsBridged])
    {
        shapeProto[brepDimsBridged] = true
        withProjectedDims(shapeProto, 'elevation')
    }
}

/*  A layer (meshup's SceneNode, the scene in brep mode too) takes meshup Shapes in add();
    `layer('diagram').add(shape)` hands it brep ones in brep mode. Those (and brep collections)
    go in the same way, shape by shape, through addShape(), which takes any Shape.
    Brep shapes are told by their own classes, never by "not a meshup class": a test runner can
    load meshup twice, and the other copy's shapes are no instance of this one's. */
const brepAddBridged = Symbol('brepAddBridged')

function bridgeSceneNodeAdd(BrepShapeCtor: any, BrepCollectionCtor: any): void
{
    const proto = meshup.SceneNode.prototype as any
    if (proto[brepAddBridged]) return
    const meshAdd = proto.add
    const isForeignShape = (o: any) => o instanceof BrepShapeCtor
    const isForeignCollection = (o: any) => o instanceof BrepCollectionCtor
    proto.add = function (this: any, ...items: Array<any>)
    {
        items.forEach(item =>
        {
            if (isForeignShape(item)) this.addShape(item)
            else if (isForeignCollection(item)) item.toArray().forEach((s: any) => this.addShape(s))
            else meshAdd.call(this, item)
        })
        return this
    }
    // addLayer(name, collection) - how a result in pieces goes into the scene (replaceInScene) -
    // puts the members of a meshup collection in the new layer: a brep one too, not as one entity
    const meshAddLayer = proto.addLayer
    proto.addLayer = function (this: any, name: string, item: any)
    {
        if (!isForeignCollection(item)) return meshAddLayer.call(this, name, item)
        const layer = meshAddLayer.call(this, name, new meshup.ShapeCollection())
        item.toArray().forEach((s: any) => layer.addShape(s))
        return layer
    }
    proto[brepAddBridged] = true
}

/*  The Modeler's collections are meshup ShapeCollections in every mode: they carry the scene.
    In brep mode they hold brep Shapes, which meshup's subtract() does not know (it cuts Meshes
    only). So subtract() takes the brep members on itself, with the same contract: every Solid
    in the collection has the cutters taken out IN PLACE, and a member the cut splits is
    replaced by its pieces, flat on its own layer (make.wall() cuts insulation like this). */
const brepSubtractBridged = Symbol('brepSubtractBridged')

function bridgeCollectionSubtract(BrepShapeCtor: any, BrepCollectionCtor: any): void
{
    const proto = meshup.ShapeCollection.prototype as any
    if (proto[brepSubtractBridged]) return
    const meshSubtract = proto.subtract
    const isBrep = (s: any) => s instanceof BrepShapeCtor
    const flatten = (o: any): Array<any> => (typeof o?.toArray === 'function') ? o.toArray().flatMap(flatten) : [o]

    proto.subtract = function (this: any, other: any)
    {
        if (!this._shapes.some(isBrep)) return meshSubtract.call(this, other)

        const cutters = flatten(other).filter(isBrep)
        if (!cutters.length)
        {
            console.warn('ShapeCollection::subtract(): nothing to subtract. Returning original.')
            return this
        }
        this._shapes = this._shapes.flatMap((shape: any) =>
        {
            if (!isBrep(shape) || shape.type !== 'Solid') return [shape]
            const own = cutters.filter((c: any) => c !== shape) // a member is no cutter of itself
            if (!own.length) return [shape]
            // The cut without the scene, as meshup's collection uses _difference(): subtract()
            // would put the pieces of a severed member in a group of their own
            const result = shape._subtracted(new BrepCollectionCtor(...own))
            if (!result) return [shape]
            shape._kShape = (typeof result.toKCompound === 'function') ? result.toKCompound() : result._kShape
            shape.clearMeshCache?.()
            const pieces = shape.solids().toArray()
            if (pieces.length <= 1) return [shape]
            // Severed: its pieces take its place on its layer, each a Shape of its own
            const layer = shape._node?.parent?.() ?? null
            shape._node?.detach?.()
            shape._node = null
            return pieces.map((p: any) =>
            {
                p._modeler = shape._modeler
                p._scene = shape._scene
                p._name = shape._name
                p._nameInherited = shape._nameInherited
                p._material = shape._material
                p._product = shape._product
                const style = shape.style?.explicitData?.()
                if (style && Object.keys(style).length) p.style?.merge?.(style)
                layer?.addShape?.(p)
                return p
            })
        })
        this._setFakeArrayKeys()
        return this
    }
    proto[brepSubtractBridged] = true
}

export {} // module marker
