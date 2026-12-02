/** 
 * 
 *  Shape.ts - Defines a Shape in Archiyou (and Opencascade )
 *  Carries its own scene membership (_node) and Style, like a meshup Shape
 *  Wraps all other shapes like: Vertex, Edge, Wire, Face, Shell, Solid, Compound Solid and Compound 
 *  We follow the inheritance from OC; Shape is main class, subclasses are Vertex, Edge etc that inherit the properties
 *  Subclasses overload the Shape interface methods (move,bbox,overlaps etc) and add some specific methods for accessing the geometry directly if needed
 * 
 *  OC lib TopoDS_Shape: https://dev.opencascade.org/doc/occt-7.4.0/refman/html/class_topo_d_s___shape.html
 *  Creation of different Shapes: https://dev.opencascade.org/doc/occt-7.4.0/refman/html/class_b_rep_builder_a_p_i___make_shape.html
 *  see https://github.com/CadQuery/cadquery/blob/master/cadquery/occ_impl/shapes.py:361 for inspiration
 */

// constants
import { USE_GARBAGE_COLLECTION, MESHING_RELATIVE_DEFLECTION, MESHING_ANGULAR_DEFLECTION, MESHING_MINIMUM_POINTS, MESHING_TOLERANCE, MESHING_EDGE_MIN_LENGTH,
            DEFAULT_WORKPLANE, SHAPE_ARRAY_DEFAULT_OFFSET, SHAPE_EXTRUDE_DEFAULT_AMOUNT, SHAPE_SWEEP_DEFAULT_SOLID,
            SHAPE_SWEEP_DEFAULT_AUTOROTATE, SHAPE_SCALE_DEFAULT_FACTOR, SHAPE_ALIGNMENT_DEFAULT, SHAPE_SHELL_AMOUNT,
            SIDES, SIDE_TO_AXIS, SIDE_SELECTOR_TOLERANCE, AXIS_TO_VECS,
            } from './constants'

import type {
    PointLike,PointLikeOrAnyShape,AnyShape,Pivot,MainAxis,
    AnyShapeCollection,AnyShapeOrCollection, PointLikeOrAnyShapeOrCollection,
    AnyShapeOrCollectionOrSelectionString,
    LinearShape, ShapeType, Side, SideZ,
    SelectionString, CoordArray, ShapeClone,
    Link, SelectorPointRange, SelectorAxisCoord, SelectorBbox, SelectorIndex,
    ShapeAttributes,
    MeshShape, FaceMesh, EdgeMesh, VertexMesh, MeshCache,
    Annotation, DimensionOptions, DimensionLevelSettings, AnnotationAutoDimStrategy, toSVGOptions,
    BeamLikeDims,
    Alignment, OrientationXY,
    ExportGLTFOptions, MeshingQualitySettings, ProjectionOptions
} from '.'

import { Vector, Point, Bbox, OBbox, Vertex, Edge, Wire, Face,
    Shell, Solid, ShapeCollection, Brep,
    Selector, Exporter } from './index'

// Scene + style come from the MESH kernel: both kernels share one SceneNode graph and one
// Style model, which is what lets the scene navigator and the GLTF exporter stay kernel-agnostic.
import { SceneNode } from '@archiyou/meshup'
import { nodeToString, gridCounts, moveUntilTouching, rowFillOffsets } from '@archiyou/meshup'
import type { RowFillDistribute } from '@archiyou/meshup'
import { Style } from '@archiyou/meshup'
import type { StyleData } from '@archiyou/meshup'
import { Color } from '@archiyou/meshup'
import { replaceInScene, activeLayerOf, sceneAdd, sceneCarry, sceneLayer, sceneReplace, sceneUpdate } from '@archiyou/meshup'
import { Mesh } from '@archiyou/meshup'

import { BaseAnnotation } from '../../annotator/AnnotatorBaseAnnotation'
import { DimensionLine } from '../../annotator/AnnotatorDimensionLine'

    
import { isPointLike, isSelectionString, isAnyShape, 
    isMainAxis,isAnyShapeCollection, isLinearShape, isShapeAttributes, isSide } from './typeguards'
    
import { targetOcForGarbageCollection, removeOcTargetForGarbageCollection } from '.'

import { toRad, isNumeric, roundToTolerance, uuidv4, projectionOptions } from '.' // utils
import { getOc } from './index'

// Import decorators directly (not via the barrel) — the barrel is a cycle and decorators run
// at class-definition time, before it has finished initialising.
import { checkInput, protectOC } from './decorators'
import { hostModeler, hostAnnotator } from './host'


// this can disable TS errors when subclasses are not initialized yet
type IVertex = Vertex
type IEdge = Edge
type ISolid = Solid
type IWire = Wire
type IDimensionLine = DimensionLine

 
export class Shape
{
    _oc:any; // avoids TS errors in filling CLASSNAME_TO_SHAPE_ENUM
    /** Opaque back-reference to the host Modeler, set when the Shape is adopted into a scene.
     *  Null for a standalone Shape. The kernel only reads it through ./host.ts — it never
     *  calls back into the app directly. Mirrors meshup Shape._modeler. */
    _modeler:any = null;

    /*  SCENE MEMBERSHIP — the same contract meshup Shapes implement, so brep Shapes can live
        in the very same meshup SceneNode graph. See packages/meshup/src/Shape.ts and
        sceneDecorators.ts. This replaces the old brep-only `Obj` container, which was both
        scene node and style owner. */

    /** The SceneNode holding this Shape, or null when it is not in a scene. */
    _node:SceneNode|null = null;
    /** The scene root this Shape belongs to, kept even while detached (`_node` null), so a
     *  sub-shape handed back by an accessor can still resolve the active layer. Cleared by
     *  removeFromScene(). */
    _scene:SceneNode|null = null;
    /** Sticky flag set by tmp(): scene ops become no-ops and derived Shapes inherit it. */
    _suppressScene?:boolean;
    /** True when the name came from a copy() source, so the host auto-namer may rename it. */
    _nameInherited?:boolean;
    /** Assigned material name — see the host's materials module. */
    _material?:string;
    /** What this shape is as a part of a build, set by shape.product() and shape.component() (make).
     *  Carried to a copy, like the material. */
    _product?:unknown;
    /** Visual style. A MESHUP Style instance: one style model for both kernels, which is what
     *  lets the shared SceneNode cascade and the shared GLTF exporter work unchanged. */
    style:Style = new Style();

    _id:string = uuidv4();
    /** Serial id: the order in which this shape entered the scene, stamped once on adoption
     *  by the meshup SceneNode.setShape() (brep shapes live in the same meshup scene) from
     *  the provider Modeler installs on the scene root. 0 means never adopted.
     *
     *  Unlike `_id` — a fresh uuid on every run — this is reproducible: the same script with
     *  the same params, kernel and version numbers its shapes identically. It is NOT stable
     *  across a change that adds or removes a shape, which shifts every sid adopted after
     *  it, so it complements the scene path for cross-run identity rather than replacing it. */
    _sid:number = 0;
    /** The sid of the shape this one was copied from, when it is a copy. Provenance only —
     *  a copy always earns its own `_sid`. Cf. `_cloned` below, the in-memory half. */
    _sidFrom?:number;
    _name:string|undefined;

    _parent:AnyShapeOrCollection; // With selecting subshapes we keep the reference to parent
    _ocShape:any = null; // instance of OC Shape subclass: Vertex, Edge, Wire etc. - NOTE: we have to set a value here: otherwise it will not be set
    _subtypeCache:{ ocShape:any, subtype:string|null }|null = null; // see subtype()
    _ocId:string = null;
    _isTmp:boolean = false; // Flag to signify if a Shape is temporary (for example for construction)
    _cloned:ShapeClone|null = null;

    // cache for mesh results
    _meshCache:MeshCache = { vertices: null, edges: null, faces: null }
    
    attributes:ShapeAttributes = {}; // data attributes that can be added to Shapes (NOT STYLING)
    annotations:Array<Annotation> = []; // array of annotations associated with this Shape

    //// SETTINGS ////
    CLASSNAME_TO_SHAPE_ENUM_STATIC: {[key:string]:string} =  {
        // NOTE: these will be really initialized if _oc is present!
        'Vertex' : 'TopAbs_VERTEX',
        'Edge' : 'TopAbs_EDGE',
        'Wire' : 'TopAbs_WIRE',
        'Face' : 'TopAbs_FACE',
        'Shell' : 'TopAbs_SHELL',
        'Solid' : 'TopAbs_SOLID',
        'CompSolid' : 'TopAbs_COMPSOLID',
        'Compound' : 'TopAbs_COMPOUND',
    };
    CLASSNAME_TO_SHAPE_ENUM: {[key:string]:any} = {}; // to be filled. 
    OC_SHAPE_ENUM_TO_CLASSNAME: {[key:string]:string} = {}; // set with CLASSNAME_TO_SHAPE_ENUM


    //// CREATION METHODS ////

    constructor()
    {
        this._oc = getOc();
        this._setShapeEnumToClassName(); // Some groundwork
    }

    inner(): any
    {
        return this._ocShape;
    }

     /** Make Shape from OC Shape
     *  @param round - round and fix the new Shape to tolerance. Off for sub-shapes of an existing
     *      Shape (see _getEntities): they are valid already, and fixing makes a copy that is no longer
     *      the same OC Shape as the one in the parent, which selections and operations like fillet rely on.
     */
    /* !!!! IMPORTANT: This method is not consistent with _fromOcWire, _fromOcSolid etc because it does not affect original 
        So: this does NOT update current Shape with an Oc Shape. For now we do that manually in every operator
    */
    _fromOcShape(ocShape?:any, round:boolean=true):AnyShapeOrCollection
    {
        if (ocShape === null || ocShape?.IsNull())
        {
            console.error('Shape::_fromOcShape: No valid OC Shape given!')
            return null;
        }

        let shapeType = this._getShapeTypeFromOcShape(ocShape);
        
        let newShape:any;

        switch(shapeType)
        {
            // NOTE: We round every new Shape to the global tolerance - that's done in _fromOC<<TYPE>> methods
            case 'Vertex':
                newShape = new Vertex()._fromOcVertex(this._makeSpecificOcShape(ocShape, shapeType));
                break;
            case 'Edge':
                newShape = new Edge()._fromOcEdge(this._makeSpecificOcShape(ocShape, shapeType), round);
                break;
            case 'Wire':
                newShape = new Wire()._fromOcWire(this._makeSpecificOcShape(ocShape, shapeType), round, round);
                break;
            case 'Face':
                newShape = new Face()._fromOcFace(this._makeSpecificOcShape(ocShape, shapeType), round);
                break;
            case 'Shell':
                newShape = new Shell()._fromOcShell(this._makeSpecificOcShape(ocShape, shapeType), round);
                break;
            case 'Solid':
                newShape = new Solid()._fromOcSolid(this._makeSpecificOcShape(ocShape, shapeType), round);
                break;
            case 'Compound':
            case 'CompSolid':
                let shapeOrCollection = this._extractShapesFromOcCompound(ocShape);
                newShape = (ShapeCollection.isShapeCollection(shapeOrCollection)) ? (shapeOrCollection as ShapeCollection).collapse() : shapeOrCollection;
                break;
            default:
                console.warn(`Shape::_fromOcShape: Unknown OC Shape. Found type "${shapeType}"`);
                newShape = null;
        }

        // Removed: Check downgrade to avoid Shells with only one Face, or Wires with only one Edge
        // Too slow: apply checkDowngrade() after operations where it these kind of Shapes can be created
    
        return newShape;
    }

    /** Update _OcShape from Shape properties */
    _updateOcShape()
    {
        // override by different classes where needed, for example in Vertex
    }

    /** Update properties from current OC Shape */
    _updateFromOcShape(ocShape?:any) // TODO: TopoDS_Shape
    {
        // Can be overriden by subclass (Vertex)
        
        if(ocShape && !ocShape?.IsNull())
        {
            if(USE_GARBAGE_COLLECTION)
            {
                this._clearOcShape(); // clear previous
                this._ocShape = ocShape;
                targetOcForGarbageCollection(ocShape); // set new target
                this.clearMeshCache();
            }
            else {
                // just set new OcShape
                this._ocShape = ocShape;
                this.clearMeshCache();
            }
        }
    }

    /** Manually clear existing OC Shape */
    _clearOcShape()
    {
        if(USE_GARBAGE_COLLECTION && this._ocShape)
        {
            removeOcTargetForGarbageCollection(this._ocShape);
            this?._ocShape?.delete();
            this._ocShape = null;
            this.clearMeshCache();
        }
    }

    /** Do an effort to create a Shape */
    fromAll(value:any):AnyShape
    {
        // Overrides by subclasses
        
        if (value === null || value === undefined)
        {
            return null;
        }
        // already a Shape
        if (Shape.isShape(value))
        {
            return value; // original Shape
        }
        else if (isPointLike(value))
        {
            return new Point(value as PointLike)._toVertex(); // Vertex
        }
        else if (value instanceof Bbox)
        {
            return (value as Bbox).box(); // Solid
        }
        else {
            console.warn(`_convertToShape: Could not convert "${value}" to a Shape! Returned null`);
        }
        
    }

    /** Class method for ease of use */
    static fromAll(value:any):AnyShape
    {
        return new Shape().fromAll(value);
    }

    //// MANAGING ATTRIBUTES ////

    attribute(key?:string, value?:any):any|AnyShape
    {
        // NOTE: this is an awkward repetition of these attributes (see typeguards): TODO: better
        const SHAPE_ATTRIBUTE_KEYS = ['hidden','outline', 'visible'];

        // getter
        if (typeof key === 'string' && value === undefined)
        {
            return this.attributes[key]
        }

        const attr = {};
        attr[key] = value;

        if(!key || value === undefined){ throw new Error(`Shape::attribute: Please use attribute(key:string,value) to set attribute!`) }
        if(!isShapeAttributes(attr)){ console.warn(`Shape::attribute: Unofficial attribute. Use any of these "${SHAPE_ATTRIBUTE_KEYS.join('", "')}", or know what you are doing!`) }

        this.attributes[key] = value;

        return this;
    }

    /** Alias for attribute() */
    attr(key?:string, value?:any):any|AnyShape
    {   
        return this.attribute(key, value);
    }

    /** Get attributes of Shape */
    attrs():ShapeAttributes
    {
        return this.attributes;
    }

    /** Copy attributes from other Shape */
    @checkInput('AnyShape', 'auto')
    _copyAttributes(from:Shape)
    {
        this.attributes = { ...from.attrs() }
    }

    //// CURSOR ////

    getCursor()
    {
        // This method is overloaded on subshape
        console.warn(`Shape::getCursor: **** NOT IMPLEMENTED **** Shape: "${this.type}"`);
    }

    /** Check and fix Shape after operation: can get overloaded in subclasses */
    checkAndFix():AnyShape
    {
        // This is a very generic fixer algoritm
        // OC docs: https://dev.opencascade.org/doc/occt-7.5.0/refman/html/class_shape_fix___shape.html
        // NOTE: this might be very slow: use only when really needed!
        
        try 
        {
            let ocFixer = new this._oc.ShapeFix_Shape_2(this._ocShape);
            ocFixer.Perform( new this._oc.Message_ProgressRange_1() );
            const ocShape = ocFixer.Shape();
            if (ocShape && !ocShape.IsNull())
            {
                // success
                this._ocShape = this._makeSpecificOcShape(ocFixer.Shape(), this.type);
                targetOcForGarbageCollection(this._ocShape); // set new target
            }
        }
        catch(e)
        {
            console.warn(`Shape::checkAndFix: Failed to check and fix Shape of type ${this.type}: ${e}!`);
        }
        finally
        {
            return this;
        }
        
    }

    /** Unify Shapes that are lying on the same plane and can be combined */
    _unifyDomain():AnyShape
    {
        // OC docs: https://dev.opencascade.org/doc/occt-7.4.0/refman/html/class_shape_upgrade___unify_same_domain.html
        let fusor = new this._oc.ShapeUpgrade_UnifySameDomain_2(this._ocShape, true, true, false); // unify edges, unify faces, concat bsplines
        fusor.Build();
        let fusedOcShape = new Shape()._fromOcShape(fusor.Shape()) as AnyShape;
        this._ocShape = fusedOcShape._ocShape;

        return this;
    }



    //// OPERATIONS ON SHAPE AND RELATED OBJECT  ////

    /** For now we don't have a sense of a pivot and thus clear position of an object, we calculate its center 
        We can override this in the individual subclasses. 
        TODO: For example an position of a Wire is probably more intuitive as its start Vertex
    */
    position():Point
    {
        return this.center();
    }


    /** The SceneNode holding this Shape, or null when it is not in a scene. */
    node():SceneNode|null
    {
        return this._node;
    }

    /** Scene membership of this Shape, as shown by every toString(): the node holding it,
     *  or that it is not in the scene at all. Handy to check whether something you expected
     *  to see actually made it into the scene. */
    nodeString():string
    {
        return nodeToString(this._node);
    }

    /** Set color on this Shape */
    @checkInput('ColorInput', 'auto')
    color(value:string|number):this
    {
        this.style.color = value as any;
        return this;
    }

    /** Draw the lines of this Shape dashed */
    dashed(dash:Array<number> = [5,5]):this
    {
        this.style.stroke = { dash };
        return this;
    }

    /** Draw the lines of this Shape unbroken — the counterpart of dashed().
     *  The empty dash pattern is set EXPLICITLY, so it wins in the style cascade: a Shape on a
     *  dashed layer can opt back out without the layer having to change. Named after the
     *  DXF/CAD linetype it exports as (CONTINUOUS). Mirrors meshup's Curve.continuous(). */
    continuous():this
    {
        this.style.stroke = { dash: [] };
        return this;
    }

    /** Set stroke width of lines of Shape */
    @checkInput(Number, 'auto')
    lineWidth(n:number):this
    {
        this.style.stroke = { width: n };
        return this;
    }

    /** Say what this Shape is, for drawings: `stud.addClass('wood')`. See the styler. */
    addClass(...names:Array<string>):this
    {
        this.style.addClass(...names);
        return this;
    }

    removeClass(...names:Array<string>):this
    {
        this.style.removeClass(...names);
        return this;
    }

    /** The classes of this Shape (see addClass) */
    classes():Array<string>
    {
        return this.style.classes;
    }

    hasClass(name:string):boolean
    {
        return this.style.hasClass(name);
    }

    /** This Shape's style resolved against the scene graph: the node's cascaded style is the
     *  base, the Shape's own explicit properties win. Same rule the GLTF exporter applies, so
     *  what you query here is what actually gets exported. */
    _effectiveStyle():Style
    {
        if(!this._node){ return this.style }
        // Merge only what was EXPLICITLY set, at every level. Going through toData() would
        // materialise the kernel defaults (meshup's default colour is red) as if the user had
        // asked for them — which is how untouched brep geometry came out red in SVG exports.
        const cascaded = new Style();
        cascaded.merge(this._node.effectiveStyle().explicitData() as StyleData);
        cascaded.merge(this.style.explicitData() as StyleData);
        return cascaded;
    }

    /** Effective color of this Shape as an integer. Cascades down the scene graph when the
     *  Shape carries none itself, so a color set on a layer applies to everything under it. */
    getColor():number
    {
        const found = this._effectiveStyle()?.color ?? null;

        if(found === null || found === undefined){ return null }
        return isNumeric(found) ? Number(found) : new Color(found as any).toInt();
    }

    /** Effective color as normalized RGBA, for the GLTF/PBR exporters. */
    _getColorRGBA():[number,number,number,number]
    {
        const c = this.getColor();
        if(c === null){ return null }
        const [r,g,b] = new Color(c as any).toRgb();
        return [ r/255, g/255, b/255, this.style?.opacity ?? 1 ];
    }

    /** check if Shape is co-planar and return the normal of the workingplane if so! */
    workPlaneNormal():Vector
    {
        if (this.edges().length < 2 )
        {
            console.warn(`Shape::workPlanNormal:: This Shape has only 1 Edge or less, so it's not possible to determine a workplane!`);
            return null;
        }

        let allEdgesClosed = new Wire().fromEdges(this.edges()).close().edges();

        let prevEdgeVec = allEdgesClosed[0].direction();
        let prevNormal:Vector;
        let normal:Vector;
        for (let i = 1; i < allEdgesClosed.length - 1; i++)
        {
            try { // protect against cross products of same Vectors or zero length Vectors
                
                const nextEdgeVec = allEdgesClosed[i+1].direction();
                
                normal = prevEdgeVec.crossed(nextEdgeVec).normalized().round().abs();

                if(prevNormal && !normal.equals(prevNormal))
                {
                    // immediately when a normal is not the same: quit - there is no clear workplane
                    return null;
                }

                prevNormal = normal;

            }
            catch(e)
            {
                // TODO
            }
        }

        return normal;
    }

    /**
     *   Some operations on a Shape actually produce a different Shape type (for example
     *   Shape.intersections(other)). This swaps this Shape out of the scene and puts the
     *   result in its place, on the same layer.
     *   IMPORTANT: This is still confusing because existing references in script scope are not updated!!
     */
    @checkInput('AnyShapeOrCollection', 'auto')
    replaceShape(newShapes:AnyShapeOrCollection):AnyShapeOrCollection
    {
        // The result is a NEW Shape (OpenCascade rebuilds), where the mesh kernel mutates in
        // place and so keeps its identity for free. Carry what a script sees: the name (so the
        // scene path survives a mirror() or extrude()), style and material.
        const carry = (s:any) =>
        {
            if (!s || s === this) return;
            // the host first: without it the new Shape's faces/edges cannot reach the annotator
            if (s._modeler == null && this._modeler) { s._modeler = this._modeler; }
            if (s._scene == null && this._scene) { s._scene = this._scene; }
            if (s._name === undefined && this._name !== undefined) { s._name = this._name; s._nameInherited = this._nameInherited; }
            if (this._material && !s._material) { s._material = this._material; }
            const style = this.style?.explicitData?.();
            if (style && Object.keys(style).length) { s.style?.merge?.(style); }
        };
        if (isAnyShapeCollection(newShapes)) { (newShapes as AnyShapeCollection).forEach(carry); }
        else { carry(newShapes); }

        replaceInScene(this, newShapes);
        return newShapes;
    }

    /** Take this Shape out of the scene (detaches its SceneNode). No-op when it is not in
     *  one. Mirrors meshup Shape.removeFromScene(): clearing _scene too means a Shape taken
     *  out stays out — a later scene op will not resolve an active layer for it. */
    removeFromScene():this
    {
        this._node?.detach();
        this._node = null;
        this._scene = null;
        return this;
    }

    /** Marks this class as scene/collection-worthy. meshup's ShapeCollection and scene
     *  decorators accept any object answering true here, which is what lets brep Shapes live
     *  in the meshup SceneNode graph. */
    isShapeClass():boolean
    {
        return true;
    }

    /** Mark this Shape as temporary: take it out of the scene and keep it out. The flag is
     *  sticky and propagates to derived Shapes, so helper geometry stays invisible.
     *  addToScene() clears the flag again. */
    tmp():this
    {
        this._suppressScene = true;
        this._isTmp = true;
        return this.removeFromScene();
    }

    isEmpty():boolean
    {
        if (!this._ocShape){ return true };
        return this._ocShape.IsNull();
    }

    _setShapeEnumToClassName()
    {
        // see: http://jcae.sourceforge.net/occjava-doc/index.html?org/jcae/opencascade/jni/TopAbs_ShapeEnum.html
        
        // really initialize the values
        for ( const [ key,value] of Object.entries(this.CLASSNAME_TO_SHAPE_ENUM_STATIC))
        {
            this.CLASSNAME_TO_SHAPE_ENUM[key] = this._oc.TopAbs_ShapeEnum[value];
        }
        Object.entries(this.CLASSNAME_TO_SHAPE_ENUM).forEach(([className, ocShapeEnum]) => this.OC_SHAPE_ENUM_TO_CLASSNAME[ocShapeEnum.value as string] = className); // TS fix
    }

    //// TRANSFORMATION METHODS ////

    /** Convert Shape to Wire (private) */
    _toWire():IWire // Cannot use Wire because it's not initialized
    { 
        let wire:Wire;

        switch(this.type)
        {
            case 'Edge':
                wire = this._toWire();
                break;
            case 'Wire':
                wire = this as any as Wire; // avoid TS errors
                break;
            case 'Face':
                wire = this.wires()[0];
                break;
            default:
                console.warn(`Shape::lofted: Cannot convert to wire this Shape of type ${this.type}`);
        }

        return wire;
    }
    
    /** Try to convert the current Shape to a Wire */
    @sceneAdd
    toWire():IWire // Cannot use Wire because it's not initialized
    {
        return this._toWire() as Wire
    }

    //// COMPUTED PROPERTIES ////

    /**  To have consistent API between Shape and ShapeCollection instances */
    isShape(obj:any):boolean
    {
        return true; 
    }

    /**  To have consistent API between Shape and ShapeCollection instances */
    isShapeCollection():boolean
    {
        return false;
    }

    /* Test if a given object is a single Shape */
    static isShape(obj:any)
    {
        return (!obj) ? false : obj.hasOwnProperty('_ocShape');
    }

    /** Create hash for this Shape: can be used to check if an Shape is the same instance (NOTE: not that is has equal geometry!) */
    _hashcode():string
    {
        return (this._ocShape) ? (this._ocShape.HashCode(2147483647) as number).toString() : null;
    }

    ocGeom():any 
    {
        /** as implemented by subclass */
        return null;
    }
    
    get type(): ShapeType
    {
        // fall back on name of Class: this might not be accurate: but better than nothing
        const t = (this._ocShape) ?
                        this._shapeTypeEnumLookup(this._ocShape.ShapeType().value) :
                        this.constructor.name;
        return t as ShapeType;
    }

    _getShapeTypeFromOcShape(ocShape:any):string // TODO: OC typing
    {
        if(!ocShape.ShapeType)
        {
            console.error(`Shape::_getShapeTypeFromOcShape: Please supply a ocShape!`);
            return null;
        }

        let shapeType:string = this._shapeTypeEnumLookup(ocShape.ShapeType().value) ;
        
        return shapeType;
    }

    /** Returns subType of current Shape: For example Edge::Line
     *  Cached against the OC Shape it was determined for: every operation that changes the
     *  geometry assigns a new _ocShape, which makes the cache stale by itself. Worth it because
     *  the scene asks for it to label every Shape it adopts, and working it out (solidType())
     *  inspects all Faces and Edges. */
    subtype(): string
    {
        const SUBTYPE_METHOD_BY_TYPE = {
            'Edge' : 'edgeType', // methods of specific children of Shape, like Edges, Faces etc.
            'Wire' : 'wireType',
            'Face' : 'faceType',
            'Solid' : 'solidType',
        }

        const shapeType = this.type;
        if (!SUBTYPE_METHOD_BY_TYPE[shapeType])
        {
            console.error(`Shape::subType: Shape of type "${shapeType}" has not subType!`);
            return null;
        }
        else {
            if (this._subtypeCache && this._subtypeCache.ocShape === this._ocShape)
            {
                return this._subtypeCache.subtype;
            }
            const subTypeFunc = this[SUBTYPE_METHOD_BY_TYPE[shapeType]];
            const subtype = (subTypeFunc) ? this[SUBTYPE_METHOD_BY_TYPE[shapeType]]() ?? null : null; // needs to be bounded on Shape
            this._setSubtype(subtype);
            return subtype;
        }
    }

    /** Set the subtype of the current OC Shape, when it is known without working it out:
     *  a primitive knows what it just made */
    _setSubtype(subtype:string|null):this
    {
        this._subtypeCache = { ocShape: this._ocShape, subtype };
        return this;
    }

    //// SPECIAL TYPES ////

    /** If Shape is beam-like */
    beamLike():boolean
    {
        const BEAM_VOLUME_PERC = 0.7;
        const BEAM_SECTION_AREA_MAX = 300*200; // in mm

        if (this.type !== 'Solid')
            return false;

        const obbox = this.obbox() as OBbox;
        const box = obbox.box();
        if(!box) return false;
        const boxLikeCheck = (this.volume() / box.volume() >= BEAM_VOLUME_PERC); 
        if(!boxLikeCheck) return false;

        // Check reasonable section area
        return [obbox.width(), obbox.height(), obbox.depth()]
            .sort((a,b) => a - b)
            .slice(0,2)
            .reduce((agg, val) => agg * val, 1) < BEAM_SECTION_AREA_MAX;

    }

    beamDims():BeamLikeDims
    {
        if(this.beamLike())
        {
            const bbox = this.obbox() as OBbox; // data of obbox() not Shape
            const dimsSorted = [bbox.width(), bbox.height(), bbox.depth()].sort((a,b) => a - b )
            return {
                small : dimsSorted[0],
                mid : dimsSorted[1],
                length : dimsSorted[2],
            } as BeamLikeDims
        }

        return null;
    }

    /** is this Shape 2D */
    is2D():boolean
    {
        return (!this.isEmpty()) // && this.valid() // GC
                ? this.bbox().is2D()
                : false
    }

    /** is this Shape 2D on XY plane (used for SVG export for example) */
    is2DXY():boolean 
    {
        // will be overriden by specific classes if they can be 2D
        console.warn(`Shape::is2DXY(): Shape can not be 2D: "${this.type}"`)
        return false;
    }

    is3D():boolean
    {
        return (!this.isEmpty()) // && this.valid() // GC
        ? this.bbox().is3D()
        : false
    }

    /** Test if a Shape is valid 
     *  NOTE: Since we have garbage collection on the OC Shape a Shape can become invalid 
     *  bacause for some reason the ocShape is deleted, giving a BindingError just using the Shape
     *  So use this method when these errors pop up
    */
    valid(ocShape?:any)
    {
        try {
            ocShape = ocShape || this._ocShape;
          
            if (!ocShape){ return false };
            if (ocShape.IsNull()){ return false };

            const ocChecker = new this._oc.BRepCheck_Analyzer(ocShape, true, false);
            const result = ocChecker.IsValid_2();
            ocChecker.delete();
            return result;
        }
        catch (e)
        {
            return false;
        }
    }

    /** For compatibility with ShapeCollection */
    count():number
    {
        return 1;
    }

    /** Length of a Shape (depending on specific class) */
    length():number 
    {
        // overloaded by appropriate subclasses
        return null;
    }

    /** The top surface area of Shape - for example the area of a Box is the top part */
    area():number
    {
        /* OC docs:
            - https://dev.opencascade.org/doc/refman/html/class_g_prop___g_props.html
            - https://dev.opencascade.org/content/calculate-surface-and-volume-topodsshape
        */
        let ocSystem = new this._oc.GProp_GProps_1();
        this._oc.BRepGProp.SurfaceProperties_1(this._ocShape, ocSystem, false, false);
        return roundToTolerance(ocSystem.Mass()); 
    }

    /** The total surface Area of a Shape - for example the total surface area of Sphere is 4πr2 */
    surface():number
    {
        // overloaded by appropriate subclasses
        // NOTE: this distinction is not made in OC - area() gives all surface
        // - either select specific Faces or remove
        return null;
    }

    /** Calculate the volume of this Shape */ 
    volume():number
    {
        let ocSystem = new this._oc.GProp_GProps_1();
        this._oc.BRepGProp.VolumeProperties_1(this._ocShape, ocSystem, false, false, false);
        return roundToTolerance(ocSystem.Mass()); 
    }

    /** Get all Vertices of this Shape */
    @sceneCarry
    vertices(): AnyShapeCollection
    {
        let vertices = new ShapeCollection();
        let shapeEdges = this.edges();  // test if this Shape has any Edges

        if (shapeEdges.length == 0)
        {
            vertices.add(this._getEntities("Vertex")); // This can result in different starting vertices
        }
        else 
        {
            // !!!! IMPORTANT: have beginning of sequence for vertices() and edges() the same! 
            let vertexPresent = {}; // hash
            shapeEdges.forEach( e =>
            {
                const curEdge = e as Edge;
                // always start with first
                if(vertices.length == 0)
                {
                    let sv = curEdge.start();
                    vertices.add(sv);
                    vertexPresent[sv._hashcode()] = true;
                }

                let vertex = curEdge.end();
                if (!vertexPresent[vertex._hashcode()])
                {
                    vertices.add(vertex);
                    vertexPresent[vertex._hashcode()] = true;
                }
            })
        }

        return vertices;
    }

    /** Get all Edges of this Shape */
    @sceneCarry
    edges(): AnyShapeCollection
    {
        return this._getEntities("Edge");
    }

    /** Turn this Shape into a plain wireframe: all its Edges, no hidden-line removal.
     *  Unlike edges() this REPLACES the Shape in the scene, so `box(100).wireframe()`
     *  shows the wireframe instead of the box. */
    @sceneReplace
    wireframe(): AnyShapeCollection
    {
        const wires = this.edges();
        const from = this.name() ?? this._node?.name;
        if (from) { wires.name(`${from}_wireframe`); }
        return wires;
    }

    /** Get all Wires of this Shape */
    @sceneCarry
    wires():AnyShapeCollection
    {
        // TODO
        return this._getEntities("Wire");
    }

    /** Get all Faces of this Shape */
    @sceneCarry
    faces():AnyShapeCollection
    {
        let faces = this._getEntities("Face");

        return faces;
    }

    /** Get all Shells of this Shape */
    @sceneCarry
    shells():AnyShapeCollection
    {
        return this._getEntities("Shell");
    }

    /** Get all Solids of this Shape */
    @sceneCarry
    solids():AnyShapeCollection
    {
        return this._getEntities("Solid");
    }
 
    /** Calculate and set Bounding Box of Shape  */
    bbox(withAnnotations:boolean=false):Bbox
    {
        // OC docs: https://dev.opencascade.org/doc/refman/html/class_b_rep_bnd_lib.html

        if(this._ocShape)
        {
            let newBbox = new Bbox()._fromShape(this);
            // useTriangulation = false: measure the exact geometry. With `true` OC reads a
            // triangulation when one exists and pads the box by its deflection, so the same
            // line answered [0,100] before an export and [-0.1,100.1] after it (the GLB export
            // meshes every shape). The Recipe adapter and OBbox already
            // measure exactly; this keeps bbox() consistent with them and with the mesh kernel.
            this._oc.BRepBndLib.AddOptimal(this._ocShape, newBbox._ocBbox, false, false); // useTriangulation, useShapeTolerance
            newBbox.updateFromOcBbox();
            
            // NOTE: only Annotations linked to this Shape are included in calculation!
            if(withAnnotations && this.annotations.length > 0)
            {
                const annotationShapes = new ShapeCollection(this.annotations.map(a => a.toShape()) as any);
                newBbox = newBbox.added(annotationShapes.bbox())._fromShape(this)
            }

            return newBbox;
        }
    }

    /** Calculate Orientated Bounding Box of Shape */
    obbox():OBbox|null
    {
        return new OBbox(this);
    }

    /** Calculate center of this Shape */
    center():Point  // TODO: Point output?
    {
        // this gets overloaded in specific Shape type classes
        return null;
    }

    /** Get max Point coordinate of Bbox of this Shape */
    max():Point
    {
        return this.bbox().max()
    }

    /** Get min Point of Bbox of this Shape */
    min():Point
    {
        return this.bbox().min()
    }


    //// BASIC OPERATIONS ////

    /** Round geometry to globally set (in OC) tolerance */
    round():Shape
    {
        /* docs:
            - https://dev.opencascade.org/doc/refman/html/class_shape_fix___shape_tolerance.html
            - https://dev.opencascade.org/doc/refman/html/class_shape_fix___shape.html
            - https://opencascade.blogspot.com/2009/02/topology-and-geometry-in-open-cascade_09.html
            - https://dev.opencascade.org/content/shape-tolerance
            
        */
        try
        {
            let ocShapeFix = new this._oc.ShapeFix_Shape_2(this._ocShape);
            ocShapeFix.SetPrecision(this._oc.SHAPE_TOLERANCE);
            ocShapeFix.Perform(new this._oc.Message_ProgressRange_1());
            this._ocShape = this._makeSpecificOcShape(ocShapeFix.Shape());
            return this;
        }
        catch(e)
        {
            console.warn(`Shape.round(): Failed rounding this Shape. Returned original!`);
            return this;
        }
        
    }

    /** Copy the Shape and add it to the Scene (private) */
    _copy(): this
    {
        return this.copy(false);
    }

    /** Copy the Shape and add it to the Scene */
    copy(addToScene:boolean=true):this
    {
        // OC docs: https://dev.opencascade.org/doc/refman/html/class_b_rep_builder_a_p_i___copy.html
        // Copying does take 10-15ms for even simple geometries like Boxes!
        const ocBuilderCopy = new this._oc.BRepBuilderAPI_Copy_1();
        ocBuilderCopy.Perform(this._ocShape, true, false); // TopoDS_Shape &S, copyGeom=Standard_True, copyMesh=Standard_False
        const newShape = new Shape()._fromOcShape(ocBuilderCopy.Shape()) as this;
        
        newShape._copyAttributes(this);
        newShape._inheritSid(this);

        // Carry the scene context, exactly like meshup Shape.copy(): the copy belongs to the
        // same modeler/scene and inherits material and (inherited) name, so the host auto-namer
        // may still rename it after the variable it lands in.
        // NOTE: Don't take over the parent
        newShape._modeler = this._modeler;
        newShape._scene = this._node?.root() ?? this._scene;
        newShape._material = this._material;
        newShape._product = this._product;
        newShape._name = this._name;
        newShape._nameInherited = true;

        if(this._suppressScene)
        {
            newShape._suppressScene = true; // temp-ness is transitive
        }
        else if(addToScene)
        {
            const layer = activeLayerOf(this);
            if(layer){ (layer as any).addShape(newShape) }
        }

        ocBuilderCopy.delete(); // clean up

        return newShape;
    }

    /** Return clone of this Shape */
    clone():AnyShape
    {
        const newShape = this.copy();
        newShape._cloned = { from: this, transformations: [] }
        return newShape;
    }

    isClone():boolean
    {
        return !!this._cloned
    }

    /** Remove cloning properties */
    cancelCloning()
    {
        console.warn(`Shape::cancelCloning(): Cancelled cloning due to unsupported transformation.`)
        this._cloned = undefined;
    }

    clonedFrom():AnyShape
    {
        return this?._cloned?.from
    }

    /** Move Shape to a position by offsetting all Geometry with a Vector */
    // This is a good candidate for variable class return
    @checkInput('PointLike','Vector') // this automatically transforms Types
    move(vector:PointLike, ...args):this // also allows flattened input move(10,20,30)
    {
        this._ocShape.Move( (vector as Vector)._toOcLocation(), true );

        if (this._updateFromOcShape)
        { 
            // For example in Vertex: Needed to get data from OC into class properties
            this._updateFromOcShape();
        } 
        
        if (this.type == 'Wire')
        {
            // checking is important: Wires for example will have Edges unordered
            // !!!! checking takes a lot time (10-15ms), don't use it for simple operations like move
            this.checkAndFix(); 
        }

        // bring annotation along
        this._updateAnnotations();
        
        return this;
    }

    /** Aliass for move along x-direction */
    @checkInput(Number, 'auto')
    moveX(distance:number):this
    {
        this.move(distance)
        return this;
    }

    /** Aliass for move along x-direction */
    @checkInput(Number, 'auto')
    moveY(distance:number):this
    {
        this.move(0,distance,0)
        return this;
    }

    /** Aliass for move along x-direction */
    @checkInput(Number, 'auto')
    moveZ(distance:number):this
    {
        this.move(0,0,distance)
        return this;
    }


    /** Move Shape to a specific location using the pivot as center */
    @checkInput('PointLike','Vector')
    moveTo(to:PointLike, ...args):this
    {
        let moveVec = (to as Vector).subtracted(this.center());
        this.move(moveVec);
        return this;
    }

    /** Move this Shape along `direction` until it touches `other`, or stops `gap` short of it: on
     *  the true shapes, so a part meets a tilted board where the board is. The same contract as
     *  the mesh kernel's moveUntil() (one shared implementation, in meshup): `direction` is a
     *  vector or 'up', 'down', 'left', 'right', 'front' (-y), 'back' (+y); it throws when moving
     *  that way never touches `other`; a shape that already touches stays where it is. */
    moveUntil(other:AnyShapeOrCollection, direction:string|PointLike, gap:number=0):this
    {
        const dir = (typeof direction === 'string') ? direction : new Point(direction).toArray() as [number, number, number];
        moveUntilTouching(this as any, other as any, dir, gap, () => this.distance(other), `${this.type}.moveUntil()`);
        return this;
    }

    /** Move Shape to specific x coordinate while keeping the other coords the same */
    @checkInput([['Number', 0], ['Alignment', 'center']],['auto', 'auto'])
    moveToX(x:number, pivot?:Alignment):this
    {
        const pivotPoint = (isPointLike(pivot)) ? new Point(pivot) : this.pointAtAlignment(pivot);
        this.move(x - pivotPoint.x );
        return this;
    }

    /** Move Shape to specific y coordinate while keeping the other coords the same */
    @checkInput([['Number', 0], ['Alignment', 'center']],['auto', 'auto'])
    moveToY(y:number, pivot?:Alignment):this
    {
        const pivotPoint = (isPointLike(pivot)) ? new Point(pivot) : this.pointAtAlignment(pivot);
        this.moveY(y - pivotPoint.y );
        return this;
    }

    /** Move Shape to specific z coordinate while keeping the other coords the same */
    @checkInput([['Number', 0], ['Alignment', 'center']],['auto', 'auto'])
    moveToZ(z:number, pivot?:Alignment):this
    {
        const pivotPoint = (isPointLike(pivot)) ? new Point(pivot) : this.pointAtAlignment(pivot);
        this.moveZ(z - pivotPoint.z );
        return this;
    }

    /** Alias for moveToX/Y/Z() */
    @checkInput(['MainAxis', Number], ['auto','auto'])
    moveToAxisCoord(axis:MainAxis, coord:number)
    {
        return this[`moveTo${axis.toUpperCase()}`](coord);
    }

    /** Move copy of the Shape to a Point in space */
    @checkInput('PointLike','Vector')
    movedTo(to:PointLike, ...args):this
    {
        let moveVec = (to as Vector).subtracted(this.center()); // auto convert to Vector
        let newShape = this.copy().move(moveVec);
        return newShape;
    }

    /** Center Shape so that the center of the Shape is at the origin */
    moveToOrigin():this
    {
        return this.moveTo(0,0,0);
    }

    /** Resize Shape with a given factor 
        TODO: different scaling factors per axis? scale(0.5,1,2)
    */
    @checkInput([[Number,SHAPE_SCALE_DEFAULT_FACTOR], ['PointLike', null]],[Number, 'Point'])
    scale(factor?:number, pivot?:PointLike):this
    {
        /* OC docs: 
            - gp_Trsf https://dev.opencascade.org/doc/occt-7.5.0/refman/html/classgp___trsf.html
            - BRepBuilderAPI_Transform: https://dev.opencascade.org/doc/occt-7.5.0/refman/html/class_b_rep_builder_a_p_i___transform.html
        */
        let ocTransform = new this._oc.gp_Trsf_1();
        pivot = pivot as Point || this.center();
        ocTransform.SetScale(pivot._toOcPoint(), factor);
        let ocBuilder = new this._oc.BRepBuilderAPI_Transform_2(this._ocShape, ocTransform, true);
        // The transform hands back a bare TopoDS_Shape; cast it down to TopoDS_Edge/Wire/… the
        // way _fromOcShape() does, or the next curve-specific call (edgeType(), extend()) throws.
        // move() and rotate() never hit this: they apply a Location and keep the type.
        const typed = new Shape()._fromOcShape(ocBuilder.Shape()) as AnyShape;
        this._ocShape = typed._ocShape;
        this._updateFromOcShape(); // Vertex syncs its coordinates from the shape
        return this;
    }

    /** Same as scale but returning a copy of Shape */
    @checkInput([[Number,SHAPE_SCALE_DEFAULT_FACTOR], ['PointLike', null]],[Number, 'Point'])
    _scaled(factor?:number, pivot?:PointLike):this
    {
        return this._copy().scale(factor,pivot);
    }

    ////@addResultShapesToScene
    @checkInput([[Number,SHAPE_SCALE_DEFAULT_FACTOR], ['PointLike', null]],[Number, 'Point'])
    @sceneAdd
    scaled(factor?:number, pivot?:PointLike):this
    {
        return this._scaled(factor, pivot);
    }

    /** 
     *   Rotation around X,Y,Z axis with a given pivot (default: center) 
     *   NOTE: because the order of these rotations if very important we don't call it just rotate. 
     *   Use rotateX, rotateY and rotateZ to rotate around the main axis
     */
    @checkInput([ [Number,0],[Number,0], [Number,0], ['Pivot', 'center']], [Number,Number,Number,'auto']) // IMPORTANT: not able to directly convert Pivot to Vector because pivot needs current Shape (can that be accessed in decorator?)
    rotateEuler(degX:number, degY?:number, degZ?:number, pivot?:Pivot):this
    {
        // Due to our algoritm in Vector.rotationTo we work with YZX Euler angles, so we apply the rotations in this order.
        return this.rotateY(degY, pivot).rotateZ(degZ,pivot).rotateX(degX,pivot);
    }

    /** Same as rotateEuler but makes a copy */
    @checkInput([ [Number,0],[Number,0], [Number,0], ['Pivot', 'center']], [Number,Number,Number,'auto']) 
    rotatedEuler(degX:number, degY:number = 0, degZ:number = 0, pivot:Pivot):this
    {
        return this.copy().rotateEuler(degX, degY, degZ, pivot);
    }

    /** 
     *   Rotate sequencely around the x,y and z axis.
     *   !!!! IMPORTANT: this is not the same as supplying the independant angles around the axis!
     */
    @checkInput('PointLike', 'Vector')
    rotate(r:PointLike, ...args) // allows flattened notation rotate(180,0,-90)
    {
        r = r as Vector; // automatically converted to Vector
        return this.rotateX(r.x).rotateY(r.y).rotateZ(r.z);
    }

    /** Rotate this Shape around the x-axis with a given angle and pivot (default: center) */
    @checkInput([Number,['Pivot','center']], [Number, 'auto'])
    rotateX(deg:number, pivot?:Pivot):this
    {
        return this.rotateAround(deg, [1,0,0], pivot);
    }

    /** Rotate this Shape around the y-axis with a given angle and pivot (default: center) */
    @checkInput([Number,['Pivot','center']], [Number, 'auto'])
    rotateY(deg:number, pivot?:Pivot):this
    {
        return this.rotateAround(deg, [0,1,0], pivot);
    }

    /** Rotate this Shape around the y-axis with a given angle and pivot (default: center) */
    @checkInput([Number,['Pivot','center']], [Number, 'auto'])
    rotateZ(deg:number, pivot?:Pivot):this
    {
        return this.rotateAround(deg, [0,0,1], pivot);
    }

      /** Rotates a Shape a given angle in degrees along a axis (default: Z) */
    @checkInput([Number,['PointLike',[0,0,1]],['Pivot','center'] ], [Number, Vector, 'auto'])
    rotateAround(angle:number, axis?:PointLike, pivot?:Pivot):this
    {
        /* !!!! IMPORTANT: OC uses righthand rotation from given Vector 

            - Rotating around x-axis in positive direction is from Y to Z axis
            - Rotating around y-axis in positive direction goes from Z to X (counterintuitive!)
            - Rotation around z-axis is from X to Y axis
        */

        /* OC docs:
            - gp_Trsf - https://dev.opencascade.org/doc/refman/html/classgp___trsf.html
            - gp_Pnt - https://dev.opencascade.org/doc/refman/html/classgp___pnt.html
            - gp_Vec - https://dev.opencascade.org/doc/refman/html/classgp___vec.html
            - gp_Dir - https://dev.opencascade.org/doc/refman/html/classgp___dir.html
            - gp_Ax1 - https://dev.opencascade.org/doc/refman/html/classgp___ax1.html
            - TopLoc_Location - https://dev.opencascade.org/doc/refman/html/class_top_loc___location.html
        */  

        let pivotVec:Vector;
        let axisVec = axis as Vector; // automatically converted

        if (typeof pivot === 'string' || pivot == null)
        {
            pivotVec = this.pointAtAlignment(pivot as string).toVector();
        }
        else {
            pivotVec = new Vector(pivot);
        }
    
        let ocTransformation = new this._oc.gp_Trsf_1();
        ocTransformation.SetRotation_1( 
                new this._oc.gp_Ax1_2(
                    pivotVec._toOcPoint(),
                    axisVec._toOcDir()
                ),
                toRad(angle)
                );
        let ocRotation = new this._oc.TopLoc_Location_2(ocTransformation);

        this._ocShape.Move(ocRotation, true);
        this._subtypeCache = null; // rotated in place: a Box is only one when axis-aligned
        this._updateFromOcShape(); // needed for certain classes like Vertex to update class properties
        
        this._updateAnnotations(); // bring annotation along

        return this;
    }

    /** Rotate this Shape by a quaternion around an optional pivot (default: center) */
    rotateQuaternion(
        wOrQuaternion:number|{ w:number, x:number, y:number, z:number },
        xOrPivot?:number|Pivot,
        y?:number,
        z?:number,
        pivot?:Pivot
    ):this
    {
        const quaternion = typeof wOrQuaternion === 'object'
            ? {
                w: wOrQuaternion.w,
                x: wOrQuaternion.x,
                y: wOrQuaternion.y,
                z: wOrQuaternion.z,
            }
            : {
                w: wOrQuaternion,
                x: xOrPivot as number,
                y: y ?? 0,
                z: z ?? 0,
            };

        if (![quaternion.w, quaternion.x, quaternion.y, quaternion.z].every(value => isNumeric(value)))
        {
            throw new Error('Shape.rotateQuaternion(): expected quaternion components as numbers.');
        }

        const resolvedPivot = typeof wOrQuaternion === 'object'
            ? xOrPivot as Pivot
            : pivot;

        let pivotVec:Vector;

        if (typeof resolvedPivot === 'string' || resolvedPivot == null)
        {
            pivotVec = this.pointAtAlignment(resolvedPivot as string).toVector();
        }
        else
        {
            pivotVec = new Vector(resolvedPivot);
        }

        const ocQuaternion = new this._oc.gp_Quaternion_2(
            quaternion.x,
            quaternion.y,
            quaternion.z,
            quaternion.w
        ).Normalized();

        const ocTransformation = new this._oc.gp_Trsf_1();
        ocTransformation.SetRotation_2(ocQuaternion);

        this.move(pivotVec.reversed());

        const ocRotation = new this._oc.TopLoc_Location_2(ocTransformation);
        this._ocShape.Move(ocRotation, true);
        this._subtypeCache = null; // rotated in place, see subtype()

        this.move(pivotVec);
        this._updateFromOcShape();
        this._updateAnnotations();

        return this;
    }

    /** Rotate Shape so that its orientated bounding box is aligned with the axes */
    rotateToAxesOBbox():this
    { 
        // First rotate such the z-axis of OBbox aligns with global z-axis
        this.rotateVecToVec(this.obbox().zDir(), [0,0,1], this.center());
        // Then rotate to align x-axes
        this.rotateVecToVec(this.obbox().xDir(), [1,0,0], this.center());

        return this;
    }


    /** Rotate Shape to make normal of largest Face parallel to Z axis */
    rotateToAlignLargestFaceToZ():this
    {
        const largestFace = this.faces().sort((a,b) => b.area() - a.area()).first() as Face;
        if(!largestFace) return this;
        this.rotateVecToVec(largestFace.normal(), [0,0,1], this.center());
        return this;
    }

    /** Try to align Shape with x (horizontal) or y axis (vertical) as much as possible */
    @checkInput([['OrientationXY', 'vertical']], ['auto'])
    rotateToOrtho(o?:OrientationXY)
    {
        /* We determine the primary axis of a Shape by different methods:
            - using the largest dimension of bbox first, but might not result in best alignment to XY
            - based on direction of edges. The primary edge direction is most numerous (and largest), 
                secondary perpendicular to that (TODO)
        */

        this.rotateToAxesOBbox(); // Align Shape so Obbox is somewhat flat on XY plane
        this.rotateToAlignLargestFaceToZ(); // To make sure the largest Face is parallel to XY plane

        const PRIMARY_EDGE_SCORE = (e) => e.count * e.maxLength; // Simple score for now 

        const edgesCountByDir = (this.edges()
                                    // IMPORTANT: For what Edge types this actually makes sense. Sometimes Line Edges get corrupted to BSplineCurve
                                    // so let's be careful filtering here
                                    .toArray() as Array<Edge>)
                                    .map(e => {
            return {
                edge: e, length: e.length(),  dir: e.direction(true).abs().toArray().toString() // NOTE: direction as string to aggregate
            }
        })
        .reduce((acc,curEdge) => {
            acc[curEdge.dir] = { 
                dir: curEdge.dir, 
                maxLength : (acc[curEdge.dir]) ? acc[curEdge.dir].maxLength = (acc[curEdge.dir].maxLength < acc[curEdge.dir].length) ? acc[curEdge.dir].length : acc[curEdge.dir].maxLength : curEdge.length, 
                count: (!acc[curEdge.dir]) ? 1 : acc[curEdge.dir].count += 1 }
            return acc    
        }, {})
        
        const edgesSorted = Object.values(edgesCountByDir).sort(
            (e1,e2) => PRIMARY_EDGE_SCORE(e2) - PRIMARY_EDGE_SCORE(e1)); // primary sort: count, secondary: length

        const primaryDir = new Vector((edgesSorted[0] as any).dir.split(','));

        this.rotateVecToVec((o === 'horizontal') ? [1,0,0] : [0,1,0], primaryDir, this.center());

    
        return this;
    }

    /** Rotate Shape to align as much as possible to axis
        Alias for rotateToOrtho */
    autoRotate():this
    {
        return this.rotateToOrtho();
    }

    /** Rotate Shape to place flat on XY plane. Keeps x,y position */
    @checkInput([['OrientationXY', 'vertical']], ['auto'])
    rotateToLayFlat(o?:OrientationXY):this
    {
        this.rotateToOrtho(o); // NOTE: already starts with rotateToAxesOBbox(). Doing that twice can tilt the Shape again
        this.moveToZ(0, 'bottom'); // rest on the XY plane, not straddle it

        return this;
    }

    /** Lay this Shape flat on the XY plane, the mesh kernel's way (meshup Polygon/Mesh.layflat):
     *  turn the normal of its (largest planar) face onto +z along the SHORTEST arc — so the
     *  in-plane orientation is left alone, nothing is squared up to the axes — then drop it onto
     *  z = 0. rotateToLayFlat() is the older brep variant that also aligns to the axes. */
    layflat():this
    {
        const n = this._layflatNormal();
        if (n)
        {
            const up = new Vector(0, 0, 1);
            const dot = n.normalized().dot(up);
            if (dot < 1 - 1e-6)
            {
                // facing straight down has no unique shortest arc: turn it over around x
                const q = (dot <= -1 + 1e-6) ? { x: 1, y: 0, z: 0, w: 0 } : n.normalized().rotationBetween(up);
                // about the centre of mass, as meshup turns about Mesh.center(): for a flat face
                // that is its area centroid, not the middle of its uv range
                const pivot = (this.type === 'Face') ? (this as any)._areaCentroid() : this.center();
                this.rotateQuaternion(q, pivot);
            }
        }
        const minZ = this.bbox().minZ();
        if (Math.abs(minZ) > 1e-9) { this.move(0, 0, -minZ); }
        return this;
    }

    /** The normal to lay flat by: a Face's own; for anything else the largest planar face's. */
    _layflatNormal():Vector|null
    {
        if (this.type === 'Face') { return (this as any).normal?.() ?? null; }
        const faces = (this.faces()?.toArray() ?? []).filter((f:any) => f.isPlanar?.());
        if (!faces.length) { return null; }
        const largest:any = faces.reduce((a:any, b:any) => (b.area() > a.area() ? b : a));
        return largest.normal();
    }

    fillet(radius?: number, at?: any): this
    {
        console.warn(`Shape::fillet(): Not implemented for type ${this.type}`);
        return this;
    }

    chamfer(radius?: number, at?: any): this
    {
        console.warn(`Shape::chamfer(): Not implemented for type ${this.type}`);
        return this;
    }

    /** Check if a Solid Shape can be seen as a simple extrusion and return the base Face */
    _extrudedFace(side:SideZ='bottom'):Face|null
    {
        if(!this.is3D())
        { 
            console.warn(`Shape::_extrudedFace(): Shape is not 3D. Returned original`);
            return null;
        }

        // An extrusion can be detected by 2 Faces with same normal and size (use area for now, not width and height)
        // If multiple (for example in a box shape) we pick the largest faces
        
        const facesData = this.faces()
        .toArray()
        .filter(f => (f as Face).isPlanar()) // only planar Faces are supported for now
        .map( f => {
            const face = f as Face;
            const area = Math.round(face.area()); // round for some tolerance
            const normal = face.normal().round();
            return { 
                    id: `${normal.abs()}-${area}`,
                    face: f,
                    normal: normal,
                    area:  area  
                }
        });

        const facesById = facesData.reduce((acc,curFaceData) => {
            if(!acc[curFaceData.id]) 
            {
                acc[curFaceData.id] = { 
                    count: 1,
                    faces: [curFaceData.face],
                    area: curFaceData.area } // pass area to, so we can sort on it later
            }
            else {
                // update
                acc[curFaceData.id].faces.push(curFaceData.face);
                acc[curFaceData.id].count +=1;
            }
            return acc
        }, {})

        const faceGroups = Object.values(facesById)
            .filter(fid => (fid as any).count > 1)
            .sort((fg1,fg2) => {
                const c1 = (fg1 as any).count;
                const c2 = (fg2 as any).count;
                return (c1 !== c2) 
                    ?   c2 - c1 
                    : (fg2 as any).area - (fg1 as any).area
            })

        if(faceGroups.length === 0)
        {
            console.warn(`Shape::_extrudedFace(): Could not find a extrusion Face! Returned null`)
            return null;
        }
        // Get bottom or top Face
        side = (['top','bottom'].includes(side)) ? side : 'bottom'
        const selectedExtrudedFace = (faceGroups[0] as any).faces.sort( (f1,f2) => f1.center().z - f2.center().z)[(side === 'top') ? 1 : 0];

        return selectedExtrudedFace._copy() as Face;
    }

    /** Flatten a Shape onto a coordinate plane: keep the Faces whose normal is parallel to
     *  `axis`, collapse them onto the plane through the origin perpendicular to that axis
     *  and drop the doubles that creates. Mirrors meshup's Mesh.flatten(): flattening a Box
     *  along 'z' selects its top and bottom Face, which land on the same rectangle, so only
     *  one is kept.
     *
     *  @param axis - axis to collapse along ('x'|'y'|'z', default 'z' - onto the XY plane)
     *  @returns a single Face, or a ShapeCollection of Faces when the Shape flattens onto
     *      more than one distinct outline. Null when no Face aligns with the axis.
    */
    @checkInput([['MainAxis','z']], ['auto'])
    _flattened(axis?:MainAxis):AnyShapeOrCollection
    {
        const FACE_NORMAL_AXIS_ANGLE_MAX = 1;

        const faces = this.faces().toArray() as Array<Face>;

        if(faces.length === 0)
        {
            console.warn(`Shape::_flattened(): Cannot flatten a ${this.type}: it has no Faces. Returned copy of original`);
            return this._copy();
        }

        const axisVec = this._axisAndPlanesToVector(axis);

        const flatFaces = faces
            .filter(f => 
            {
                const a1 = Math.abs(f.normal().angle(axisVec));
                const a2 = Math.abs(f.normal().angle(axisVec.reversed()));
                return ( a1 <= FACE_NORMAL_AXIS_ANGLE_MAX || a2 <= FACE_NORMAL_AXIS_ANGLE_MAX)
            })
            .map(f => 
            {
                // A Face whose normal is parallel to the axis sits at a constant coordinate
                // along it, so moving it to zero along that axis IS the projection.
                const c = f.center();
                return (f._copy() as Face).move(
                    (axis === 'x') ? -c.x : 0,
                    (axis === 'y') ? -c.y : 0,
                    (axis === 'z') ? -c.z : 0) as Face;
            });

        if (flatFaces.length === 0) 
        {
            console.warn(`Shape::_flattened(): We cannot find a Face aligned with axis "${axis}" to flatten to. Returned null.`)
            return null;
        }

        // Faces that were apart along the axis now lie on top of each other: keep the first
        // per vertex set. The key is sorted, so it does not depend on where a Face starts or
        // which way round it is wound.
        const seen = new Set<string>();
        const uniqueFaces = flatFaces.filter(f => 
        {
            const key = f._flatKey();
            if(seen.has(key)){ return false };
            seen.add(key);
            return true;
        })

        return (uniqueFaces.length === 1) ? uniqueFaces[0] : new ShapeCollection(uniqueFaces);
    }

    /** Order- and winding-independent key for this Shape's geometry, used by _flattened()
     *  and ShapeCollection.flatten() to filter out Shapes that flattened onto each other. */
    _flatKey(decimals:number = 3):string
    {
        return (this.vertices().toArray() as Array<Vertex>)
            .map(v => [v.x, v.y, v.z].map(c => (roundToTolerance(c, decimals) + 0).toFixed(decimals)).join(','))
            .sort()
            .join('|');
    }

    /** 
     *   Move, rotate and (later) scale a Shape based on given points on the Shape and destination points
     *   NOTE: you need two points for 2D alignment, 3 points for 3D alignment with rotation
     *   TODO: Add scaling
     */
    // TODO: @inputCheck - but its a bit tricky with the Alignment strings
    alignByPoints(fromPoints:Array<Vector|Vertex|Point|Array<number>|string>, toPoints:Array<Vector|Vertex|Point|Array<number>>):this
    {
        // TODO: test if we can align - we have/can get 3 vertices?

        if (!(fromPoints instanceof Array) || !(toPoints instanceof Array))
        {
            console.error(`Shape::alignByPoints: Please supply Array of PointLikes`)
            return this;
        }

        let fp1 = (typeof fromPoints[0] == 'string') ? this.pointAtAlignment(fromPoints[0]) : (fromPoints[0]) ? new Vector().fromAll(fromPoints[0]) : null;
        let fp2 = (typeof fromPoints[1] == 'string') ? this.pointAtAlignment(fromPoints[1]) : (fromPoints[1]) ? new Vector().fromAll(fromPoints[1]) : null;  // can be null
        let fp3 = (typeof fromPoints[2] == 'string') ? this.pointAtAlignment(fromPoints[2]) : (fromPoints[2]) ? new Vector().fromAll(fromPoints[2]) : null; // can be null

        let tp1 = (toPoints[0]) ? new Vector().fromAll(toPoints[0]) : null;
        let tp2 = (toPoints[1]) ? new Vector().fromAll(toPoints[1]) : null; 
        let tp3 = (toPoints[2]) ? new Vector().fromAll(toPoints[2]) : null; 

        if(!fp1 && !fp1)
        {
            console.error(`Shape::alignByPoints: Please supply at least a destination and target Point! Shape unchanged!`);
            return this;
        }

        // keep track of operations (mainly for last step)
        let gizmo = (fp2 && tp2 && fp3 && tp3) ? new Face().fromVertices([fp1,fp2,fp3]) : null;
        
        // move shape from point to target point
        let moveVec = tp1.subtracted(fp1);
        this.move(moveVec);
        // update gizmo if 3D
        if (gizmo) gizmo.move(moveVec);

        // rotate using first and second points ( if any )
        if (fp2 && tp2)
        {
            let fv = fp2.toVector().subtracted(fp1);
            let tv = tp2.toVector().subtracted(tp1);

            this.rotateVecToVec(fv,tv,tp1);
            if (gizmo) gizmo.rotateVecToVec(fv, tv, tp1);
        }

        // With 2x2 points we can never really align Solids in 3D (only in 2D on a given workplane )- a third set is needed
        // !!!! STILL A BUG HERE !!!! - skip previous steps and directly align to normals?
        if (fp3 && tp3)
        {
            // in the previous steps we aligned the two Vectors (fv and tv): we now need to align [fp2,fp3] with [tp2, tp3] ...
            // NOTE1: previous step might change orientation of original Shape so we transform the gizmo with it and get the last Vector from that
            // NOTE2: We need to have the difference in the normals between the gizmo and the 'target Face'

            let gn = gizmo.normal();
            let tn = new Face().fromVertices([tp1,tp2,tp3]).normal();
            let rv = tp2.subtracted(tp1);  // by rotating around [fp1,fp2] (or [tp2, tp3])

            let angle = gn.angleRef(tn, rv.reverse()); // angleRef works right-handed - we need to make this left-handed
            this.rotateAround(angle, rv, tp1); // rotatingAround is left-handed
        }

        return this;
    }   

    /** Same as alignByPoint but returns a copy and does not affect original */
    alignedByPoints(fromPoints:Array<Vector|Vertex|Point|Array<number>>, toPoints:Array<Vector|Vertex|Point|Array<number>>):this
    {
        return this.copy().alignByPoints(fromPoints, toPoints)
    }

    /** Rotate this Shape by a Quaternion made by two Vectors */
    @checkInput(['PointLike', 'PointLike', ['PointLike',[0,0,0]]], ['Vector', 'Vector', 'Vector']) // auto convert
    rotateVecToVec(from:PointLike, to:PointLike, pivot?:PointLike):this
    {
        const fromVec= from as Vector; // auto converted
        const toVec = to as Vector; 

        if (fromVec.equals(toVec)){ return this; }; // Don't need to rotate

        const pivotVec = pivot as Vector;

        const ocQuaternion = new this._oc.gp_Quaternion_3(fromVec._ocVector, toVec._ocVector).Normalized();

        const ocTransformation = new this._oc.gp_Trsf_1();
        ocTransformation.SetRotation_2( ocQuaternion ); // Rotation is done around the origin - so we need to first move the Shape from pivot to origin

        this.move(pivotVec.reversed());
        // Then rotate
        let ocRotation = new this._oc.TopLoc_Location_2(ocTransformation); 
        this._ocShape.Move(ocRotation, true); // Apply the Quaternion rotation around origin
        this._subtypeCache = null; // rotated in place, see subtype()
        // and move back
        this.move(pivotVec);

        return this;
    }

    /** 
     *   Mirror Shape
     *   @param planeNormal The normal of the Mirror plane (not direction of orthogonal plane) 
     *   !!!! different from Vector.mirror()
     *   origin: Origin of mirror plane
     */
    @checkInput([ ['PointLike', [0,0,0]], ['PointLike', 'x']], ['Vector', 'Vector']) // the default mirror plane is the YZ plane with normal +X-axis at [0,0,0]
    _mirrored(origin?:PointLike, normal?:PointLike):this
    {
        /* OC docs:
            - gp_Trsf https://dev.opencascade.org/doc/refman/html/classgp___trsf.html
            - BRepBuilderAPI_Transform: https://dev.opencascade.org/doc/refman/html/class_b_rep_builder_a_p_i___transform.html#a36c59897770510a452e6200e2d714399
        */
        
        let mirrorPlaneNormal = (normal as Vector).normalize(); // auto converted
        let mirrorPlaneOrigin = (origin as Vector);

        let ocMirrorTransform = new this._oc.gp_Trsf_1();
        let ocMirrorPlaneNormal = mirrorPlaneNormal._toOcDir();
        let ocMirrorOrigin = mirrorPlaneOrigin._toOcPoint();

        ocMirrorTransform.SetMirror_3( new this._oc.gp_Ax2_3(ocMirrorOrigin, ocMirrorPlaneNormal));

        const newShape = new Shape()._fromOcShape(new this._oc.BRepBuilderAPI_Transform_2(this._ocShape, ocMirrorTransform, true).Shape()) as AnyShape; // cast needed
        
        newShape._copyAttributes(this); // copy attributes over

        return newShape as this;
    }

    
    /** Mirror Shape at x coordinate (YZ plane) 
     *  NOTE: this changed: check scripts!
    */
    @checkInput([[Number,null]], 'auto')
    mirrorX(x?:number):this
    {
        const mirroredShape = this._mirroredX(x); 
        // Mirroring always remains the same Shape type: just update _ocShape
        this._ocShape = mirroredShape._ocShape;
        this.cancelCloning(); // BUG with cloning and mirror
        return this;
    }

    /** Create mirrored copy at x coordinate (YZ plane) */
    @checkInput([[Number,null]], 'auto')
    _mirroredX(x?:number):this
    {
        return this._mirrored( (x !== null) ? [x,0,0] : this.center(), [1,0,0]);
    }

    //@addResultShapesToScene
    @checkInput([[Number,null]], 'auto')
    @sceneAdd
    mirroredX(x?:number):this
    {
        return this._mirroredX(x);
    }
    
    /** Mirror Shape at y coordinate (XZ plane) */
    @checkInput([[Number,null]], 'auto')
    mirrorY(y?:number):this
    {
        const mirroredShape = this._mirroredY(y); 
        // Mirroring always remains the same Shape type: just update _ocShape
        this._ocShape = mirroredShape._ocShape;
        this.cancelCloning(); // BUG with cloning and mirror

        return this;
    }

    /** Mirror Copy of Shape at y coordinate (XZ plane) */
    @checkInput([[Number,null]], 'auto')
    _mirroredY(y?:number):this
    {
        return this._mirrored( (y !== null) ? [0,y,0] : this.center(), [0,1,0]);
    }

    //@addResultShapesToScene
    @checkInput([[Number,null]], 'auto')
    @sceneAdd
    mirroredY(y?:number):this
    {
        return this._mirroredY(y);
    }

    /** Mirror Shape in Z axis with its center at shape pivot or given z-coordinate */
    @checkInput([[Number,null]], 'auto')
    mirrorZ(z?:number):this
    {
        const mirroredShape = this._mirroredZ(z); 
        // Mirroring always remains the same Shape type: just update _ocShape
        this._ocShape = mirroredShape._ocShape;
        this.cancelCloning(); // BUG with cloning and mirror
        return this;
    }

    /** Create mirror copy of Shape in Z axis with its center at shape pivot or given z-coordinate */
    @checkInput([[Number,null]], 'auto')
    _mirroredZ(z?:number):this
    {
        return this._mirrored((z !== null) ? [0,0,z] : this.center(), [0,0,1]);
    }

    /** Create mirrored copy relative to XY plane with its center as pivot and add to Scene */
    //@addResultShapesToScene
    @checkInput([[Number,null]], 'auto')
    @sceneAdd
    mirroredZ(z?:number):this
    {
        return this._mirroredZ(z);
    }

    //// MODELLING OPERATIONS ////

    @checkInput([ [Number, SHAPE_EXTRUDE_DEFAULT_AMOUNT], ['PointLike', null ]], [Number, 'Vector'])
    extrude(amount?:number, direction?:PointLike):IEdge|Face|Shell|ISolid
    {
       const newShape = this._extruded(amount, direction); // auto converted to Vector
       this.replaceShape(newShape as AnyShapeOrCollection);
       return newShape; // return the new Shape, not the original!
    }

    /** 
     *   Generic Shape extrude: basically meaning pulling a shape along a Vector for a distance to create a new Shape with higher dimensions
     *   For example: Extrude a straight Line along a the z-axis to create a Rectangular Face    
     *   TODO: solid flag
     */
    
    @checkInput([ [Number, SHAPE_EXTRUDE_DEFAULT_AMOUNT], ['PointLike', null ]], [Number, 'Vector'])
    _extruded(amount?:number, direction?:PointLike):IEdge|Face|Shell|Solid
    {
        /* OC docs:
            - MakePrism: https://dev.opencascade.org/doc/refman/html/class_b_rep_prim_a_p_i___make_prism.html
        */

        // auto extrusion Vector
        let directionVec = direction as Vector; // auto-converted
        if (!directionVec)
        {
            if (this.type === 'Edge' && (this as any).edgeType?.() === 'Line')
            {
                // A straight Edge lies in infinitely many planes. Pick the one the mesh kernel
                // picks (meshup Curve.getOnPlane): a constant coordinate names the coordinate
                // plane, z first (XY), then y (XZ), then x (YZ) — so a vertical line extrudes
                // into the XZ plane and a horizontal one goes up. A fully diagonal line keeps
                // Edge.normal(), which offset() and the like still rely on.
                const s = (this as any).start(), e = (this as any).end();
                const tol = 1e-6;
                directionVec = (Math.abs(s.z - e.z) <= tol) ? new Vector(0,0,1)
                             : (Math.abs(s.y - e.y) <= tol) ? new Vector(0,1,0)
                             : (Math.abs(s.x - e.x) <= tol) ? new Vector(1,0,0)
                             : (this as any).normal();
            }
            else if(['Edge','Wire', 'Face', 'Shell'].includes(this.type))
            {
                directionVec = (this as any).normal();
            }
            else {
                // default: z-axis
                directionVec = new Vector(0,0,1);
            }
        }       

        // A closed planar Wire extrudes into a capped SOLID, as a closed outline does on the mesh
        // kernel (kernel-divergences item 8) — sweeping the bare wire would give four open walls.
        // Its default direction is the outline's normal turned toward the positive cardinal axis,
        // which is how meshup canonicalises the normal of a closed curve (a rect goes +z).
        if (this.type === 'Wire' && (this as any).closed?.() && (this as any).planar?.())
        {
            const face = new Face().fromWire(this as any);
            if (face?.type === 'Face')
            {
                let dir = direction ? (direction as Vector) : (face as any).normal() as Vector;
                if (!direction)
                {
                    const c = [Math.abs(dir.x), Math.abs(dir.y), Math.abs(dir.z)];
                    const dom = c.indexOf(Math.max(...c));
                    if ([dir.x, dir.y, dir.z][dom] < 0){ dir = dir.reversed(); }
                }
                return (face as any)._extruded(amount, dir);
            }
        }

        let extrudeVec = directionVec.normalized().scale(amount);
        let ocPrismBuilder = new this._oc.BRepPrimAPI_MakePrism_1(this._ocShape, extrudeVec._toOcVector(), false, true);
        let ocShape = ocPrismBuilder.Shape();
        if (ocShape.IsNull())
        {
            console.error(`Shape::extruded: Extrusion failed! Return original`);
            return null;
        }
        let newShape = (new Shape()._fromOcShape(ocShape) as AnyShape).specific(); // Can return only one Shape

        // A Face swept from a straight Edge: orient it like the mesh kernel does, whose
        // polygon [start, end, end+d, start+d] has the normal (edge direction × extrusion).
        // OpenCascade's prism comes out the other way round, so the NEXT default extrude
        // (along the face normal) would go the opposite way on the two kernels.
        if (this.type === 'Edge' && newShape?.type === 'Face')
        {
            const expected = (this as any).direction().crossed(extrudeVec);
            const actual = (newShape as any).normal?.();
            if (actual && expected.length() > 0 && actual.dot(expected) < 0)
            {
                newShape = (new Shape()._fromOcShape(ocShape.Reversed()) as AnyShape).specific();
            }
        }

        return newShape as Edge|Face|Shell|Solid;
    }


    /** Extrude this Shape towards a given Point or other Shape - we do keep the normal of the Shape if available */
    // TODO: Add ShapeCollection as input
    @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
    extrudedTo(other:PointLikeOrAnyShapeOrCollection, ...args):null|AnyShape
    {
        let distance:number;
        let toVertex:Vertex;

        if (isPointLike(other))
        {
            other = new Point(other as PointLike, ...args)._toVertex();
        }

        if(!Shape.isShape(other))
        {
            console.error(`**** extrudedTo ShapeCollection: TODO ****`)
            return null;
        }
        else {
            // we have a Shape: use distanceEdge to get closest Point on that Shape
            let shape = other as AnyShape;
            let link = this.distanceLink(shape as any); // TODO: play nice with types
            if (link.distance == 0){
                console.warn(`extrudedTo: You supplied a Shape that has no distance to original!`);
            }
            toVertex = link.to._toVertex();
            distance = link.distance;
            // convert all simple Point like geometries to Vector
            toVertex = new Vertex().fromAll(shape as any);
            distance = this.distance(toVertex);
        }
            
        let normal = this.workPlaneNormal() || new Vector(DEFAULT_WORKPLANE); // if present otherwise it's the default axis (mostly Z-axis)
        let v1 = this.center().toVector().added(normal)._toVertex();
        let v2 = this.center().toVector().subtracted(normal)._toVertex();
        let extrudeAmount = (v1.distance(toVertex) < v2.distance(toVertex)) ? distance : -distance; // flip amount if needed
        
        return this._extruded(extrudeAmount);
        
    }

    /** Offset Shape to create a new version parallel to original with a given distance and by corners of given type (arc, intersection)  */
    // This is overriden in simpler topologies (Edge, Wire)
    @protectOC(['Offsetting to inside (-amount) is more robust'])
    @checkInput([[Number,null],[String,null],['PointLike', null]], ['auto', 'auto', 'Vector'])
    _offsetted(amount?:number, type?:string, onPlaneNormal?:PointLike):AnyShapeOrCollection // NOTE: type is used here are join type (not offset type)
    {
        const DIRECTION_TYPES = {
            skin : this._oc.BRepOffset_Mode.BRepOffset_Skin, // over the surface of the shell ( or inside with -amount)
            pipe : this._oc.BRepOffset_Mode.BRepOffset_Pipe, // !!!! NOT IMPLEMENTED IN OC 7.6
            center : this._oc.BRepOffset_Mode.BRepOffset_RectoVerso, // equally divided - NOT IMPLEMENTED
        }

        const JOIN_TYPES = {
            arc: this._oc.GeomAbs_JoinType.GeomAbs_Arc,
            tangent: this._oc.GeomAbs_JoinType.GeomAbs_Tangent, // does not really work
            intersection: this._oc.GeomAbs_JoinType.GeomAbs_Intersection 
        }

        if(!['Face','Shell','Solid'].includes(this.type))
        {
            throw new Error(`Shape::offset: Cannot offset Shape type ${this.type}. Check if it makes sense!`);
        }
        
        const ocMakeOffsetShape = new this._oc.BRepOffsetAPI_MakeOffsetShape();

        let joinType;
        if (['arc','intersection'].includes(type))
        {
            joinType = JOIN_TYPES[type];
        }
        else
        {
            joinType = JOIN_TYPES.arc;
            if(type){ console.warn(`${this.type}::offset: You supplied an unknown join type: "${type}". Please use either "arc" [default] or "intersection"`);}
        }

        ocMakeOffsetShape.PerformByJoin(this._ocShape, amount, 0.001, DIRECTION_TYPES.skin, false, false, joinType, false, new this._oc.Message_ProgressRange_1()); // tolerance, construction method, intersection, self intersection, join type, remove internal edges

        const ocNewShape = ocMakeOffsetShape.Shape();

        if(ocNewShape.IsNull())
        {
            throw new Error(`${this.type}::_offsetted: Offset Failed with empty Shape. Check Shape continuity. ${(type == 'intersection') ? 'Try again with type to "arc". Intersection is rather unstable' : ''}`);
            // NOTE: simple calculation does weird things, so avoid here
        }
        const newShape = new Shape()._fromOcShape(ocNewShape);
        return newShape;
    }

    /** Offset Shape to create a new version parallel to original with a given distance and by corners of given type (arc, intersection)  */
    // This is overriden in simpler topologies (Edge, Wire)
    @checkInput([[Number,null],[String,null],['PointLike', null]], ['auto', 'auto', 'Vector'])
    offset(amount?:number, type?:string, onPlaneNormal?:PointLike):AnyShapeOrCollection
    {
        if(!['Face','Shell','Solid'].includes(this.type))
        {
            throw new Error(`Shape::offset: Cannot offset Shape type ${this.type}. Check if it makes sense!`);
        }

        const newShape = this._offsetted(amount); 
        this.replaceShape(newShape);
        return newShape;
    }


    /** Thicken Shell or Solid to create a hollow Solid (private) */
    @protectOC(['Check thickness of Shell does not create self-intersection',
                'Shelling Solids to the inside (-amount) is more robust',
                'Shelling Spheres is tricky. A simple move() might break it. Try to avoid Spheres',
                'Shelling Shells is sometimes unstable. Try offsetted()'])
    @checkInput([ [Number,SHAPE_SHELL_AMOUNT],['AnyShapeOrCollectionOrSelectionString', null],[String,'arc']],['auto','auto', 'auto'])
    @protectOC(['Check thickness of Shell does not create self-intersection', 
        'Shelling Solids to the inside (-amount) is more robust',
        'Shelling Spheres is tricky. A simple move() might break it. Try to avoid Spheres',
        'Shelling Shells is sometimes unstable. Try offsetted()'])
    _shelled(amount:number, excludeFaces?:AnyShapeOrCollectionOrSelectionString, type?:string):ISolid
    {
        /* NOTE: OC changing: we might need to update here. Looks like this will be direct functions without constructor
        *  OC docs: 
        *          - https://dev.opencascade.org/doc/occt-7.6.0/refman/html/class_b_rep_offset_a_p_i___make_thick_solid.html
        *          - https://dev.opencascade.org/doc/occt-7.6.0/refman/html/_b_rep_offset___mode_8hxx.html#a660437f6c00ce59d43e4a930fba2f84c
        *
        * NOTE: Shelling complex lofts quickly goes into very long computation - is there a way to protect or optimize this?
        * */
        // taken from CadQuery https://github.com/CadQuery/cadquery/blob/4c45eb20e3576a2cff74f30c76bc96bf0f58561a/cadquery/occ_impl/shapes.py

        if(!['Shell','Solid'].includes(this.type))
        {
            throw new Error(`Shape::offset: Cannot offset Shape type ${this.type}. It only works on Faces, Shells or Solids!`);
        }

        let excludeFacesCollection:AnyShapeCollection;

        if(isSelectionString(excludeFaces))
        {
            const selected = this.select(excludeFaces as SelectionString); // Can be Shape or ShapeCollection
            if (selected === null)
            {
                console.warn(`Shape::_shelled: No Faces found for exclusion with selection string: "${excludeFaces}. Fell back to none!`);
                excludeFacesCollection = new ShapeCollection();
            }
            else {
                excludeFacesCollection = new ShapeCollection(selected.faces());
                if (excludeFacesCollection.length == 0)
                {
                    console.warn(`Shape::_shelled: No Faces found for exclusion with selection string: "${excludeFaces}. Check if you supplied Faces in your SelectionString!`);
                }
            }
        }
        else {
            excludeFacesCollection = (excludeFaces as ShapeCollection == null) ? new ShapeCollection() : excludeFaces as ShapeCollection; // NOTE: See decorator: We don't check inputs not coming in
        }

        const DIRECTION_TYPES = {
            'skin' : this._oc.BRepOffset_Mode.BRepOffset_Skin, // over the surface of the shell ( or inside with -amount)
            'pipe' : this._oc.BRepOffset_Mode.BRepOffset_Pipe, // not implemented yet
            'center' : this._oc.BRepOffset_Mode.BRepOffset_RectoVerso, // not implemented yet
        }
        const DIRECTION_TYPE_DEFAULT = 'skin';

        const JOIN_TYPES = {
            'arc': this._oc.GeomAbs_JoinType.GeomAbs_Arc,
            'intersection': this._oc.GeomAbs_JoinType.GeomAbs_Intersection,
        }
        const JOIN_TYPE_DEFAULT = 'arc';

        let ocBuilder = new this._oc.BRepOffsetAPI_MakeThickSolid();
        
        excludeFacesCollection = excludeFacesCollection.getShapesByType('Face');
        let ocExcludeFaces = new this._oc.TopTools_ListOfShape_1(); // none for now
        if (excludeFacesCollection && excludeFacesCollection.length > 0)
        {
            excludeFacesCollection.forEach( face => ocExcludeFaces.Append_1(face._ocShape));
        }

        let directionType =  DIRECTION_TYPES[DIRECTION_TYPE_DEFAULT];
        let joinType = JOIN_TYPES[type] || JOIN_TYPES[JOIN_TYPE_DEFAULT];
        
        ocBuilder.MakeThickSolidByJoin(this._ocShape, ocExcludeFaces, amount, 0.001, directionType, false, false, joinType, false, new this._oc.Message_ProgressRange_1()); // mode, intersection, selfInter, join type, removeIntEdges

        if (ocBuilder.IsDone())
        {
            let ocResult = ocBuilder.Shape(); 
            let tmpResult = new Shape()._fromOcShape(ocResult);

            if(Shape.isShape(tmpResult))
            {
                tmpResult = tmpResult as AnyShape;
                if (excludeFaces && tmpResult.type === 'Solid')
                {
                    return tmpResult as Solid;
                }
                else // Either as offsetted Solid or Shell
                {   
                    let offsettedShell = tmpResult.shells()[0]._copy() as Shell;
                    let origShell = this.shells()[0]._copy();

                    let newOcShape:any;
                    // watertight Solid: resulted offsetted Shape inside or outside of original
                    if(tmpResult.type == 'Solid')
                    {
                        if (amount > 0)
                        {
                            newOcShape = new this._oc.BRepBuilderAPI_MakeSolid_4(offsettedShell._ocShape, origShell._ocShape).Shape();
                        }
                        else {
                            newOcShape = new this._oc.BRepBuilderAPI_MakeSolid_4(origShell._ocShape, offsettedShell._ocShape).Shape();
                        }
                        let newShape = new Shape()._fromOcShape(newOcShape) as Solid;
                        if (newShape.type == 'Solid')
                        {
                            (newShape as Solid)._fix(); // needed
                            return newShape as Solid;
                        }
                    }

                    // tmpResult was a Shell. Try to make a Solid by bridging the original Shell and the offsetted one
                    // We do some extra effort to make into a Solid
                    return origShell._bridge(offsettedShell);
                }
            }
            else {
                throw new Error(`Shape::_shelled: Failed to generate a single Shelled Shape!`);
            }
        }
        else {
            throw new Error(`Shape::_shelled: Failed to generate Shelled Shape!`);
        }
    }

    
    /** Same as shelled but with replacing the original */
    @checkInput([ [Number,SHAPE_SHELL_AMOUNT],['AnyShapeOrCollectionOrSelectionString', null],[String,'arc']],['auto','auto', 'auto'])
    shell(amount:number, excludeFaces?:AnyShapeOrCollectionOrSelectionString, type?:string):ISolid
    {   
        let newShape = this._shelled(amount, excludeFaces, type);
        this.replaceShape(newShape);
        return newShape;
    }

     /** Thicken a Shape depending on its type
    *  @param direction - all (grow from center), bottom, left, right, top
    */
    @checkInput([Number, String], [Number, String]) // TODO: more
    _thickened(amount:number, direction:string='all'):AnyShape
    {
        // method to be overrided in subclasses
        // implemented in Edge and Wire ( closed Wires untested !)
        console.warn(`Shape::thickened: Not implemented yet in Shape type ${this.type}`);
        return null;
    }

    
    @checkInput([Number, String], [Number, String]) // TODO: more
    thicken(amount:number, direction:string='all'):AnyShape
    {
        // overriden by subclass
        console.warn(`Shape::thicken: Not implemented yet in Shape type ${this.type}`);
        return null;
    }

    /** Make a new Shape by revolving a non-solid Shape around an axis given by two Points (Private) */
    @protectOC([]) // TODO: hints
    @checkInput([['Number', 360],['PointLike',[0,0,0]],['PointLike',[0,0,1]]],['auto','Vector','Vector'])
    _revolved(angle?:number,axisStart?:PointLike,axisEnd?:PointLike)
    {
        /* OC docs:
            - Make_Revol: https://dev.opencascade.org/doc/refman/html/class_b_rep_prim_a_p_i___make_revol.html
            - gp_Ax1: https://dev.opencascade.org/doc/refman/html/classgp___ax1.html
        */

        if(this.type == 'Solid')
        {
            throw new Error('Shape._revolved: Cannot revolve a solid Shape!');
        }

        let axisStartVec = axisStart as Vector;
        let axisEndVec = axisEnd as Vector;

        // TODO: some automatic axis detection

        let axisDirection = axisEndVec.subtracted(axisStartVec);
        let ocAxis = new this._oc.gp_Ax1_2(axisStartVec._toOcPoint(), axisDirection._toOcDir());
        let ocMakeRevol = new this._oc.BRepPrimAPI_MakeRevol_1(this._ocShape, ocAxis, toRad(angle), true);
        let newOcShape = ocMakeRevol.Shape();
        let revolvedShape = new Shape()._fromOcShape(newOcShape);

        // NOTE: Often the result is a Shell which intuitively should be a Solid to the user
        // Try to upgrade
        if(Shape.isShape(revolvedShape) && (revolvedShape as AnyShape).type === 'Shell')
        {
            const solidRevolvedShape = (revolvedShape as Shell)._toSolid();
            revolvedShape = solidRevolvedShape || revolvedShape; // upgraded to Solid if not null
        }
        
        return revolvedShape
    }

    
    //// OPERATIONS WITH OTHER SHAPES ////

      
    /* 
     *   Create a Shell or Solid by linearly exterpolation one Shape through others 
     *   NOTE: that we use the method of Wire class and doing the needed conversions and checks
     *   We can use this method on Shapes: Edges, Wires and Faces. For Shells and Solids lofting does not make much sense
     *   @param sections: Can be a Vertex,Edge,Wire,Face or an Array of those
     */
    _lofted(sections:AnyShapeOrCollection|Array<AnyShape>, solid?:boolean):Shell|Solid 
    {   
        // if not overriden by subclass (Edge,Wire,Face): we give this error
        throw new Error(`Shape::lofted: Sorry, cannot loft a Shape of type '${this.type}'!`);
    }


    loft(sections:AnyShapeOrCollection|Array<AnyShape>, solid?:boolean):Shell|Solid 
    {   
        // if not overriden by subclass (Edge,Wire,Face): we give this error
        throw new Error(`Shape::lofted: Sorry, cannot loft a Shape of type '${this.type}'!`);
    }

    /** Create a new Shape by sweeping a the Shape's Wire representation through a Wire Path */
    @checkInput([ 'LinearShape', [Boolean,SHAPE_SWEEP_DEFAULT_SOLID ], [Boolean, SHAPE_SWEEP_DEFAULT_AUTOROTATE],[String, null],['PointLike', null]], ['Wire', Boolean, Boolean, String, 'Vector' ] )
    _sweeped(path:LinearShape, solid?:boolean, autoRotate?:boolean, alignToPath?:string, up?:PointLike):Face|Shell|Solid 
    {
        // TODO: add holes
        path = path as Wire;
        let sweepWire = this._toWire(); // works on Edge, Face...
        return sweepWire._sweeped(path, solid, autoRotate, alignToPath, up);        
    }


    /** Is the same Shape in OC */
    @checkInput('AnyShape','auto')
    same(other:AnyShape):boolean
    {
        return (this._hashcode() === other._hashcode())
    }

    /** Is exactly the same Shape based on its topology/geometry 
     *  TODO: Especially for complex Shapes this needs another look!
     *  NOTE: Shape.equals() is the main method, no children override it!
    */
    @checkInput(['PointLikeOrAnyShape', ['Number', null]], ['auto', 'auto'])
    equals(other:PointLikeOrAnyShape, tolerance?:number):boolean
    {
        tolerance = tolerance || this._oc.SHAPE_TOLERANCE;

        if (isPointLike(other))
        {
            if(this.type !== 'Vertex') return false;
            return new Point(other).equalsTolerance((this as any as Vertex), tolerance)
        }

        const otherShape = other as AnyShape;
        
        if(this.type !== otherShape?.type){ return false;}

        const vertices = this.vertices().toArray();
        const otherVertices = otherShape.vertices().toArray();
        
        if (vertices.length != otherVertices.length)
        {
            return false;
        }
        else {
            return vertices.every(v1 => 
                {
                    const vertexIsPresent = otherVertices.find( v2 => v1.equals(v2 as Vertex, tolerance)) != null
                    return vertexIsPresent
            })
        }
       
    }

    /** Calculate the distance between this Shape and other */
    @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
    distance(other:PointLikeOrAnyShapeOrCollection, ...args):number
    {
        /* OC docs:
            - BRepExtrema_DistShapeShape: https://dev.opencascade.org/doc/occt-7.4.0/refman/html/class_b_rep_extrema___dist_shape_shape.html#a010ce80337165794fe167170564a9905
        */

        // convert PointLike to Vertex
        if (isPointLike(other))
        {
            other = new Point((other as Point), ...args)._toVertex();
        }

        if (isAnyShape(other))
        {
            return this._distanceToShape(other);
        }
        
        if (ShapeCollection.isShapeCollection(other))
        {
            let others = other as ShapeCollection;
            let distances = others.toArray().map( shape => this._distanceToShape(shape)).filter( d => d != null);
            return distances.sort( (a,b) => b - a )[0];
        }

    }

    /** Internal method that really calculates distance between two single Shapes */
    @checkInput('AnyShape', 'auto')
    _distanceToShape(other:AnyShape):number
    {
        const ocShapeDistanceCalculator = new this._oc.BRepExtrema_DistShapeShape_2(this._ocShape, other._ocShape,
            this._oc.Extrema_ExtFlag.prototype.constructor.Extrema_ExtFlag_MINMAX, // NOTE: maximum distance can not be calculated with this!
            this._oc.Extrema_ExtAlgo.prototype.constructor.Extrema_ExtAlgo_Grad,
            new this._oc.Message_ProgressRange_1(),
            );
        ocShapeDistanceCalculator.Perform(new this._oc.Message_ProgressRange_1());

        if (ocShapeDistanceCalculator.IsDone())
        {
            if(ocShapeDistanceCalculator.NbSolution() > 0)
            {
                // NOTE: returns only one but there might be multiple solutions
                return roundToTolerance(ocShapeDistanceCalculator.Value());
            }
        }

        ocShapeDistanceCalculator.delete();

        return null;
    }


     /** Calculate the closest distance between two Shapes: returns one or more straight Link Object, where start is from the first Shape 
     *      NOTE: If two Shapes are the same and parallel ( for example two Edges ) two links for each Vertex are returned
    */
    @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
    _closestLinks(other:PointLikeOrAnyShapeOrCollection):Array<Link>
    {
        // see OC docs: https://dev.opencascade.org/doc/occt-7.4.0/refman/html/_b_rep_extrema___support_type_8hxx.html#a8988c48b5bdfea2011304a322a4e78b7
        const SUPPORT_TYPE_TO_AY_TYPE = ['Vertex', 'Edge', 'Face'];

        let otherShape:AnyShape; 
        if (isPointLike(other))
        {
            otherShape = new Vertex(other as PointLike);
        }
        else if(isAnyShapeCollection(other))
        {
            console.warn(`Shape:_closestLinks: Links with ShapeCollections not fully implemented!`)
            otherShape = (other as ShapeCollection).first();
        }
        else {
            otherShape = other as AnyShape;
        }
        
        // no distance
        if(this.distance(otherShape) == 0)
        {
            console.warn(`Shape::_closestLinks: The two Shapes are touching! Used the center of intersection geometry`)
            let touchPoint = this.closest(other);
            let link:Link = {
                from: touchPoint,
                to: touchPoint,
                fromSupport: null, // TODO
                toSupport: null, // TODO
                fromParams : null, // TODO
                toParams : null, // TODO
                distance: 0
            }
            return [link];
        }

        // OC docs: https://dev.opencascade.org/doc/occt-7.4.0/refman/html/class_b_rep_extrema___dist_shape_shape.html 
        // interesting: The algoritm can give the type of point ( on Vertex, Edge etc ). See: SupportOnShapeX
        let shapeDistanceCalculator = new this._oc.BRepExtrema_DistShapeShape_2(
            this._ocShape, 
            otherShape._ocShape,
            this._oc.Extrema_ExtFlag.prototype.constructor.Extrema_ExtFlag_MINMAX, 
            this._oc.Extrema_ExtAlgo.prototype.constructor.Extrema_ExtAlgo_Grad,
            new this._oc.Message_ProgressRange_1()
            );


        let links:Array<Link> = [];

        shapeDistanceCalculator.Perform(new this._oc.Message_ProgressRange_1());

        if (shapeDistanceCalculator.IsDone())
        {
            for( let i = 0; i < shapeDistanceCalculator.NbSolution(); i++ )
            {

                // !!!! PARAM DATA DISABLED: SAME BUG WITH WRITING TO NUMBERS !!!!
                
                let fromU:number = -1.0;
                let toU:number = -1.0;
                let fromV:number = -1.0;
                let toV:number = -1.0;

                let link:Link = {
                    from: new Point()._fromOcPoint(shapeDistanceCalculator.PointOnShape1(i+1)),
                    to: new Point()._fromOcPoint(shapeDistanceCalculator.PointOnShape2(i+1)),
                    fromSupport: (new Shape()._fromOcShape(shapeDistanceCalculator.SupportOnShape1(i+1)) as AnyShape).specific() as Vertex|Edge|Face,
                    toSupport: (new Shape()._fromOcShape(shapeDistanceCalculator.SupportOnShape2(i+1)) as AnyShape).specific() as Vertex|Edge|Face,
                    fromParams: [fromU, fromV],
                    toParams: [toU, toV],
                    distance: shapeDistanceCalculator.Value()
                }
                links.push(link);
            }

        }

        if (links.length == 0)
        {
            console.error(`Shape::links: No links between the two Shapes!`);
        }
        
        return links;

    }

    /** Returns a Link that is the shortest path from current Shape to the other  */
    // TODO: Add also ShapeCollection
    @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
    distanceLink(other:PointLikeOrAnyShapeOrCollection):Link
    {
        if (isPointLike(other))
        {
            other = new Point(other as PointLike)._toVertex();
        }

        if (isAnyShape(other)) // single Shape
        {

        }
        let links = this._closestLinks(other as PointLikeOrAnyShapeOrCollection);
        return  (links.length > 0) ? links[0] : null; 
    }

    /** Directly make a line from this Shape to the closest other */
    //@addResultShapesToScene
    lineTo(other:PointLikeOrAnyShapeOrCollection):Shape|null // NOTE: Can't use Edge yet in TS?
    {
        const closestLink = this.distanceLink(other);
        
        return (closestLink) 
                ? new Edge().makeLine(closestLink.from, closestLink.to)
                : null;
    }

    /** Returns the Vector of closest path from current Shape to the other */
    @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
    distanceVec(other:PointLikeOrAnyShapeOrCollection):Vector
    {
        let link = this.distanceLink(other);
        
        if (!link)
        {
            console.error(`Shape::distanceVec: Could not get the link from this Shape to the other!`);
            return null;
        }

        return link.to.toVector().subtracted(link.from);
    }

    @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
    distanceX(other:PointLikeOrAnyShapeOrCollection):number
    {
        return this._distanceAxis(other, 'x');
    }

    @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
    distanceY(other:PointLikeOrAnyShapeOrCollection):number
    {
        return this._distanceAxis(other, 'y');
    }

    @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
    distanceZ(other:PointLikeOrAnyShapeOrCollection):number
    {
        return this._distanceAxis(other, 'z');
    }

    @checkInput(['PointLikeOrAnyShapeOrCollection', isMainAxis], ['auto','auto'])
    _distanceAxis(other:PointLikeOrAnyShapeOrCollection, axis:MainAxis):number
    {
        let dv = this.distanceVec(other);
        return (dv) ? dv[axis as keyof Vector] : null;
    }

    /** Get the shortest lines from Shape to the other */
    @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
    links(other:PointLikeOrAnyShapeOrCollection):Array<Link>
    {
        return this._closestLinks(other);
    }

    /** Get closest Point on the other Shape */
    @checkInput('AnyShapeOrCollection', 'auto')
    closest(other:PointLikeOrAnyShapeOrCollection):Point
    {
        // if intersecting
        const intersections = this._intersections(other);
        if (intersections != null)
        {
            let closestShape = intersections.first(); 
            return closestShape.center().toPoint();
        }
        else {
            let links = this._closestLinks(other);

            if (links)
            {
                return links[0].to;
            }

        }
        
        return null
    }
    
    /* Closest Vertex of this Shape to another PointLike */
    @checkInput('PointLike', 'Vertex')
    closestVertex(to:PointLike):IVertex
    {
        let v = to as Vertex; // auto converted

        let allVerts = this.vertices().toArray(); // convert ShapeCollection to Array
        let closestVertex = allVerts[0];
        let closestDistance = 99999999;
        allVerts.forEach( curVert => { 
            let d = curVert.distance(v); 
            if (d < closestDistance )
            {
                closestDistance = d;
                closestVertex = curVert
            }
        })
        
        return closestVertex as Vertex;
    }

    /* Private Subtract Shapes from this Shape and return a new Shape */
    @protectOC('')
    @checkInput('AnyShapeOrCollection', 'ShapeCollection')
    _subtracted(others:AnyShapeOrCollection):AnyShapeOrCollection
    {
        // IMPORTANT: subtract can yield multiple Shapes in a ShapeCollection
        let cutShapesCollection:AnyShapeCollection = others as ShapeCollection; // auto converted

        // Hack a little height for operant Faces
        this._solidifyOperantFaces(cutShapesCollection);
        
        let result = this._ocShape;
        // subtract every Shape from the main and update the result
        cutShapesCollection.forEach(shape => 
        {

            // protect against weird crashed of OC under heavy load
            const ocCutter = new this._oc.BRepAlgoAPI_Cut_3(result, shape._ocShape,  new this._oc.Message_ProgressRange_1());
            ocCutter.SetRunParallel(false); // Does not seem to work!
            ocCutter.SetFuzzyValue(0.1);
            ocCutter.Build(new this._oc.Message_ProgressRange_1());
            
            if (ocCutter.HasErrors())
            {
                console.warn('Shape::_subtracted: Error cutting: Returned original Shape!');
            }
            else {
                result = ocCutter.Shape();
            }
        });

        const fusor = new this._oc.ShapeUpgrade_UnifySameDomain_2(result, true, true, false); 
        fusor.Build();
        const newOcShape:any = fusor.Shape();

        const newShape = new Shape()._fromOcShape(newOcShape) as AnyShape; // we expect only a single Shape

        return newShape;
    }

    /* Subtract Shapes from this Shape and return a new Shape */
    //@addResultShapesToScene
    @checkInput('AnyShapeOrCollection', 'ShapeCollection')
    @sceneAdd
    subtracted(others:AnyShapeOrCollection):AnyShapeOrCollection
    {
        return this._subtracted(others);
    }

    /* Subtract Shapes from this Shape and update current Shape */
    @checkInput('AnyShapeOrCollection', 'ShapeCollection')
    subtract(others:AnyShapeOrCollection, removeOthers=false):AnyShapeOrCollection
    {
        const newShape = this._subtracted(others);

        // Subtracted never changes the Shape type, we can just replace the OC geometry
        if (newShape == null)
        {
            console.warn(`Shape::cut: Cut operation gave back a empty Shape!`);
            return this;
        }

        // A cut that severs the Shape leaves several pieces. The mesh kernel keeps them all in
        // the one Mesh (its volume is the sum), so this Shape keeps them all too, as a compound
        // — the script's handle stays valid and measures the whole (kernel-divergences item 6).
        if (isAnyShapeCollection(newShape))
        {
            const pieces = newShape as ShapeCollection;
            if (pieces.length === 0){ console.warn(`Shape::cut: Cut operation gave back nothing!`); return this; }
            this._ocShape = pieces.toOcCompound();
            this.clearMeshCache?.();
            if (removeOthers){ (others as ShapeCollection).removeFromScene(); }
            return this;
        }

        this._ocShape = (newShape as Shape)._ocShape;

        // remove the operants if set
        if (removeOthers)
        {   
            (others as ShapeCollection).removeFromScene();
        }

        return this;
    }


    /** Cutting in OC with two Faces does not work
     *  We hack a little by giving a slight height to the operants 
     */
    @checkInput('AnyShapeCollection', 'ShapeCollection')
    _solidifyOperantFaces(others:AnyShapeCollection):AnyShapeCollection
    {
        const EXTRUDE_HEIGHT = 0.1;

        let extrudedOthers = new ShapeCollection();

        // We got a possible Face-Face cut: Extrude operant faces and little bit
        others.forEach( shape => 
        {
            if(this.type == 'Face' && shape.type == 'Face')
            {
                extrudedOthers.add(shape._extruded(EXTRUDE_HEIGHT));
            } 
            else {
                extrudedOthers.add(shape);
            }
        });

        return extrudedOthers;
    }

    /** Unions one with another Shape(s) (Private method without adding to Scene) */
    @checkInput('AnyShapeOrCollection', 'auto')
    _unioned(other:AnyShapeOrCollection):AnyShapeOrCollection|null
    {
        if (!other)
        {
                console.error(`Shape::unioned: Error checking operants for Faces. Returned original!`)
                return null;
        }

        // NOTE: Face Face operations don't work (anymore) - even with solidifying the operants: now use a own method
        if(ShapeCollection.isShapeCollection(other))
        {
            // union with every Shape in the collection (ShapeCollection has no `added`)
            return (other as ShapeCollection)._copy().add(this)._fused()
        }
     
        // Don't try to union if operants don't touch
        if(this.distance(other as PointLikeOrAnyShapeOrCollection) > this._oc.SHAPE_TOLERANCE)
        {
            console.error(`Shape::_unioned(): Given other Shape does not touch current one! Returned null`)
            return null;
        }
        
        if(this.type == 'Face' && (other as AnyShape).type == 'Face')
        {
            // check normals
            const thisFace = this as any as Face;
            const otherFace = other as Face;
            if (thisFace.isPlanar() && otherFace.isPlanar())
            {
                if( thisFace.normal().reversed().equals(otherFace.normal()))
                {
                    // reverse other
                    otherFace.reverse();
                }
            }
        }
        else if (this.type != 'Face' && (other as AnyShape).type == 'Face')
        {
            other = this._solidifyOperantFaces(new ShapeCollection(other)).first(); 
        }
        
        // Now start fusing
        const fuser = new this._oc.BRepAlgoAPI_Fuse_3(this._ocShape, 
                                                (other as AnyShape)._ocShape, 
                                                new this._oc.Message_ProgressRange_1());

        fuser.SetFuzzyValue(0.001);
        fuser.Build(new this._oc.Message_ProgressRange_1());

        let fuseResult = new Shape()._fromOcShape(fuser.Shape())
        if (!fuseResult)
        {
            console.warn(`Shape::unioned: No correct result for union! Returned original Shape`);
            return this;
        }
        
        if(Shape.isShape(fuseResult) || ShapeCollection.isShapeCollection(fuseResult))
        {
            fuseResult = (fuseResult as any).specific(); // can be a Shape or ShapeCollection
        }
        
        // test the result
        if (isAnyShape(fuseResult))
        {
            return (fuseResult as AnyShape)._unifyDomain();
        }
        else {
            // 1 or multiple Shapes
            if( (fuseResult as ShapeCollection).count() > 1)
            {
                const shapeCollection = fuseResult as ShapeCollection;
                console.warn(`Shape::union: Union resulted in multiple Shapes: trying to sew!`);
                const sewedShape = shapeCollection._sewed();

                if ( !(sewedShape instanceof ShapeCollection))
                {
                    // successfull sew
                    (sewedShape as Shape)._unifyDomain(); // fuse Face and Edges that are in the same domain
                }
                else 
                {
                    console.warn(`Shape::Union: sew was unsuccesfull: this Shape changes into a ShapeCollection with ${sewedShape.length} Shapes of types [${sewedShape.toArray().map(s => s.type).join(',')}] after union`);
                }
                
                // Replace original Shape or ShapeCollection
                return (sewedShape as AnyShapeOrCollection).checkDowngrade(); // avoid Shells with one Face
            }
        }

    }






    /** Union in place: this Shape BECOMES the union and is returned, as subtract() does and as
     *  the mesh kernel does (`a.union(b)` mutates a). Only when the pieces stay disjoint — one
     *  Shape cannot hold them — is the result a ShapeCollection that replaces this Shape in the
     *  scene. Kernel-divergences item 2. */
    @checkInput('AnyShapeOrCollection', 'auto')
    union(other:AnyShapeOrCollection):AnyShapeOrCollection
    {
        let unionedShape = this._unioned(other);
        if (unionedShape == null){ return this; }
        if (isAnyShapeCollection(unionedShape) || (unionedShape as AnyShape).type !== this.type)
        {
            this.replaceShape(unionedShape);
            return unionedShape;
        }
        this._ocShape = (unionedShape as Shape)._ocShape; // already cast to the specific type by _fromOcShape()
        this._updateFromOcShape();
        this.clearMeshCache?.();
        return this;
    }

    /** Alias for union */
    @checkInput('AnyShapeOrCollection', 'auto')
    combine(other:AnyShapeOrCollection):AnyShapeOrCollection
    {
        return this.union(other);
    }

    /** Alias for union */
    @checkInput('AnyShapeOrCollection', 'auto')
    add(other:AnyShapeOrCollection):AnyShapeOrCollection
    {
        return this.union(other);
    }

    /** Alias for union */
    @checkInput('AnyShapeOrCollection', 'auto')
    merge(other:AnyShapeOrCollection):AnyShapeOrCollection
    {
        return this.union(other);
    }

    /** Alias for union */
    @checkInput('AnyShapeOrCollection', 'auto')
    fuse(other:AnyShapeOrCollection):AnyShapeOrCollection
    {
        return this.union(other);
    }

    /** Split current Shape into multiple ones using the given other Shapes (Private method: without adding to Scene)
     *     The other Shapes are removed after the operation
     */
    @checkInput([['AnyShapeOrCollection', null],['Boolean', false]], ['ShapeCollection', 'auto'])
    _splitted(others:AnyShapeOrCollection, excludeOverlapping?:boolean):AnyShapeOrCollection
    {
        /* OC docs:
            * https://dev.opencascade.org/doc/refman/html/class_b_o_p_algo___splitter.html
            * https://documentation.help/Open-Cascade/occt_user_guides__boolean_operations.html#occt_algorithms_8
        */

        const OVERLAP_PERC_TOLERANCE = 0.05; // For filtering out results that overlap with operants

        let thisCollection = new ShapeCollection(this);
        let otherCollection = others as ShapeCollection; // auto-converted by //@checkInput

        let ocSplitter = new this._oc.BOPAlgo_Splitter_1();
        
        ocSplitter.SetArguments(thisCollection._toOcListOfShape()); // the main Shape(s)
        ocSplitter.SetTools(otherCollection._toOcListOfShape());
        ocSplitter.Perform(new this._oc.Message_ProgressRange_1());
        let ocShape = ocSplitter.Shape();
        
        let splitShapes = new ShapeCollection(new Shape()._fromOcShape(ocShape));

        // if flag set, don't include the results that overlap with operant others
        if(splitShapes.length && excludeOverlapping)
        {
            return new ShapeCollection((splitShapes as ShapeCollection)
                    .filter((s) => {
                        // filter out result splitted Shapes that overlap with any of the operant Shapes
                        return !otherCollection.toArray().some( o => s.overlapPerc(o) > OVERLAP_PERC_TOLERANCE)
                    }))
                    .checkSingle();
        }
        
        return splitShapes.checkSingle();
    }


    @checkInput([['AnyShapeOrCollection', null],['Boolean', false]], ['ShapeCollection', 'auto'])
    split(others:AnyShapeOrCollection, excludeOverlapping:boolean):AnyShapeOrCollection
    {
        let splittedShape = this._splitted(others, excludeOverlapping);
        this.replaceShape(splittedShape)
        return splittedShape;
    }

    /** Limit a Shape by others: Always returns a single Shape of the same type 
     *   @param others - If not given we get all intersecting Shapes
    */
    // //@checkInput(isAnyShapeOrCollection, ShapeCollection) - For now do this by manually - TODO: implement allowing nulls in check func values
    capped(others:AnyShapeOrCollection):AnyShape
    {
        let othersCollection = new ShapeCollection();

        if( isAnyShape(others) && others.type == 'Solid')
        {
            console.error(`Shape::capped: Not implemented for Solids yet!!`);
            return null;
        }

        
        othersCollection = new ShapeCollection(others); // Convert Shape, Arrays to ShapeCollection
        

        // do a split
        let splittedShapes = new ShapeCollection(this._splitted(othersCollection)); // can result single or ShapeCollection: convert to ShapeCollection

        /* A split operation can result in a higher order Shape, like Face => Shell
            We need to get the original Shape type and return the biggest one! */ 
        let originalTypeShapes:AnyShapeCollection = splittedShapes.getShapesByType(this.type);

        if (originalTypeShapes.length == 0)
        {
            console.warn(`Shape::capped: No intersecting Shapes found: returned original Shape!`);
            return this;
        }

        let orderFunc = (['Edge', 'Wire'].includes(this.type)) ? 'length' : 'area';

        let sortedShapes = originalTypeShapes.sort( (s1:AnyShape,s2:AnyShape) => (s2 as any)[orderFunc]() - (s1 as any)[orderFunc]() ); // descending - NOTE: some any to fix TS errors (for now)

        return sortedShapes[0]; // return the first

    }

    /** Cut off Shapes orthogonally by a plane with normal parallel to axis and at level and keep the largest piece 
    */
    @checkInput([['MainAxis', 'x'],['Number', 0], ['Boolean', false]], ['auto', 'auto','auto'])
    cutoff(axisNormal?:MainAxis, level?:number, smallest?:boolean):this
    {
        const bb = this.bbox();
        if(!bb.hasAxes().includes(axisNormal)){ throw new Error(`Shape::cutoff: Shape can not be cut off: It has no size on axis "${axisNormal}"!`);}

        const minLevel = bb.min()[axisNormal];
        const maxLevel = bb.max()[axisNormal];

        if(level <= minLevel || level >= maxLevel)
        { 
            console.error(`Shape::cutoff: Shape can not be cut off: level "${level}" not between "${minLevel}" and "${maxLevel}". Returned original`);
            return this
        }

        const setAxisFunc = `set${axisNormal.toUpperCase()}`;
        // A little wider than the shape on every axis: a flat shape (a face in x = 0) would
        // otherwise ask for a cutting plane with no area, and the margin makes the split robust
        const margin = Math.max(bb.maxSize() * 0.05, 1);
        const lo = bb.min(), hi = bb.max();
        const from = new Point(lo.x - margin, lo.y - margin, lo.z - margin)[setAxisFunc](level);
        const to = new Point(hi.x + margin, hi.y + margin, hi.z + margin)[setAxisFunc](level);
        const cutPlane = new Face().makePlaneBetween(from, to);
        if (!cutPlane){ console.warn(`Shape::cutoff: Could not make a cutting plane. Returned original`); return this; }

        const splittedShapes = this._splitted(cutPlane);

        if(Shape.isShape(splittedShapes) || splittedShapes.length === 0){ console.warn(`Shape::cutoff: No splitted Shapes. Check level! Returned original`); return this; } // never null: scripts chain on it
        if(splittedShapes.length === 1){ console.warn(`Shape::cutoff: Only one splitted Shapes. Returned original`); return this; }


        // Order by area() or length()
        (splittedShapes as ShapeCollection).sort((a,b) => (b.area() || b.length()) - (a.area() || a.length()))

        const result = (!smallest) ? splittedShapes[0] : splittedShapes[1];

        if(result.type !== this.type)
        {
            this.replaceShape(result);
        }
        else {
            this._updateFromOcShape(result._ocShape);
        }

        return this;
    }

    /** Cut current Shape by other Shape and keep the biggest part */
    @checkInput(['AnyShape',['Boolean', false]], ['auto', 'auto'])
    cutoffBy(other:AnyShape, keepSmallest?:boolean):this
    {
        // A straight line cutting a Face is read as the whole line through the face, as the
        // mesh kernel reads it (Polygon.cutoffBy): a cutter whose ends sit on the boundary or
        // inside would not split anything in OpenCascade, so it is extended well past the Face.
        let cutter:AnyShape = other;
        if (this.type === 'Face' && other?.type === 'Edge' && (other as any).edgeType?.() === 'Line')
        {
            const reach = this.bbox().maxSize() * 2 + (other as any).length();
            cutter = ((other as any)._extended(reach, 'start') as any)._extended(reach, 'end');
        }
        const splitResult = this._splitted(cutter);
        if(Shape.isShape(splitResult))
        {
            console.warn('Shape::cutoffBy: No result. Are the Shapes overlapping? Returned original Shape');
            return this;
        }
        else {
            (splitResult as ShapeCollection).sort((a,b) => (b.area() || b.length()) - (a.area() || a.length()))
            const result = (!keepSmallest) ? splitResult[0] : splitResult[1];

            if(result.type !== this.type)
            {
                this.replaceShape(result);
            }
            else {
                this._updateFromOcShape(result._ocShape);
            }
        }

        return this;
    }

    /** Trim this Shape with an axis-aligned plane - the same as cutoff() */
    trim(axisNormal:MainAxis, level?:number, smallest?:boolean):this;
    /** Trim this Shape with another Shape - the same as cutoffBy() */
    trim(other:AnyShape, keepSmallest?:boolean):this;
    /** Trim this Shape, like meshup's Mesh.trim(), Polygon.trim() and Curve.trim():
     *  - `trim(other, keepSmallest?)`: cut by another Shape and keep a piece - see cutoffBy()
     *  - `trim(axisNormal, level?, smallest?)`: cut by the plane `{ <axis> = level }` - see cutoff() */
    trim(otherOrAxis:AnyShape|MainAxis, keepOrLevel?:boolean|number, smallest?:boolean):this
    {
        return isMainAxis(otherOrAxis)
            ? this.cutoff(otherOrAxis, keepOrLevel as number, smallest)
            : this.cutoffBy(otherOrAxis, keepOrLevel as boolean);
    }


    //// ALIGNMENTS WITH OTHER SHAPES ////

    _alignPerc(a:Alignment='center'):Array<number>
    {
        return (!isPointLike(a)) ? 
                this._alignStringToAlignPerc(a as string) : 
                new Point(a).toArray();
    }

    /** Position of an alignment on this Shape: start or end of a linear Shape, otherwise a point on its bbox */
    _alignPosition(a:Alignment='center'):Vector
    {
        return (['start', 'end'].includes(a as string) && isLinearShape(this))
            ? this.pointAtAlignment(a).toVector()
            : this.bbox().getPositionAtPerc(this._alignPerc(a)).toVector();
    }

    /** 
     *  Align a given Shape to another by supplying a pivot for current Shape, another Shape and the alignment
     *  For the pivot and alignment you can supply either a string with the combinations of sides (left,right,front,back,bottom,top)
     *  or a array of percentage offsets to [left,front,bottom] corner or Shape
     *  and for linear Shapes (Edge,Wire) also start and end
     */
    @checkInput(['AnyShape',['Pivot','center'],['Alignment', 'center']],['auto','auto','auto'])
    align(other:AnyShape, pivot?:Pivot, alignment?:Alignment):this
    {
        const fromPosition = this._alignPosition(pivot);
        const toPosition = other._alignPosition(alignment); // alignment inside other Shape

        this.move(toPosition.subtracted(fromPosition));

        return this;
    }

    /** Alias for align */
    @checkInput(['AnyShape',['Pivot','center'],['Alignment', 'center']],['auto','auto','auto'])
    alignTo(other:AnyShape, pivot?:Pivot, alignment?:Alignment):this
    {
        return this.align(other, pivot, alignment);
    }


    @checkInput('Alignment', 'auto')
    _alignStringToAlignPerc(alignment:Alignment): Array<number>
    {
        const ALIGNMENT_TO_AXIS_OFFSET = {
            left : { axis : 'x', perc : 0.0},
            right : { axis : 'x', perc : 1.0},
            front : { axis : 'y', perc : 0.0},
            back : { axis : 'y', perc : 1.0},
            bottom : { axis : 'z', perc : 0.0},
            top : { axis : 'z', perc : 1.0},
        }
        const AXIS_TO_INDEX: {[key:string]:number} = { 'x' : 0, 'y' : 1, 'z' : 2 };
        const DEFAULT_ALIGNMENT: Array<number> = [0.5,0.5,0.5];

        if (!alignment)
        {
            return DEFAULT_ALIGNMENT;
        }

        alignment = (alignment as string).toLowerCase();
        const alignmentPerc = [...DEFAULT_ALIGNMENT];

        for (const [alignKey, alignConf] of Object.entries(ALIGNMENT_TO_AXIS_OFFSET))
        {
            if ( alignment.includes(alignKey) )
            {
                alignmentPerc[AXIS_TO_INDEX[alignConf.axis]] = alignConf.perc;
            }
        }

        return alignmentPerc;
    }

    /** Returns Point at percentage of Shape Bbox */
     @checkInput('PointLike', Vector) 
    _pointAtPerc(uvw:PointLike):Point
    {
        const uvwv = uvw as Vector; // auto converted
        const shapeBboxDiagonal:Vertex|Edge = this.bbox().diagonal();

        const diagonalVec = (shapeBboxDiagonal instanceof Edge ) ? 
                                shapeBboxDiagonal.direction(): 
                                new Vector(0,0,0);

        const startVec = this.bbox().corner('leftfrontbottom').toVector();

        const pointAt = startVec.added( diagonalVec.scaled(uvwv)).toPoint();

        return pointAt;
    }

    /** Get a Point at a specific alignment (topbottom, left etc) */
    @checkInput([['Alignment',SHAPE_ALIGNMENT_DEFAULT]], ['auto'])
    pointAtAlignment(alignment:Alignment='center'):Point
    {
        // start and end on linear Shapes
        if ( ['start', 'end'].includes(alignment as string) && isLinearShape(this))
        {
            return this[alignment as keyof AnyShape]().toPoint();
        }
        else {
            const alignmentPerc:Array<number> = this._alignStringToAlignPerc(alignment);
            return this._pointAtPerc(alignmentPerc)
        }
    }

    //// CONTEXT PREDICATES ////

    @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
    intersects(other:PointLikeOrAnyShapeOrCollection):boolean
    {
        let intersections = this._intersections(other);
        
        return intersections != null && intersections.length > 0; // NOTE: all intersections return ShapeCollection
    }
    
    /** Returns the shared Shape between two Shapes (private) */
    @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
    _intersections(others:PointLikeOrAnyShapeOrCollection):AnyShapeCollection // NOTE: we call it intersections() because user needs to expect multiple results
    {
        /**  
         *   IMPORTANT: OC does not offer a generic interface (unlike GEOS/JTS): we need to check the types and implement some special algorithms
         *   We tried a lot of things. Within specific Shapes there are specific methods ( Edge <-> Edge ) - these might be faster
         *   But for simplicy we decided on combined two methods:
         *      + _intersectionSection - using BRrepAlgoAPI_Section - for all Shapes that lower hierarchy than Face ( Vertex, Shapes )
         *      + _intersectionCommon - using BrepAlgoAPI_Common - if both Shapes are a Face or higher
         **/
        
        const TYPES_FOR_SECTION =  ['Vertex', 'Edge', 'Wire'];
        
        if(isPointLike(others))
        {
            others = new Point(others as Point)._toVertex(); 
        }

        if(isAnyShapeCollection(others))
        {
            let otherCollection = others as ShapeCollection;
            return otherCollection._intersections(this as any); // TODO: fix TS typing
        }
        
        if (TYPES_FOR_SECTION.includes(this.type) && TYPES_FOR_SECTION.includes((others as AnyShape).type))
        {
            return this._intersectionsSection(others as AnyShapeOrCollection);
        }
        else
        {
            // IMPORTANT: from intersections with Faces onward ( Shells, Solids ) the BRepAlgoAPI_Common_3 algorithm works 
            return this._intersectionsCommon(others as AnyShapeOrCollection);
        }  
    }

    /** Returns the shared Shape between two Shapes */
    //@addResultShapesToScene
    @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
    @sceneAdd
    intersections(others:PointLikeOrAnyShapeOrCollection):AnyShapeCollection // NOTE: we call it intersections() because user needs to expect multiple results
    {
        return this._intersections(others);
    }

    /** The single shared Shape between this Shape and other(s) - the singular of
     *  intersections(). Like intersections() the result is a NEW Shape that is added to the
     *  active layer; this Shape is left untouched. Use intersect() to replace this Shape by
     *  the intersection instead. */
    @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
    @sceneAdd
    intersection(others:PointLikeOrAnyShapeOrCollection):AnyShape
    {
        let i = this._intersections(others)?.first();
        return (!i) ? null : i;
    }

    @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
    _intersection(others:PointLikeOrAnyShapeOrCollection):AnyShape
    {
        let i = this._intersections(others)?.first();
        return (!i) ? null : i;
    }


    /** Return first Shape of intersections and replace current Shape */
    //@addResultShapesToScene
    @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
    intersect(others:PointLikeOrAnyShapeOrCollection):AnyShape
    {
        let intersections = this._intersections(others);
        if (intersections)
        {
            let newShape = intersections.first();
            this.replaceShape(newShape);
            return newShape;
        }
        return null;
    }

    /** Calculate intersection with Section algorithm: This works for all Shape types but only returns Vertices or Edges */
    @checkInput('AnyShapeOrCollection', 'auto')
    _intersectionsSection(other:AnyShapeOrCollection):AnyShapeCollection
    {
        if(other instanceof ShapeCollection)
        {
            console.error('Shape::_intersectionSection: intersection with ShapeCollection not implemented yet!');
            return null;
        }

        // if Shapes are the same instance return itself (OC returns null)
        if(this.same(other))
        {
            return new ShapeCollection(this);
        }

        // OC docs: https://dev.opencascade.org/doc/refman/html/class_b_rep_algo_a_p_i___section.html#a5980af65e4ecfd71403072430555eaf4
        const ocSectionBuilder = new this._oc.BRepAlgoAPI_Section_3(this._ocShape, other._ocShape, false); // PerformNow
        ocSectionBuilder.SetNonDestructive(true);
        ocSectionBuilder.SetFuzzyValue(0.1);
        ocSectionBuilder.Build(new this._oc.Message_ProgressRange_1());

        /* NOTE: we can actually have a lot of result types here: 
            - single Shapes: Vertex or Edges
            - multiple Shapes extracted from ShapeCompound
            
            Use the magic of ShapeCollections to bring all those into one API

        */

        const intersected = new Shape()._fromOcShape(ocSectionBuilder.Shape()); // _fromOcShape: can return AnyShape or ShapeCollection or null
        return (intersected == null) ? null : new ShapeCollection(intersected); // even a ShapeCollection as arg is flattened
    }

    /** Calculate intersection between Shapes ( from Face onward ) based on Common algoritm */
    @checkInput('AnyShapeOrCollection', 'auto')
    _intersectionsCommon(other:AnyShapeOrCollection):AnyShapeCollection
    {
        if(other instanceof ShapeCollection)
        {
            console.error('Shape::_intersectionsCommon: intersection with ShapeCollection not implemented yet!');
            return null;
        }

        const intersectedCommon = new this._oc.BRepAlgoAPI_Common_3(this._ocShape, (other as AnyShape)._ocShape, new this._oc.Message_ProgressRange_1());
        intersectedCommon.SetOperation( this._oc.BOPAlgo_Operation.prototype.constructor.BOPAlgo_COMMON );
        intersectedCommon.SetFuzzyValue(0.1);
        intersectedCommon.Build(new this._oc.Message_ProgressRange_1());

        const intersected = new Shape()._fromOcShape(intersectedCommon.Shape()); // can be a single Shape or ShapeCollection or null

        // It looks like this also does not work if intersection of Faces is a Vertex or Edges: backup with the Section method
        return (intersected === null) ? this._intersectionsSection(other) : new ShapeCollection(intersected);        
    }

    /** Tests if two Shape overlap: meaning the two Shapes have at least on Vertex in common  */
    @checkInput('AnyShape', 'auto')
    overlaps(other:AnyShape):boolean 
    {
        return (this._intersections(other) != null ) ? true : false;
    }

    /** Get amount of overlap [0-1] between this shape and given other */
    @checkInput('AnyShape', 'auto')
    overlapPerc(other:AnyShape):number
    {
        let overlappingVolume = 0.0;
        const intersections = this._intersections(other);
        // NOTE: Shapes can have multiple intersections
        if(!intersections){  return overlappingVolume; }

        intersections.forEach(intersectionShape => 
        {
            overlappingVolume += intersectionShape.volume();
        })

        const thisVolume = this.volume();
        return (thisVolume) ? overlappingVolume / this.volume() : 0.0; // avoid divide by zero
    }

    /** Test if a one Shape completely contains the other. 
     *  If other is ShapeCollection test if all its Shapes are contained by current Shape 
     * */
    /* !!!! IMPORTANT: This is not tolerance proof
        Can we use something like maxDistance()?
        or: BRepExtrema_DistShapeShape

        TODO: optimize this for performance. It's slow!
    */
    @checkInput('AnyShapeOrCollection', 'auto')
    contains(other:AnyShapeOrCollection):boolean
    {
        let others = new ShapeCollection(other);
        let intersectionShapes = this._intersections(others);

        return intersectionShapes.equals(others)
    }

    /** Check if this Shape is parallel with the other - the specific meaning of this is different for each Shape Type */
    @checkInput('AnyShape', 'auto')
    parallel(other:any):boolean
    {
        console.warn(`Shape::parallel: Parallel is not implemented for this Shape of type ${this.type}. It probably does not make sense`);
        return false;
    }

    /** Cast a 'Ray' (infinite Line) towards the Shape and Link information ( the hit point and support topography: Vertex, Edge, Face) */
    @checkInput('Edge', 'auto')
    raycast(ray:IEdge):Link
    {
        const SCAN_LENGTH = 1000;

        let rayEdge = ray._extended(SCAN_LENGTH); // BEWARE: make a copy: or it will interfere with rendering!

        let closestIntersection:Vertex = null;
        let closestDistance:number = null;
        let closestSupportEdge:IEdge = null;
        
        this.edges().forEach( e => 
        {
            const curEdge = e as Edge;
            let intersections = rayEdge._intersections(curEdge);
            if (intersections != null)
            {
                let firstShape = intersections.first();
                if(intersections.first() instanceof Edge)
                {
                    // edge of Shape is overlapping with rayEdge: don't add this Edge: It's not in view
                }
                else 
                {
                    // first iteration
                    if ( (firstShape as Vertex).equals(curEdge.start()) || (firstShape as Vertex).equals(curEdge.end()))
                    {
                        // !!!! ONLY WORKS FOR STRAIGHT EDGES !!!!
                        // we hit an Edge directly on it's start or end Vertices
                        console.warn(`Shape::raycast: Hit on a Vertex: Counts as no hit!`);
                    }
                    else 
                    {
                        if (closestIntersection == null)
                        {
                            closestIntersection = (firstShape as Vertex);
                            closestDistance = rayEdge.start().distance(firstShape as Vertex);
                            closestSupportEdge = curEdge;
                        }
                        else {
                            let d = (firstShape as Vertex).distance(rayEdge.start());
                            if (closestDistance >  d){
                                closestDistance = d;
                                closestIntersection = (firstShape as Vertex);
                                closestSupportEdge = curEdge;
                            }
                        }
                    }
                }

            }
        })

        if (closestIntersection == null)
        {
            console.warn(`Shape::raycast: No hit found!`)
            return null;
        }

        // we pack all information in a Link
        let link:Link = {
            from: rayEdge.start().toPoint(),
            to: closestIntersection.toPoint(),
            fromSupport: rayEdge.start(),
            toSupport: closestSupportEdge,
            fromParams: null,  // TODO
            toParams: null, // TODO
            distance: closestDistance
        } 

        return link;
    }

    //// REPEATING SHAPES AND GENERATING ONES ////

    /** 
     *  Populate Shape (linear: Edge/Wire, planar: Face, Shell and solid) with Vertices
     *  Resulting Vertices include start and end Vertices
     */
    @checkInput( [ [Number,10] ], [ Number] )
    populated(num?:number):AnyShapeCollection 
    {
        // This method get overriden by subclasses - otherwise show error message!
        console.error(`Shape::populate: **** TO BE IMPLEMENTED ****. Sorry population does not yet work with Shape type "${this.type}"!`);
    
        return null;
    }

    /** Copy this Shape on a 3D array, the mesh kernel's way (meshup Mesh.array):
     *   @param sizes   number of copies along [x, y, z] (default [2, 2, 1]); floored, at least 1
     *   @param offsets distance between copy origins along [x, y, z]. Default: this Shape's
     *                  bbox extent on each axis, so the copies sit side by side.
     *  The original is the copy at [0,0,0]; copies are named `${name}${x+1}${y+1}` like meshup. */
    @sceneAdd
    @checkInput([ ['PointLike', [2,2,1] ], ['PointLike', null] ], ['Point', 'Point'])
    array(sizes?:PointLike, offsets?:PointLike):AnyShapeCollection
    {
        const s = sizes as Point;
        const [nx,ny,nz] = gridCounts([s.x, s.y, s.z], 'Shape::array()');
        const bb = this.bbox();
        const off = (offsets as Point) ?? new Point(bb.width(), bb.depth(), bb.height());

        const name = this.name(); // before the first copy (this) is renamed
        const shapes = new ShapeCollection();
        for (let x = 0; x < nx; x++){
        for (let y = 0; y < ny; y++){
        for (let z = 0; z < nz; z++)
        {
            const first = (x === 0 && y === 0 && z === 0);
            const shape = first ? this : this.copy(false); // the decorator places the copies in the scene
            shape.move(x * off.x, y * off.y, z * off.z);
            shape._nameInGrid(name, x, y, z, nz);
            shapes.add(shape);
        }}}
        return shapes;
    }

    /** Copy Shape a number of times by spacing by a certain offset Vector  */
    @checkInput([ Number, 'PointLike' ], [Number, 'Vector'])
    _array1D(size:number, offset:PointLike):AnyShapeCollection
    {
        const shapes = new ShapeCollection();
        shapes.add(this) // Don't include original Shape (start at index 1), but do add to array
        for(let i = 1; i < size; i++) 
        {
            const newShape = this.copy(false).move( (offset as Vector).scaled(i)); // offset is auto converted
            shapes.add(newShape);
        }

        return shapes;
    }

    /** Alias for array along x-axis */
    @checkInput([[Number, 5],[Number, 100]], [Number, Number])
    arrayX(size?:number, offset?:number)
    {
        return this._array1D(size, new Vector(1,0,0).scale(offset))
    }

    /** Alias for array along y-axis */
    @checkInput([[Number, 5],[Number, 100]], [Number, Number])
    arrayY(size?:number, offset?:number)
    {
        return this._array1D(size, new Vector(0,1,0).scale(offset))
    }

    /** Alias for array along z-axis */
    @checkInput([[Number, 5],[Number, 100]], [Number, Number])
    arrayZ(size?:number, offset?:number)
    {
        return this._array1D(size, new Vector(0,0,1).scale(offset))
    }

    /** Copies a Shape along a linear path */
    @checkInput(['LinearShape', Number, Boolean], ['auto','auto','auto'])
    arrayAlong(path:IEdge|Wire, num:number, align:boolean=false)
    {
        if( !['Edge','Wire'].includes(path.type))
        {
            // another path Shape then a linear one
            console.error(`Shape::arrayAlong: Sorry for not this can only work on an Edge or a Wire path! Given a ${this.type}`);
            return this;
        }

        let arrayCollection = new ShapeCollection();
        let verticesOnPath:AnyShapeCollection = path.populated(num);

        verticesOnPath.forEach( v => 
        {
            const curVert = v as Vertex;
            let newShape = this.copy().moveTo(curVert) as Shape;
            arrayCollection.add(newShape);
            // align to path
            // !!!! VERY SLOW !!!!
            if(align)
            {
                let normalAtVertex = path.normalAt(curVert);
                newShape.alignByPoints(
                        [ newShape.center(),newShape.center().add([1,0,0])], // x-axis
                        [ curVert,curVert.toVector().add(normalAtVertex)],
                    )
            }
        });

        return arrayCollection;
    }

    //// SHAPECOLLECTION API ////
    /** TODO: offer some forgiveness for treating a Shape like a ShapeCollection? 
     *      - filter
     *      - first()
    */
    

    //// UTILS ////

    /** Get all geometries in this shape, you can specify the types (Vertex, Edge, Wire etc) */
    @checkInput('ShapeType', 'auto')
    _getEntities(type:ShapeType):AnyShapeCollection
    {
        if (this.isEmpty())
        { 
            console.warn('Shape::_getEntities: Cannot give entities of empty Shape!');
            return null;
        }
        
        let ocShapes:Array<any> = this._getOcShapesByType(this._ocShape, type);
        let shapes:Array<Shape> = [];

        ocShapes.forEach( ocShape => {
            // round=false: keep the sub-shape as it is in this Shape (see _fromOcShape)
            let specifiedShape = this._fromOcShape(ocShape, false) as any;  // NOTE: avoid TS errors
            // NOTE: we keep track of main Shape in _parent
            specifiedShape._parent = this;
            // and of the host, so `box().faces().first().edges().select('E||left').dim()` still
            // reaches the annotator — meshup's sceneCarry propagates the same way
            if (specifiedShape._modeler == null && this._modeler){ specifiedShape._modeler = this._modeler; }
            if (specifiedShape._scene == null && this._scene){ specifiedShape._scene = this._scene; }
            shapes.push(specifiedShape as Shape);
        });

        let shapeCollection = new ShapeCollection(shapes);

        return shapeCollection;
    }

    /** Get all subshapes of given type and those of lower types */
    _getEntitiesDownFromType(type:ShapeType):AnyShapeCollection
    {
        const SHAPE_TYPES_DOWN = ['Solid', 'Shell', 'Face', 'Wire', 'Edge', 'Vertex'];
        let selectTypes = SHAPE_TYPES_DOWN.slice(SHAPE_TYPES_DOWN.indexOf(type));
        let subShapes = new ShapeCollection();
        selectTypes.forEach(subShapeType => {
            subShapes.add(this._getEntities(subShapeType as ShapeType))
        })
        return subShapes;
    }

    /** Returns type of Shape in Archiyou class name: Vertex, Edge, Wire, Face, Shell etc */
    _shapeTypeEnumLookup(i:any):any
    {
        // see OC type enum: https://dev.opencascade.org/doc/occt-7.4.0/refman/html/_top_abs___shape_enum_8hxx.html#a67b8aa38656811eaee45f9df08499667
        // We patched this in for Opencascade.js 2.0
        
        if (!Number.isInteger(i))
        {
            // probably a OC type enum
            try 
            {
                i = i.value;
            }
            catch (e)
            {   
                // do nothing
            }
        }

        return this.OC_SHAPE_ENUM_TO_CLASSNAME[i];
        
    }

    /** 
     * Make specific from general Shape
     * @param shape: oc.TopoDS_Shape
     * 
     **/
    _makeSpecificOcShape(ocShape:any, type:string=null):any // TODO: OC typing
    {
        const OC_CONSTUCTOR_BY_TYPE:{[key:string]:any} = {
            'Vertex' : this._oc.TopoDS.prototype.constructor.Vertex_1,
            'Edge' : this._oc.TopoDS.prototype.constructor.Edge_1,
            'Wire' : this._oc.TopoDS.prototype.constructor.Wire_1,
            'Face' : this._oc.TopoDS.prototype.constructor.Face_1,
            'Shell' : this._oc.TopoDS.prototype.constructor.Shell_1,
            'Solid' : this._oc.TopoDS.prototype.constructor.Solid_1,
        }

        const OC_SHAPE_TYPE_CLASSES:{[key:string]:any} = {
            'Vertex' : this._oc.TopoDS_Vertex,
            'Edge' : this._oc.TopoDS_Edge,
            'Wire' : this._oc.TopoDS_Wire,
            'Face' : this._oc.TopoDS_Face,
            'Shell' : this._oc.TopoDS_Shell,
            'Solid' : this._oc.TopoDS_Solid,
        }

        if(!type)
        {
            type = this.type;
        }

        // already the right instance
        if (ocShape instanceof OC_SHAPE_TYPE_CLASSES[type])
        {
            return ocShape;
        }

        if(!OC_CONSTUCTOR_BY_TYPE[type])
        {
            console.error(`Shape::_makeSpecificOcShape: Unknown type ${type}`);
            return null;
        }

        // avoid special cases where we got an Compound ocShape
        let ocShapeType = this._getShapeTypeFromOcShape(ocShape);

        if (ocShapeType === 'Compound' || ocShapeType === 'CompSolid')
        {
            return ocShape; // return original - will be picked up by _fromOcShape
        }

        if (ocShapeType != type)
        {
            throw new Error(`Shape::_makeSpecificOcShape: Cannot force Shape type ${type} on OC Shape of type ${ocShapeType}.`);
        }

        let specificOcTypeShape = OC_CONSTUCTOR_BY_TYPE[type](ocShape); // return specific Shape
        
        return specificOcTypeShape;
    }

    /** Sometimes we get a Shape instance - we can update that to the specific Shape class  */
    specific():AnyShape
    {
        const SPECIFIC_CLASS_BY_TYPE:{[key:string]:any} = {  // TODO: OC typing
            'Vertex' : Vertex,
            'Edge' : Edge,
            'Wire' : Wire,
            'Face' : Face,
            'Shell' : Shell,
            'Solid' : Solid
        }
        const FROM_OC_FUNC:{[key:string]:string} = {
            'Vertex' : '_fromOcVertex',
            'Edge' : '_fromOcEdge',
            'Wire' : '_fromOcWire',
            'Face' : '_fromOcFace',
            'Shell' : '_fromOcShell',
            'Solid' : '_fromOcSolid',
        }

        let SpecificClass = SPECIFIC_CLASS_BY_TYPE[this.type];
        // !!!! IMPORTANT to call this function and not the generic _fromOcShape to set internal variables right !!!!
        let specificMakeFunc = FROM_OC_FUNC[this.type]; 

        let specificShape = new SpecificClass()[specificMakeFunc](this._makeSpecificOcShape(this._ocShape, this.type));

        return specificShape;
    }

    /** Sometimes we get a certain Shape with only one subshape: 
     *  like a Shell with only one Face, 
     *      - A Wire with only one Edge
     *      - An Edge with only one Vertex
     *   Then downgrade and return a new Shape
     *  */
    checkDowngrade():AnyShape
    {
        if(this instanceof Shell && this.faces().length == 1)
        {
            return new Face()._fromOcFace(this.faces().at(0)._ocShape); // faces() return ShapeCollection
        }
        else if(this instanceof Wire && this.edges().length == 1)
        {
            return new Edge()._fromOcEdge(this.edges().at(0)._ocShape);
        }
        else if(this instanceof Edge &&  this.vertices().length == 1 )
        {   
            return new Vertex()._fromOcVertex(this.vertices().at(0)._ocShape);
        }
        else {
            return this;
        }
    }

    /** Get the Shapes that this Shape consists of
     * 
     *  For example: Wire => [ Edge, Edge, Edge ]
     *                Shell => [ Face, Face ]
    */
    @checkInput('ShapeType', 'auto')
    getSubShapes(type:ShapeType):ShapeCollection
    {
        const TYPE_TO_FUNC:{[key:string]:string} = {
            'Vertex' : 'vertices',
            'Edge' : 'edges',
            'Wire' : 'wires',
            'Face' : 'faces',
            'Shell' : 'shells',
            'Solid' : 'solids',
         }

         return this[TYPE_TO_FUNC[type] as keyof Shape]();
    }

    
    /** Sometimes (for example in intersections) OCE returns a Compound Shape: Try to get real singular Shape */
    _extractShapesFromOcCompound(ocShape:any):AnyShapeOrCollection
    {
        let vertices = this._getOcShapesByType(ocShape, 'Vertex');
        let edges = this._getOcShapesByType(ocShape, 'Edge');
        let wires = this._getOcShapesByType(ocShape, 'Wire');
        let faces = this._getOcShapesByType(ocShape, 'Face');
        let shells = this._getOcShapesByType(ocShape, 'Shell');
        let solids = this._getOcShapesByType(ocShape, 'Solid');

        if (ocShape.IsNull() || ocShape.NbChildren() == 0)
        {
            //console.warn(`Shape::_extractShapesFromOcCompound: Encountered a empty OC Compound Shape! No Shape was created!`);
            return null;
        }
        else if (ocShape.NbChildren() == 1)
        {
            // clearly a Vertex
            if (edges.length == 0 && vertices.length == 1)
            {
                return this._fromOcShape(vertices[0]);
            }
            // clearly an Edge
            if (wires.length == 0 && edges.length == 1)
            {
                return this._fromOcShape(edges[0]);
            }
            // clearly a Wire
            if (faces.length == 0 && wires.length == 1)
            {
                return this._fromOcShape(wires[0]);
            }
            // clearly a Face
            if (faces.length == 1 && shells.length == 0)
            {
                return this._fromOcShape(faces[0]);
            }
            // clearly a Shell
            if (shells.length == 1 && solids.length == 0)
            {
                return this._fromOcShape(shells[0]);
            }
            // clearly a Solid
            if (solids.length == 1)
            {
                return this._fromOcShape(solids[0]);
            }
            else {
                console.error(`Shape::_extractShapesFromOcCompound: Cannot get real Shape in Compound!`);
                return null;
            }
            // TODO: more
        }
        else 
        {
            // we have multiple Shapes in this Compound
            // !!!! TODO: allow Compound Shape !!!!
            return this._shapeCollectionFromOcCompound(ocShape);
        }
    }

    _getOcShapesByType(ocShape:any, type?:string):Array<any> // TODO: OC typing
    {
          /* OC docs: 
                https://dev.opencascade.org/doc/occt-7.4.0/refman/html/class_top_exp___explorer.html 
                Also see about order of Vertices in Wire: https://dev.opencascade.org/content/exploring-vertices-topodsface
            */

          let ocShapeTypeEnum = (type) ? this.CLASSNAME_TO_SHAPE_ENUM[type] : this._oc.TopAbs_ShapeEnum.TopAbs_VERTEX; // all Shape types

          let shapeExplorer = new this._oc.TopExp_Explorer_2(ocShape, ocShapeTypeEnum, this._oc.TopAbs_ShapeEnum.TopAbs_SHAPE ); 
          
          let shapesHash:{[key:string]:boolean} = {}; // check to see if we got an specific entity already - TODO: OC typing
          let ocShapes = [];
  
          for (shapeExplorer.ReInit(); shapeExplorer.More(); shapeExplorer.Next()) 
          {
              let foundShape = shapeExplorer.Current(); // really make sure we have a specific OC shape like Shell etc, not TopoDS_Shape
              let hash = foundShape.HashCode(2147483647).toString();
              
              if(!shapesHash[hash])
              {
                let ocShape = this._makeSpecificOcShape(foundShape, type);
                ocShapes.push(ocShape)
                shapesHash[hash] = true; // really make sure we have a specific OC shape like Shell etc, not TopoDs_SHape
              }
          }

          return ocShapes;
    }


    _shapeCollectionFromOcCompound(ocShapeCompound:any)
    {
        /** OC Docs 
         * 
         *  - TopoDS_Iterator: https://dev.opencascade.org/doc/occt-7.4.0/refman/html/class_topo_d_s___iterator.html
        */

        if(ocShapeCompound.NbChildren() <= 1)
        {
            console.error(`Shape:: _shapeCollectionFromOcCompound: Given Shape is not a Compound or has no Shapes within!`)
            return null;
        }

        let ocShapeIterator = new this._oc.TopoDS_Iterator_2(ocShapeCompound, true, true);
        let shapes = []; // gather AY Shapes here to form ShapeCollection

        while(ocShapeIterator.More())
        {
            let curOcShape = ocShapeIterator.Value();
            let shape = new Shape()._fromOcShape(curOcShape);
            shapes.push(shape);

            ocShapeIterator.Next()
        }

        if (shapes.length == 0)
        {
            console.error(`Shape::_shapeCollectionFromOcCompound: No Shapes in Compound detected!`);
        }

        return new ShapeCollection(shapes);

    }

    /** Check is a given string is a axis */
    _checkAxis(axis:string):boolean
    {
        const AXIS = ['x','y','z'];
        axis = axis.toLowerCase(); // don't care about capitalization
        axis = axis.replace('-', '');  // don't care about the minus sign
        if (!AXIS.includes(axis))
        {  
            console.error(`Shape::_checkAxis: Wrong axis. You supplied "${axis}" but only one of these : (${AXIS.join(',')}) are allowed!`);
            return false;
        }

        return true;
    }

    //// SELECTORS ////

    /** 
     *   Select parts of this Shape
     *
     *   examples: 
     *       cube.select('Edges|Z')
     *       cube.select('F>|front and F>|back) - multiple
     *   
     */
    @checkInput(String,'auto')
    select(selectString:string=null):AnyShape|AnyShapeCollection // NOTE: always return ShapeCollection for clarity
    {
        let selectedShapes:AnyShapeCollection = new Selector(this).select(selectString);
        selectedShapes.forEach((ss) => ss._parent = this); // keep reference to parent Shape: TODO: Shall we recurve to find top parent (if any) ?

        return selectedShapes.checkSingle(); // return either ShapeCollection or single Shape
    }

    _axisAndPlanesToVector(axis:string):Vector
    {
        const AXIS_TO_VEC = {
            'x' : [1,0,0],
            'y' : [0,1,0],
            'z' : [0,0,1],
            'xy' : [0,0,1],
            'yz' : [1,0,0],
            'xz' : [0,1,0],
        }

        if ( (typeof axis) != 'string')
        {
            console.warn(`Shape::_axisAndPlanesToVector: Please supply a axis string: Use one of these: (${Object.keys(AXIS_TO_VEC).join(',')})`);
            return null;
        }

        axis = axis.toLowerCase().replace('-', ''); // remove minus sign also
        let vArr = AXIS_TO_VEC[axis];
        if (!vArr)
        {
            console.warn(`_axisAndPlanesToVector: Unknown axis given: "${axis}! Use one of these: (${Object.keys(AXIS_TO_VEC).join(',')})`);
            return null;
        }

        let vec = new Vector().fromAll(vArr);

        // use can also reverse with minus sign
        if(axis.includes('-'))
        {
            vec.reverse();
        }

        return vec;
        
    }

    /** Selector: ParallelTo 
        @param to - string with axis name (X|Y|Z) or Array with coords [X,Y,Z]
    */
    _selectorParallelTo(shapes:AnyShapeCollection, to:MainAxis|CoordArray):AnyShapeCollection
    {
        let toVec:Vector = (Array.isArray(to)) ? new Vector((to as Array<number>)) : this._axisAndPlanesToVector(to as string);

        let selectedShapes = (shapes.filter( s => s.parallel(toVec)));

        return new ShapeCollection(selectedShapes)
    }

    /** Selector: BiggestAlongAxis 
        Selects the Shape(s) that has the biggest coordinate along a certain axis - we use center and max
        @param alongAxis: x,y or z or -x,-y,-z
    */
    // TODO: //@checkInput (own SelectorInput Type?)
    // TODO: NEEDS REFACTOR
    _selectorDistanceAlongAxis(shapes:AnyShapeCollection, alongAxis:string):AnyShapeCollection
    {
        if (shapes.length == 0 || !this._checkAxis(alongAxis))
        {
            return null;
        }

        alongAxis = alongAxis.toLowerCase();
        let minus = alongAxis.includes('-');
        alongAxis = alongAxis.replace('-', '');

        let sortedShapes:Array<AnyShape> = shapes._copy().sort( (s1,s2) => {
            let m1 = s1.max()[alongAxis] + s1.center()[alongAxis]; // NOTE: working only with max gives not really what we want
            let m2 = s2.max()[alongAxis] + s2.center()[alongAxis];

            return (!minus) ? (m2 - m1) : (m1 - m2); // descending order when not minus otherwise reverse
        }).all();  // convert to real array for robustness
        
        // We can actually have multiple Shapes that have the same max coordinate
        let selectedShapes = new ShapeCollection();
        let prevFurthest = null;
        for (let i = 0; i < sortedShapes.length; i++)
        {    
            let curShape = sortedShapes[i];
            let curFurthest = curShape.max()[alongAxis] + curShape.center()[alongAxis]

            if (i == 0 || curFurthest == prevFurthest)
            { 
              selectedShapes.add(curShape);
              prevFurthest = curFurthest;
            }
            else {
                break; 
            }
        }

        return selectedShapes;
    }
    
    @checkInput(['ShapeCollection', 'MainAxis'],['auto', 'auto'])
    _selectorOuterAlongAxis(shapes:AnyShapeCollection, alongAxis:MainAxis):AnyShapeCollection
    {
        return this._selectorDistanceAlongAxis(shapes, alongAxis);
    }   

    @checkInput(['ShapeCollection', 'MainAxis'],['auto', 'auto'])
    _selectorSmallestAlongAxis(shapes:AnyShapeCollection, alongAxis:MainAxis):AnyShapeCollection
    {
        return this._selectorDistanceAlongAxis(shapes, '-' + alongAxis);
    }

    /** Selects all Shapes that have positive coordinates along given axis */
    @checkInput(['ShapeCollection', 'MainAxis'],['auto', 'auto'])
    _selectorPositiveOnAxis(shapes:AnyShapeCollection, axis:MainAxis):AnyShapeCollection
    {
        return new ShapeCollection(shapes.filter( shape => shape.min(axis) >= 0 )); // force returning ShapeCollection
    }

    /** Selects all Shapes that have negative coordinates along given axis */
    @checkInput(['ShapeCollection', 'MainAxis'],['auto', 'auto'])
    _selectorNegativeOnAxis(shapes:AnyShapeCollection, axis:MainAxis):AnyShapeCollection
    {
        return new ShapeCollection(shapes.filter( shape => shape.max(axis) < 0 )); // force returning ShapeCollection
    }

    /** Selects shapes of a certain subtype  */
    @checkInput(['ShapeCollection',String], ['auto','auto'])
    _selectorOfsubtype(shapes:AnyShapeCollection, subType:string):AnyShapeCollection
    {
        const SHAPE_SUBTYPES = {
            'Edge' : { method: 'edgeType', values: ['Line', 'Circle', 'Ellipse', 'Hyperbola', 'Parabola', 'BezierCurve', 'BSplineCurve', 'OffsetCurve', 'OtherCurve'] },
            'Wire' : { method: 'wireType', values: ['Planar', 'Closed', 'PlanarClosed', 'Rect', 'OtherWire']},
            'Face' : { method : 'faceType', values: ['Planar', 'Curved'] },
            // 'Shell' - TODO
            'Solid' : { method: 'solidType', values: ['Box','Sphere','Cone','Cylinder'] }
        }

        let targetShapeType = null; // the main Shape Type belonging to given subtype
        for ( const [shapeType,subTypeSetting] of Object.entries(SHAPE_SUBTYPES) )
        {
            let subTypeValues = subTypeSetting.values.map( v => v.toLowerCase()); // case-insensitive
            if (subTypeValues.includes(subType.toLowerCase()))
            {
                targetShapeType = shapeType;
                break;
            }
        }

        if (!targetShapeType)
        {
            let allSubTypes = [];
            Object.values(SHAPE_SUBTYPES).forEach(o => allSubTypes = allSubTypes.concat(o.values))
            console.error(`Shape::_selectorOfSubType: Cannot find subType "${subType}". Choose one of the following: (${allSubTypes.join(',')})`);
            return null;
        }
        
        let selectedShapes = shapes.getShapesByType(targetShapeType).filter( shape => 
            {
                let curShapeSubType = shape.subtype();
                if (curShapeSubType)
                {
                    // NOTE: case-insensitive. A Rect is a planar closed Wire too
                    return curShapeSubType.toLowerCase() == subType.toLowerCase()
                        || (curShapeSubType === 'Rect' && subType.toLowerCase() === 'planarclosed');
                }
                else {
                    console.warn(`Shape::_selectorOfSubType: No subType on Shape type "${shape.type}"`);
                    return false;
                }
            });

        return new ShapeCollection(selectedShapes); // force collection (filter can return single)
        
    }

    /** Sort and select Shapes based on distance to a Point - this method combines closest or furthest */
    @checkInput(['ShapeCollection','PointLike'], ['ShapeCollection','Vector'])
    _selectorClosestOrFurtherstTo(shapes:AnyShapeCollection, to:PointLike, type:string='closest'):AnyShapeCollection
    {   
        let toVec = to as Vector // auto converted by //@checkInput

        let sortedShapes:Array<AnyShape> = shapes._copy().sort( (s1,s2) => 
        {
            return s1.distance(toVec._toVertex()) - s2.distance(toVec._toVertex()) // ascending
        }).all(); 


        // furthest is just reversed
        if (type != 'closest')
        {
            sortedShapes.reverse();
        }
        
        // We can actually have multiple Shapes that have the same distance
        let selectedShapes = new ShapeCollection();
        let prevDistance = null;
        for (let i = 0; i < sortedShapes.length; i++)
        {    
            let curShape = sortedShapes[i];
            let curDistance = curShape.distance(toVec._toVertex());

            if (i == 0 || curDistance == prevDistance)
            { 
              selectedShapes.add(curShape);
              prevDistance = curDistance;
            }
            else {
                break; 
            }
        }

        return selectedShapes;
    }

    @checkInput(['ShapeCollection', 'PointLike'], ['auto', 'Point'])
    _selectorClosestTo(shapes:AnyShapeCollection, to:PointLike):AnyShapeCollection
    {
        return this._selectorClosestOrFurtherstTo(shapes,(to as Point),'closest'); // to is auto converted to Point
    }

    @checkInput(['ShapeCollection', 'PointLike'], ['auto', 'Point'])
    _selectorFurthestTo(shapes:AnyShapeCollection, to:PointLike):AnyShapeCollection
    {
        return this._selectorClosestOrFurtherstTo(shapes,to as Point,'furthest'); // to is auto converted to Point
    }

    @checkInput(['ShapeCollection', 'SelectorPointRange'], ['auto', 'auto'])
    _selectorWithinRange(shapes:AnyShapeCollection, pointRange:SelectorPointRange):AnyShapeCollection
    {  
        const RANGE_OPERATORS = ['<', '>', '<=', '>=', '='];
        const RANGE_OPERATORS_TO_COMPARATORS = {
            '<' : (a,b) => a < b,
            '>' : (a,b) => a > b,
            '<=' : (a,b) => a <= b,
            '>=' : (a,b) => a >= b,
            '=' : (a,b) => a == b,
        }
        
        // test input
        if( !pointRange.point || !pointRange.operator || !pointRange.range || !Array.isArray(pointRange.point) || !isNumeric(pointRange.range) || !RANGE_OPERATORS.includes(pointRange.operator) )
        {
            console.error(`Shape::_selectorWithinRange: Invalid pointRange given: "${pointRange}". Please make sure you supply an Point [x,y,z], operator [<,>,<=,>=] and range value!`);
            return null;
        }

        const point = new Vector(pointRange.point);
        pointRange.range = Math.abs(pointRange.range); // negative range does not make sense
        const comparatorFunc = RANGE_OPERATORS_TO_COMPARATORS[pointRange.operator];
        const selectedShapes = new ShapeCollection(
                                shapes.filter( shape => comparatorFunc(shape.distance(point._toVertex()), pointRange.range )));

        return selectedShapes;

    }

    /** Selects the subshapes that are on - or, failing that, face - the given side(s) of this Shape's Bbox
     *  example: "V||fronttop"
     *
     *  Two passes, so that rotated Shapes give a useful answer too:
     *    1. flush: subshapes lying entirely on the requested bbox side plane(s). This is the
     *       common, axis-aligned case and is greedy (all Faces on the top plane are returned).
     *    2. facing: nothing is flush (a rotated box has no subshape parallel to its bbox), so
     *       take the subshapes that face the side most - Faces by normal, Edges/Vertices by
     *       how far they reach along the side direction. Equal scorers are all returned.
     *  A side selector therefore always returns at least one subshape, as long as this Shape
     *  has subshapes of the requested type at all.
     */
    @checkInput(['ShapeCollection', String], ['auto', 'auto'])
    _selectorSide(shapes:AnyShapeCollection, sidesString:string):AnyShapeCollection
    {
        const sides = this._sideKeywords(sidesString);
        const subShapes = shapes.toArray();

        if (sides.length === 0 || subShapes.length === 0)
        {
            console.warn(`Shape::_selectorSide: No sides in "${sidesString}" or no subshapes to select from. No shapes selected!`);
            return new ShapeCollection();
        }

        const flush = this._sideFlushShapes(subShapes, sides);
        const selectedShapes = new ShapeCollection(
            (flush.length > 0) ? flush : this._sideFacingShapes(subShapes, sides));

        return selectedShapes;
    }

    //// SIDE SELECTOR HELPERS ////

    /** The side keywords used in a side string, e.g. 'left-front-bottom' → ['left','front','bottom'] */
    _sideKeywords(sidesString:string):Array<Side>
    {
        const s = (sidesString || '').toLowerCase();
        return SIDES.filter(side => s.includes(side)) as Array<Side>;
    }

    /** Outward unit direction of the given side(s): 'front' → -y, 'frontleft' → (-y-x) normalized */
    _sideDirection(sides:Array<Side>):Vector
    {
        return sides.reduce((dir,side) =>
            {
                const axisString = SIDE_TO_AXIS[side]; // like '-y'
                const axis = axisString.replace('-','');
                dir[axis] += (axisString.includes('-')) ? -1 : 1;
                return dir;
            }, new Vector(0,0,0)).normalize();
    }

    /** Tolerance for side comparisons, scaled to the size of this Shape */
    _sideTolerance():number
    {
        return SIDE_SELECTOR_TOLERANCE * Math.max(this.bbox().maxSize(), 1);
    }

    /** The subshapes that lie entirely on all the given bbox side planes (within tolerance) */
    _sideFlushShapes(subShapes:Array<AnyShape>, sides:Array<Side>):Array<AnyShape>
    {
        const bbox = this.bbox();
        const tolerance = this._sideTolerance();

        return subShapes.filter(subShape => sides.every(side =>
        {
            const axisString = SIDE_TO_AXIS[side]; // like '-y': the min bound of the y axis
            const axis = axisString.replace('-','');
            const bound = (axisString.includes('-')) ? bbox.min()[axis] : bbox.max()[axis];
            return subShape.vertices().toArray().every(v => Math.abs(v[axis] - bound) <= tolerance);
        }));
    }

    /** The subshapes facing the given side(s) most.
     *  Faces are ranked by how much their normal points that way (the Face *facing* the side),
     *  then - like Edges and Vertices - by how far they reach along the side direction.
     */
    _sideFacingShapes(subShapes:Array<AnyShape>, sides:Array<Side>):Array<AnyShape>
    {
        const dir = this._sideDirection(sides);
        let candidates = subShapes;

        if (subShapes[0]?.type === 'Face')
        {
            const alignment = (f:any) => f.normal().dot(dir);
            // Faces turned away from the side are no candidates - unless none is turned towards it
            // (a flat plate has no Face facing 'front'), then reach along the direction decides
            const facing = subShapes.filter(f => alignment(f) > SIDE_SELECTOR_TOLERANCE);
            candidates = this._sideBestScoring((facing.length) ? facing : subShapes, alignment, SIDE_SELECTOR_TOLERANCE);
        }

        return this._sideBestScoring(candidates, s => s.center().toVector().dot(dir), this._sideTolerance());
    }

    /** All subshapes whose score is the highest, ties (within tolerance) included */
    _sideBestScoring(subShapes:Array<AnyShape>, score:(s:AnyShape) => number, tolerance:number):Array<AnyShape>
    {
        const scores = subShapes.map(score);
        const best = Math.max(...scores);
        return subShapes.filter((_,i) => scores[i] >= best - tolerance);
    }

    /** Select Shapes that have _all_ vertices at a specific coordinate within a certain tolerance 
        NOTE: we might introduce a selector later where we select Shapes that intersect a certain coordinate plane
    */
    // TODO: //@checkInput
    _selectorAtAxisCoord(shapes:AnyShapeCollection, axisCoord:SelectorAxisCoord):AnyShapeCollection
    {
        let tolerance = axisCoord.tolerance || 0;

        let selectedShapes = new ShapeCollection(shapes.filter( shape => {
            // search negatively - when we encounter a Vertex not with that coordinate: quit 
            let vertexNotOnCoord = shape.vertices().toArray().find(v =>  !((v[axisCoord.axis] >= axisCoord.coord - tolerance) && (v[axisCoord.axis] <= axisCoord.coord + tolerance))  ) 
            return vertexNotOnCoord == undefined;
        }))

        return selectedShapes;
    }

    /** Select Shapes of which all the Vertices fit inside the given Bbox coordinates: We use Bbox.contains */
    // TODO: //@checkInput
    _selectorInBbox(shapes:AnyShapeCollection, bboxSelector: SelectorBbox):AnyShapeCollection
    {
        let bbox = new Bbox(bboxSelector.from, bboxSelector.to);
        
        let selectedShapes = new ShapeCollection(shapes.filter( shape => bbox.contains(shape ))).unique(); // avoid doubles (based on geometry)

        return selectedShapes;

    }

    /** Select SubShapes by index or indices */
    _selectorIndex(shapes:AnyShapeCollection,index: SelectorIndex):AnyShapeCollection
    {
        let selectedShapes = new ShapeCollection();
        shapes.forEach( (shape, i) => {
            if( index.indices.includes(i))
            {
                selectedShapes.add(shape);
            }
        });

        return selectedShapes;
    }

    //// !!!! TODO: DEPRECATE !!!!
    /** Sorts objects by distance in a certain axis (X,Y,Z) and direcion (- or +)
     * @param axisAndDirection - string with axis, direction and count: X, -Z - TODO num (unique results)[2] 
     */
    directionMinMaxSelector(shapes:AnyShapeCollection, axisAndDirection:string):AnyShape
    {
        const AXIS = ['x','y','z'];

        let axis = AXIS.find( a => axisAndDirection.toLowerCase().indexOf(a) != -1)
        let reverse = (axisAndDirection.indexOf('-') == -1) ? true : false;
        
        let sortedShapes = shapes.toArray().sort( (a,b) => a.center()[axis] - b.center()[axis] );

        if (reverse)
        {
            sortedShapes = sortedShapes.reverse();
        }
        
        return sortedShapes[0]; // TODO: count
    }

    /** Get the subshapes on a side of this Shape - the untyped version of the "||" selector.
     *  The subshape type follows from the side string: one side of a Solid is a Face,
     *  two sides ('frontleft') meet in an Edge, three ('frontlefttop') in a Vertex.
     *  Falls back to whatever faces the side when nothing lies flush on it (rotated Shapes).
     */
    @checkInput('String', 'auto')
    side(sidesString?:string):AnyShapeCollection|null
    {
        // A Vertex does not have sides
        if(this.type === 'Vertex')
        {
            console.warn(`Shape::side: Shape is a Vertex and has no sides: returned null!`);
            return null;
        }

        const sides = this._sideKeywords(sidesString);

        if(sides.length === 0)
        {
            console.error(`Shape::side: No valid sides in "${sidesString}". Use one or more of ${SIDES.join(',')}!`);
            return null;
        }

        // Highest order subshape first: 'front' on a Box is a Face, 'frontleft' an Edge
        for (const subShapes of [this.faces(), this.edges(), this.vertices()])
        {
            const flush = this._sideFlushShapes(subShapes.toArray(), sides);
            if(flush.length){ return new ShapeCollection(flush) }
        }

        // Nothing flush: what faces the side most (see _selectorSide)
        return this._selectorSide(this.faces(), sidesString);
    }

    /** Getting Side sub shapes that clearly overlaps Side of bbox 
     *  @param sideString combination of Sides. Example: 'lefttop'
     *  Deprecated due to bad results
    */
    @checkInput('String', 'auto')
    _getSideDeprecated(sidesString?:string):AnyShape|null
    {
        const SIDE_FUZZYNESS = 0.5;
        const SIDE_SCALE_FUZZYNESS = 1.02;
        const SEARCH_SORT_FUNC = ((a,b) => 
                a.center()._toVertex().distance(bboxSideShape.center()._toVertex()) 
                - b.center()._toVertex().distance(bboxSideShape.center()._toVertex()) );

        // We are looking for the same of as bboxSide type 
        let bboxSideShape = this.bbox().getSidesShape(sidesString); // can be Vertex, Edge or Face
        
        if(!bboxSideShape)
        {
            console.error(`Shape::_getSide: Failed to get a bbox for this Shape. Returned null`)
            return null;
        }

        /* We need to introduce some robustness for tolerances, 
           by introducing a certain 'thickness' to the BboxSideShape
           For now we do that on a per type basis
           We then order by overlap percentage 
        */
        let fuzzySideShape;
        switch(bboxSideShape.type)
        {
            case 'Face':
                fuzzySideShape = bboxSideShape._thickened(SIDE_FUZZYNESS, 'center' ).scale(SIDE_SCALE_FUZZYNESS); // Solid
                break;
            case 'Edge':
                // TODO: fuzzyness
                fuzzySideShape = bboxSideShape; // Edge
                break;
            case 'Vertex':
                fuzzySideShape = new Solid().makeSphere(SIDE_FUZZYNESS/2, (bboxSideShape as Vertex)); // Solid Sphere
                break;
            default:
                fuzzySideShape = bboxSideShape;
        }

        // Go from bigger to smaller subshapes
        const SHAPE_TYPES:Array<ShapeType> = ['Solid', 'Shell', 'Face', 'Wire', 'Edge', 'Vertex'];
        let curShapeType = bboxSideShape.type;
        let testShapes:AnyShapeCollection = this._getEntities(curShapeType);
        let evaluatedShapes:Array<any> = [];

        // optimize search by ordering on distance to bbox side shape
        testShapes.sort(SEARCH_SORT_FUNC);

        while(true)
        {
            testShapes.toArray().every( testShape => 
                {
                    let overlap = 0;
                    let size = 0;
                    if(fuzzySideShape.contains(testShape))
                    {
                        // direct match - end loop
                        overlap = 1.0;
                        evaluatedShapes.push({ shape: testShape, overlap: overlap, size: size });
                        return false; // quit loop
                    }
                    // Do extra effort of Faces
                    else 
                    {
                        // TODO: more shape types and a measure of overlap
                        if(testShape.type === 'Face')
                        {
                            let intersectingShape = fuzzySideShape._intersections(testShape)?.first();
                            if(intersectingShape)
                            {
                                size = testShape.area();
                                overlap = intersectingShape.area() / size;
                                evaluatedShapes.push({ shape: testShape, overlap: overlap, size: size });
                            }
                        }
                    }

                    return true;
                });
            
            if (evaluatedShapes.length > 0) // results for this shapeType
            {
                evaluatedShapes.sort( (a,b) => 
                {
                    let r = b.overlap - a.overlap;
                    if (r == 0)
                    {
                        r = b.size - a.size;
                    }
        
                    return r;
                })

                return evaluatedShapes[0]?.shape || null;
            }
            else 
            {
                // no results yet, test shapes of lower level type
                // optimize search by ordering on distance to bbox side shape
                curShapeType = SHAPE_TYPES[SHAPE_TYPES.indexOf(curShapeType) + 1];
                if (!curShapeType)
                {
                    return null; // end
                }
                testShapes = this._getEntities(curShapeType); // new testShapes to start new while loop
                // again sort
                testShapes.sort(SEARCH_SORT_FUNC);
            }
            
        }
    }


    //// MESH-KERNEL API PARITY ////
    /*  Methods the mesh kernel offers under these names. Scripts written against either kernel
        should not have to know which one is running, so brep answers to the same vocabulary.
        Where brep already has the concept under a different name, these are thin bridges. */

    /** Move by an offset. Mesh-kernel name for move(). */
    @checkInput('PointLike', 'Vector')
    translate(v:PointLike, ...args):this
    {
        return this.move(v as Vector);
    }

    /** Distance to another Shape or point. Mesh-kernel name for distance(). */
    distanceTo(other:PointLikeOrAnyShapeOrCollection):number
    {
        return this.distance(other);
    }

    /** A single number for "how big": the solid volume when meaningfully positive, otherwise
     *  the surface area. Matches the mesh kernel, where it is used to rank shapes — a flat
     *  shape has zero volume, so area is the right discriminator there. */
    size():number
    {
        const v = this.volume();
        return (v !== undefined && v > this._oc.SHAPE_TOLERANCE) ? v : this.area();
    }

    /** The Faces of this Shape. Mesh-kernel name (a meshup Mesh is made of polygons). */
    polygons():AnyShapeCollection
    {
        return this.faces();
    }

    /** The corner points of this Shape. */
    points():Array<Point>
    {
        return this.vertices().toArray().map((v:any) => v.toPoint());
    }

    /** Mesh-kernel name: a meshup Polygon/Curve answers toMesh() with a Mesh so `.edges()`,
     *  `.select()` and friends work on it, and a Mesh returns itself. A brep Shape already
     *  answers all of those, so it is its own mesh. */
    toMesh():this
    {
        return this;
    }

    /** Repeat this Shape on a 3D grid, spaced by `spacing` between bounding boxes.
     *  Counts are floored and clamped to at least 1, so grid(4,3,0) is a flat 4x3 grid in XY
     *  rather than an empty collection.
     *  Mesh-kernel parity — row() in up to three directions at once. */
    @checkInput([[Number,2],[Number,2],[Number,1],[Number,10]], ['auto','auto','auto','auto'])
    grid(cx?:number, cy?:number, cz?:number, spacing?:number):ShapeCollection
    {
        const [nx,ny,nz] = gridCounts([cx,cy,cz], 'Shape::grid()');
        const bbox = this.bbox();
        const step = [ bbox.width() + spacing, bbox.depth() + spacing, bbox.height() + spacing ];

        const name = this.name(); // before the first copy (this) is renamed
        const shapes = new ShapeCollection();
        for (let z = 0; z < nz; z++){
        for (let y = 0; y < ny; y++){
        for (let x = 0; x < nx; x++)
        {
            const first = (x === 0 && y === 0 && z === 0);
            const shape = first ? this : this.copy(false);
            shape.move(x * step[0], y * step[1], z * step[2]);
            shape._nameInGrid(name, x, y, z, nz);
            shapes.add(shape);
        }}}
        return shapes;
    }

    /** Name a row copy `${name}${i+1}` — the mesh kernel's scheme (meshup ShapeCollection._nameRow),
     *  so the scene reads `stud1, stud2, …` on both kernels. No-op for an unnamed source. */
    _nameInRow(sourceName:string|undefined, i:number):this
    {
        if (sourceName) { this.name(`${sourceName}${i + 1}`); }
        return this;
    }

    /** Name a grid/array copy `${name}${x+1}${y+1}` (plus `${z+1}` when the grid has depth) —
     *  meshup ShapeCollection._nameGrid. No-op for an unnamed source. */
    _nameInGrid(sourceName:string|undefined, x:number, y:number, z:number, nz:number):this
    {
        if (sourceName) { this.name(`${sourceName}${x + 1}${y + 1}${nz > 1 ? z + 1 : ''}`); }
        return this;
    }

    //// IN-PLACE TRANSFORMS ////
    /*  Mutating counterparts of the copy-returning privates, following the same contract as
        union()/shell(): do the work, swap the result into this Shape's place in the scene, and
        return the new Shape. The mesh kernel names these without the -ed suffix, so scripts
        written against either kernel now call the same thing. */

    /** Sweep this Shape along a path in place. */
    @checkInput(['LinearShape', ['Boolean', null], ['Boolean', null], [String, null], ['PointLike', null]], ['auto','auto','auto','auto','auto'])
    sweep(path:LinearShape, solid?:boolean, autoRotate?:boolean, alignToPath?:string, up?:PointLike):AnyShape
    {
        const newShape = this._sweeped(path, solid, autoRotate, alignToPath, up);
        this.replaceShape(newShape);
        return newShape;
    }

    /** Mirror this Shape in place. Same arguments as the mesh kernel (meshup Mesh.mirror):
     *   @param dir  the mirror plane's normal — an axis ('x' | 'y' | 'z') or a vector. A vector
     *               that is not unit length and comes WITHOUT `pos` encodes both: the plane
     *               passes through its end point (`mirror([250])` mirrors across x = 250).
     *   @param pos  a point the plane passes through, or a coordinate along `dir` when `dir`
     *               is an axis. Default: this Shape's centre.
     *  The OpenCascade-flavoured (origin, normal) order this used to take is gone — see
     *  kernel-divergences.test.ts, former item 9. */
    mirror(dir?:PointLike|MainAxis, pos?:PointLike|number):AnyShape
    {
        const { origin, normal } = this._mirrorPlane(dir, pos);
        const newShape = this._mirrored(origin, normal);
        this.replaceShape(newShape);
        return newShape;
    }

    /** Resolve mesh-kernel mirror arguments into the plane _mirrored() wants. */
    _mirrorPlane(dir?:PointLike|MainAxis, pos?:PointLike|number):{ origin:Point, normal:Vector }
    {
        const axisNormal = (a:MainAxis) => new Vector(a === 'x' ? 1 : 0, a === 'y' ? 1 : 0, a === 'z' ? 1 : 0);
        const toPoint = (p:any) => Array.isArray(p)
                            ? new Point(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0)   // pads a short array: [250] is x = 250
                            : Point.fromPointLike(p);

        if (isMainAxis(dir))
        {
            const normal = axisNormal(dir);
            const origin = (typeof pos === 'number')
                                ? new Point(0,0,0).setComponent(dir, pos)
                                : (pos !== undefined && pos !== null) ? toPoint(pos) : this.center();
            return { origin, normal };
        }

        const normal = (dir === undefined || dir === null) ? new Vector(1,0,0) : toPoint(dir).toVector();
        if (normal.length() === 0){ throw new Error(`${this.type}::mirror(): the mirror direction cannot be a zero vector`); }

        // A non-unit vector without a position: its end point is where the plane sits
        if ((pos === undefined || pos === null) && Math.abs(normal.length() - 1) > this._oc.SHAPE_TOLERANCE)
        {
            return { origin: normal.toPoint(), normal: normal.normalized() };
        }
        const origin = (pos !== undefined && pos !== null) ? toPoint(pos) : this.center();
        return { origin, normal: normal.normalized() };
    }

    /** Flatten this Shape in place onto the coordinate plane perpendicular to `axis`
     *  (default 'z'). See _flattened() for what is kept and what is filtered out. */
    @checkInput([['MainAxis','z']], ['auto'])
    flatten(axis?:MainAxis):AnyShapeOrCollection
    {
        const newShape = this._flattened(axis);
        this.replaceShape(newShape);
        return newShape;
    }

    /** Revolve this Shape in place around an axis. */
    @checkInput([[Number,360],['PointLike',null],['PointLike',null]], ['auto','auto','auto'])
    revolve(angle?:number, axisStart?:PointLike, axisEnd?:PointLike):AnyShapeOrCollection
    {
        const newShape = this._revolved(angle, axisStart, axisEnd);
        this.replaceShape(newShape);
        return newShape;
    }

    //// LAYOUT HELPERS ////
    /*  Kernel-agnostic conveniences that the mesh kernel also offers (meshup Mesh.row/place).
        Both are pure bbox arithmetic, so they behave identically here. */

    /** Repeat this Shape `count` times along `direction`, spaced by `spacing` between their
     *  bounding boxes. The first item IS this Shape; the rest are copies.
     *  @param count     - total number of shapes (including the original)
     *  @param spacing   - gap between bounding boxes (default: 10)
     *  @param direction - direction of the row (default: 'x') */
    @sceneAdd
    @checkInput([[Number, 2], [Number, 10], ['PointLike', 'x']], ['auto', 'auto', 'Vector'])
    row(count?:number, spacing?:number, direction?:PointLike):ShapeCollection
    {
        const dirVec = (direction as Vector).normalized();
        const bbox = this.bbox();
        // extent of this Shape along the row direction
        const offsetSize = new Vector(bbox.width(), bbox.depth(), bbox.height())
                                .scaled(dirVec).length();

        const shapes = new ShapeCollection();

        const name = this.name();
        for (let i = 0; i < count; i++)
        {
            const shape = (i === 0) ? this : this.copy(false); // copy() without auto-adding: the decorator places the result
            shape.move(dirVec.scaled(i * (offsetSize + spacing)));
            shape._nameInRow(name, i);
            shapes.add(shape);
        }

        return shapes;
    }

    /** Fill a span with a row of copies of this Shape, like studs in a wall or joists in a floor.
     *  The same contract as the mesh kernel's rowFill() (one shared placement, in meshup).
     *
     *  This Shape is the first member. The span runs from its back face along `direction`: over a
     *  length, or up to the near face of another shape. By default the members sit every `spacing`
     *  from the start with a closing member flush at the end, so sheet edges land on them.
     *
     *  NOTE: `spacing` is centre to centre here, while in row() it is the gap between copies.
     *
     *  @param until      - the span: a length from the back of this Shape to the far side of the
     *                      last member, or a shape (or collection) to fill up to
     *  @param spacing    - centre-to-centre distance of the members; with 'even' the largest one
     *  @param direction  - direction of the row: an axis ('x', '-y', ...) or a vector (default: 'x')
     *  @param distribute - 'grid' (default): every `spacing` from the start, what is left in the
     *                      last bay; 'even': the span split in equal bays of at most `spacing`.
     *                      The number of bays rounds up, so a bay is `spacing` or a bit less:
     *                      a 3000 span of 38 studs at 600 gives 5 bays of 592.4.
     *  @param close      - end with a member flush with the end of the span (default: true). Use
     *                      false when `until` carries that end already, like a wall under joists.
     *  @returns ShapeCollection of all members, this Shape the first
     *
     *  @example
     *    stud = box(38, 140, 2400)
     *    studs = stud.rowFill(3000, 600)                        // studs 600 c/c, one at 3000
     *    joist = box(3000, 50, 200)
     *    wallB = box(3000, 140, 300).move(0, 4000, 0)
     *    joists = joist.rowFill(wallB, 400, 'y', 'even', false) // equal bays up to wallB
     */
    @sceneAdd
    rowFill(until:number|AnyShapeOrCollection, spacing:number, direction:PointLike='x', distribute:RowFillDistribute='grid', close:boolean=true):ShapeCollection
    {
        const bbox = this.bbox();
        if (!bbox) { throw new Error(`${this.type}.rowFill(): this ${this.type} has no size`); }
        // '-x' would read as a relative coordinate as a PointLike: take the axes as directions first
        const axis = (typeof direction === 'string') ? AXIS_TO_VECS[direction] : undefined;
        const dirVec = Vector.fromPointLike(axis ?? direction).normalized();
        const target = (typeof until === 'number') ? until : (until as any)?.bbox?.();
        const offsets = rowFillOffsets(bbox, target, spacing, dirVec.toArray() as [number, number, number], distribute, close, `${this.type}.rowFill()`);

        const name = this.name();
        const shapes = new ShapeCollection();
        offsets.forEach((offset, i) =>
        {
            const shape = (i === 0) ? this : this.copy(false); // copy() without auto-adding: the decorator places the result
            shape.move(dirVec.scaled(offset));
            shape._nameInRow(name, i);
            shapes.add(shape);
        });

        return shapes;
    }

    /** Replicate this Shape `num` times, letting `transform` position/alter each copy.
     *  The callback gets (copy, index, previousCopy) and returns the shape to keep. */
    @sceneAdd
    replicate(num:number, transform:(shape:any, index:number, prev:any|undefined) => any):ShapeCollection
    {
        const shapes = new ShapeCollection();
        for (let i = 0; i < num; i++)
        {
            const next = transform(this.copy(false), i, (i > 0) ? shapes.shapes[i-1] : undefined);
            if(next){ shapes.add(next) }
        }
        return shapes;
    }

    /** Place this Shape on a given height by its bounding box, by default on the XY plane.
     *  Mutates in place and returns this Shape. */
    @checkInput([[Number, 0]], ['auto'])
    place(z?:number):this
    {
        const bbox = this.bbox();
        if(!bbox){ return this }
        this.move(0, 0, z - bbox.min().z);
        return this;
    }

    //// SHAPE ANNOTATIONS API ////

    /** Generate dimension line(s) for this Shape.
     *
     *  Creation is centralised in the Annotator (see DimensionLine.fromShape), which reads the
     *  Shape's bbox/edges — so this works for any Shape type. Subclasses (Edge/Face/Wire)
     *  override it only to add type-specific defaults. It used to throw here, which meant
     *  `box(...).dim()` failed on the brep kernel while working on mesh. */
    @checkInput([['DimensionOptions',null]], ['auto'])
    dimension(dim?:DimensionOptions):IDimensionLine|Array<IDimensionLine> // TODO: unit typing
    {
        return hostAnnotator(this, `${this.constructor.name}::dimension()`)
            .dimensionLine().fromShape(this, dim) as IDimensionLine|Array<IDimensionLine>;
    }

    /** Alias for dimension().
     *
     *  Declared on the class rather than left to the mesh-side prototype patch
     *  (shapeAnnotations.applyShapeAnnotations), so `dim()` is part of the brep Shape contract —
     *  typed, listed in the editor completions, and present on subclasses that define their own
     *  `dimension()` but no alias. Edge/Wire/Face still override both with their own defaults. */
    @checkInput([['DimensionOptions',null]], ['auto'])
    dim(dim?:DimensionOptions):IDimensionLine|Array<IDimensionLine>
    {
        return this.dimension(dim);
    }

    /** add dimension to annotations of this shape */
    addAnnotations(a:Annotation|Array<Annotation>):boolean
    {
        // NOTE: skip annotations already linked to this Shape — link() and the Annotator both
        // add the same dimension line, which used to draw it twice. Mirrors meshup.
        const annotations = (Array.isArray(a) ? a : [a])
                                .filter(ann => BaseAnnotation.isAnnotation(ann) )
                                .filter(ann => !this.annotations.includes(ann))
        this.annotations = this.annotations.concat(annotations)
        return true;
    }

    _updateAnnotations()
    {
        this.annotations.forEach(a => a.update());
    }

    /** Automatically dimension this Shape.
     *
     *  Mirrors ShapeCollection.autoDim() — this is the single-Shape entry point: the Annotator
     *  works on collections, so the Shape is wrapped in one. The Annotator picks a strategy when
     *  none is given ('part' for a flat 2D part, 'levels' for anything sectioned at levels).
     *
     *  NOTE: no @checkInput here. `settings` is a union (DimensionOptions for 'part',
     *  DimensionLevelSettings for 'levels') and @checkInput cannot express one — the old
     *  ['DimensionOptions'] check rejected the very `{ levels: [...] }` form the levels strategy
     *  needs. ShapeCollection.autoDim() is undecorated for the same reason.
     *
     *  @param settings DimensionOptions ('part') or DimensionLevelSettings ('levels')
     *  @param strategy force a strategy: 'part' or 'levels'
     */
    autoDim(settings?:DimensionOptions|DimensionLevelSettings, strategy?:AnnotationAutoDimStrategy):this
    {
        hostAnnotator(this, `${this.constructor.name}::autoDim()`)
            .autoDim(new ShapeCollection(this), settings, strategy);

        return this;
    }

    //// API to forward to _Obj ////

    /** Add this Shape to the host Modeler's scene, at the active layer.
     *
     *  Clears the sticky `tmp()` flag — `addToScene()` is the documented way back in.
     *  A standalone Shape (one not created through a Modeler) has no scene to join, so this
     *  is a no-op there — brep is usable on its own. Mirrors meshup Shape.addToScene(). */
    addToScene():Shape
    {
        this._isTmp = false;
        this._suppressScene = false;
        return this._addToScene();
    }

    /** Internal addToScene() that respects `tmp()`: a Shape marked tmp (directly or inherited
     *  from the Shape it was made from) silently stays out of the scene. Use this, not the
     *  public addToScene(), when adding the results of an operation. */
    _addToScene():Shape
    {
        if(this._isTmp || this._suppressScene){ return this; }

        const modeler = hostModeler(this);
        if(modeler?.addToScene)
        {
            modeler.addToScene(this); // host decides the layer and tags the Shape
            return this;
        }

        // No host modeler: fall back to the scene we already belong to, if any. A truly
        // standalone Shape has no scene and this is a no-op - but say so, because a script
        // that calls addToScene() clearly expected the Shape to show up.
        const layer = activeLayerOf(this);
        if(layer){ (layer as any).addShape(this) }
        else {
            console.warn(`${this.type}::addToScene(): this Shape does not belong to a scene ` +
                `(no modeler and no layer), so there is nothing to add it to. It was probably ` +
                `made by a method that does not carry the scene along.`);
        }

        return this;
    }

    /** The effective style of this Shape: its own explicit properties on top of whatever
     *  cascades down the scene graph (a color set on a layer reaches everything under it).
     *  Returns meshup StyleData — one style model shared by both kernels. */
    _getObjStyle():StyleData
    {
        return this._effectiveStyle().toData();
    }

    /** Merge style data into this Shape's own style. Named setStyle (not style) because
     *  `style` is now the Style instance itself, as on meshup Shapes. */
    setStyle(newStyle:Partial<StyleData>):this
    {
        this.style.merge(newStyle as StyleData);
        return this;
    }

    /** NOTE: We don't use set/get here, because it doesnt play well with chaining.
     *  Overloaded like meshup Shape.name(): setting returns `this` so calls chain, reading
     *  returns the string. Without the overloads every chained `.name('x').copy()` sees a
     *  `this | string` union and stops type-checking. */
    name(n:string):this;
    name():string|undefined;
    name(n?:string):this|string|undefined
    {
        return (n) ? this.setName(n) : this.getName();
    }

    /** Name this Shape. The name is mirrored onto its SceneNode so the scene graph, the
     *  navigator and the GLTF node names all agree. */
    setName(newName?:string):this
    {
        if (!newName || (typeof newName !== 'string'))
        {
            console.warn(`Shape::setName(): Please supply a name. Ignored empty name.`)
            return this;
        }
        this._name = newName;
        this._nameInherited = false;
        if(this._node){ this._node.name = newName }
        return this;
    }

    getName():string|undefined
    {
        return (typeof this._name === 'string') ? this._name : undefined;
    }

    getId():string
    {
        return this._id;
    }

    /** Serial id: the order this shape entered the scene, or 0 if it never did. See `_sid`. */
    sid():number
    {
        return this._sid;
    }

    /** Carry provenance from the source of a clone. The clone keeps sid 0 until it is
     *  adopted, where it earns its own — this only records where it came from. */
    _inheritSid(from:{ _sid?:number, _sidFrom?:number }):this
    {
        this._sidFrom = from._sid || from._sidFrom;
        return this;
    }

    hide():this
    {
        this.style.visible = false;
        return this;
    }

    show():this
    {
        this.style.visible = true;
        return this;
    }

    /** Whether this Shape is visible, taking any cascading layer visibility into account */
    visible():boolean
    {
        return this._effectiveStyle().visible !== false;
    }

    //// PROJECTIONS ////

    /** Project this 3D Shape onto the XY Plane given by a normal Vector (up is the z-axis)
     *  It groups the different Edge types in the returning Collection for easy extractions
     *  Include flag all=true to include hidden Edges
     * 
     *  IMPORTANT: Projection of a Solid that contains a certain Edge results in different alignment when projecting that Edge individually
     *  
     *  TODO: find a way to identify edges/vertices from before and after projection
     *          for example to preserve dimensions
     *  */
     @checkInput([['PointLike',[0,1,0]], ['Boolean', false]],['Vector', 'auto'])
    _project(planeNormal?:PointLike, all?:boolean):AnyShapeCollection
    {
        /* OC docs:
            - HLRBRep_Algo: https://dev.opencascade.org/doc/refman/html/class_h_l_r_b_rep___algo.html#details
            - HLRBRep_InternalAlgo: https://dev.opencascade.org/doc/refman/html/class_h_l_r_b_rep___internal_algo.html#aef401192a7b5f910dc8682a1b8426f05
            - HLRAlgo_Projector: https://dev.opencascade.org/doc/refman/html/class_h_l_r_algo___projector.html
            - HLRBRep_HLRToShape: https://dev.opencascade.org/doc/refman/html/class_h_l_r_b_rep___h_l_r_to_shape.html#a7c587980991a24c4a36dd60c1f8b8f60

            
            IMPORTANT: Outlines in OC are not what normally is considered an outline. 
            Outlines in OC are edges that don't overlap with existing 3D Edges of the shape (like the contour of a sphere, but NOT sides of a box)
            NOTE: Looks like Y axis of 3D space is always aligned with the projected Y axis


        */
        
        let ocHiddenLineRemoval = new this._oc.HLRBRep_Algo_1();
        ocHiddenLineRemoval.Add_2(this._ocShape, 0); // Shape and number of isoparameters
        const ocProjectorFrame = new this._oc.gp_Ax2_3(new Point()._toOcPoint(), (planeNormal as Vector)._toOcDir());
        let ocProjector = new this._oc.HLRAlgo_Projector_2(ocProjectorFrame);
        // The drawing is in the frame's own coordinates: a point p lands at (p·X, p·Y)
        const [ocX, ocY] = [ocProjectorFrame.XDirection(), ocProjectorFrame.YDirection()];
        const screen = { u: [ocX.X(), ocX.Y(), ocX.Z()], v: [ocY.X(), ocY.Y(), ocY.Z()] };
        ocHiddenLineRemoval.Projector_1(ocProjector); // NOTE: different between OC versions
        ocHiddenLineRemoval.Update(); // compute outlines
        ocHiddenLineRemoval.Hide_1(); // compute hidden lines

        let groupedProjectedEdges = new ShapeCollection();

        let ocHiddenLinesToShape =  new this._oc.HLRBRep_HLRToShape(new this._oc.Handle_HLRBRep_Algo_2(ocHiddenLineRemoval));
        
        let visibleOutlines = new Shape()._fromOcShape(ocHiddenLinesToShape.OutLineVCompound_1()); // outlines are edges that are not lying on existing edges of the shape (like the outline of a sphere)
        let visibleSharpEdges = new Shape()._fromOcShape(ocHiddenLinesToShape.VCompound_1()); // sharp edges are between discontinuous faces
        if (visibleSharpEdges){ groupedProjectedEdges.addGroup('sharp', visibleSharpEdges) };
        let visibleSmoothEdges = new Shape()._fromOcShape(ocHiddenLinesToShape.Rg1LineVCompound_1()); // smooth edges are between continuous surfaces
        if(visibleSmoothEdges){ groupedProjectedEdges.addGroup('smooth', visibleSmoothEdges) }; 

        if(visibleOutlines)
        {  
            visibleOutlines.attribute('outline', true); // for later reference (toSVG())
            groupedProjectedEdges.addGroup('outlines', visibleOutlines);
        };
        
        // main two groups (hidden and visible)
        const visibleEdges = new ShapeCollection(visibleSharpEdges,visibleSmoothEdges,visibleOutlines);        
        groupedProjectedEdges._defineGroup('visible', visibleEdges);
        visibleEdges.attribute('visible', true); // for later reference (toSVG())
        
        // add invisible too
        if(all)
        {
            let hiddenEdges = new Shape()._fromOcShape(ocHiddenLinesToShape.HCompound_1());
            if (hiddenEdges)
            { 
                hiddenEdges.attribute('hidden', true);
                groupedProjectedEdges.addGroup('hiddenedges', hiddenEdges);
            }
            
            let hiddenOutlines = new Shape()._fromOcShape(ocHiddenLinesToShape.OutLineHCompound_1());
            if (hiddenOutlines)
            { 
                hiddenOutlines.attribute('hidden', true);
                hiddenOutlines.attribute('outline', true);
                groupedProjectedEdges.addGroup('hiddenoutlines', hiddenOutlines);
            }   
            
            groupedProjectedEdges._defineGroup('hidden', new ShapeCollection(hiddenEdges,hiddenOutlines));
        }

        // IMPORTANT: For some reason we need to fix the Edges, otherwise OC crashes when using the Edges
        groupedProjectedEdges.forEach( edge => (edge as Edge)._buildCurves());

        // clean up OC classes
        ocHiddenLineRemoval.delete();
        ocProjector.delete();
        ocHiddenLinesToShape.delete();

        groupedProjectedEdges._setScreen(screen.u, screen.v); // for toScreen()
        
        return groupedProjectedEdges;
    }

    /** Project this 3D Shape onto the XY Plane given by a normal Vector (up is the z-axis)
     *  It groups the different Edge types in the returning Collection for easy extractions */
    //@addResultShapesToScene
    @checkInput([['PointLike',[0,1,0]], ['Boolean', false]],['Vector', 'auto'])
    project(planeNormal?:PointLike, all?:boolean):AnyShapeCollection
    {
        return this._project(planeNormal, all);
    }

    /** Generate elevation from a given side without adding to Scene */
    @checkInput([['Side', 'top'], ['Boolean', false]], ['auto', 'auto'])
    _elevation(side?:Side, all?:boolean):AnyShapeCollection
    {
        // to make sure we always have the projection on XY plane, with +Y is top
        const SIDE_NORMAL_ROTATION = {
            front : { planeNormal: [0,-1,0], rotateZ: -90 },
            back : { planeNormal: [0,1,0], rotateZ: 90 },
            left : { planeNormal: [-1,0,0], rotateZ: -90 },
            right : { planeNormal: [1,0,0], rotateZ: 90 },
            top : { planeNormal: [0,0,1], rotateZ: 0 },
            bottom : { planeNormal: [0,0,-1], rotateZ: 180 },
        }   

        const sidePlaneNormal = SIDE_NORMAL_ROTATION[side].planeNormal;
        const rotationZ = SIDE_NORMAL_ROTATION[side].rotateZ;

        let resultCollection = this._project(sidePlaneNormal, all);
        const turnedAround = resultCollection.center();
        resultCollection.rotateZ(rotationZ, turnedAround);
        resultCollection._turnScreen(rotationZ, turnedAround);
        let capitalizedSide = side.charAt(0).toUpperCase() + side.slice(1);
        resultCollection.setName(`Elevation${capitalizedSide}Collection`);
        resultCollection.moveToOrigin(); // for easy of handling make sure the result is centered on origin

        return resultCollection;
    }

    /** Elevation from a side ('front', 'top', ...), a plane name ('xy', 'xz', 'yz') or a direction,
     *  without adding it to the Scene. With `hiddenLines` also the occluded edges. */
    _elevationFrom(from:Side|PointLike='front', hiddenLines:boolean=false):AnyShapeCollection
    {
        const PLANE_TO_SIDE = { xy: 'top', xz: 'front', yz: 'right' } as Record<string, Side>; // meshup's plane names
        const side = PLANE_TO_SIDE[from as string] ?? from;
        if(isSide(side)){ return this._elevation(side, hiddenLines) }
        if(isPointLike(from)){ return this._project(from, hiddenLines) }
        throw new Error(`Shape::elevation(): Invalid view "${JSON.stringify(from)}". Use a side like 'front' or 'top', or a direction like [1,-1,0]`);
    }

    /** Orthographic elevation of this Shape: its visible edges as seen from `from` (a side like
     *  'front', a plane name or a direction), added to the Scene. With `{ hiddenLines: true }`
     *  the hidden edges too, in a 'hidden' group. Same API as meshup Mesh.elevation(from, options);
     *  OpenCascade's hidden-line removal is exact, so the method and its settings do not apply. */
    @sceneAdd
    elevation(from:Side|PointLike='front', options?:ProjectionOptions):AnyShapeCollection
    {
        const o = projectionOptions(options, 'Shape.elevation(from, options)');
        return this._elevationFrom(from, !!o.hiddenLines);
    }

    /** Generate isometric view from Side or corner of ViewCube ('frontlefttop') or PointLike coordinate
     *      Use showHidden=true to output with hidden lines
     */
    _isometry(viewpoint:string|PointLike, showHidden:boolean=false, transferDimensions:boolean=true):AnyShapeCollection
    {
        const DEFAULT_VIEWPOINT = [-1,-1,1]; 
        
        if(!viewpoint){ viewpoint = DEFAULT_VIEWPOINT as PointLike };

        let projShapes:ShapeCollection;
        let rotateProjShapes:number = 0;

        if (typeof viewpoint === 'string')
        {
            const b = new Solid().makeBox(100,100,100).tmp(); // a reference box for the viewpoint side, never in the scene
            let viewpointShape = b.side(viewpoint as string)?.first();
            if(viewpointShape && viewpointShape.type == 'Vertex')
            {
                let viewVec = viewpointShape.center().toVector().normalize();
                let r = this._project(viewVec,showHidden);
                // We use some heuristics to transform limited values so that UP (prev Z) is aligned to 2D Y
                let rotation = (viewpoint.includes('front')) ? 60 : 120;
                if (viewpoint.includes('right')){ rotation *= -1; }
                rotateProjShapes = rotation;
                projShapes = r
            }
            else {
                console.warn(`Shape:_isometry: Invalid side string "${viewpoint}". Make sure you signify a point on the ViewCube! Defaulted to "frontleftop". `)
                viewpoint = DEFAULT_VIEWPOINT; // if not valid 
            }
        }
        // viewpoint is a PointLike
        // NOTE: This is not yet so rotated that UP (prev Z axis) is aligned Y axis (TODO)
        // We know that Y axis of 3D is always aligned to Y axis of 2D, but we need figure this out more later!
        if(isPointLike(viewpoint))
        {
            const p = new Point(viewpoint).toVector().normalize();
            projShapes = this._project(p, showHidden);
            rotateProjShapes = 60; // NOTE: we simply rotate 60 degrees now
        }
        
        // Handle results
        if (projShapes)
        {
            // we have the projected Shape now check if the original 
            // had dimensions associated with it and transfer them to the 2D projected Shape
            let newDimLines = [];
            if(transferDimensions)
            { 
                newDimLines = this._addDimensionsToProj(viewpoint, projShapes); 
            }
            const turnedAround = projShapes.center();
            projShapes.rotateZ(rotateProjShapes, turnedAround); // rotate 
            projShapes._turnScreen(rotateProjShapes, turnedAround);
            projShapes.moveToOrigin(); // center resulting isometry on origin
            newDimLines.forEach( dim => dim.updatePosition()); // after translate/rotate update position of dim line (but not value!)

            return projShapes;
        }
        else {
            throw new Error(`Shape._isometry(): Invalid input: Use a string of sides ('topleftfront') or PointLike ([-1,-1,1])!`)
        }
    }

    /** Isometric view from a corner of the ViewCube ('frontlefttop') or a direction like
     *  [-1,-1,1], added to the Scene. With `{ hiddenLines: true }` the hidden edges too.
     *  Same API as meshup Mesh.isometry(cam, options). */
    @sceneAdd
    isometry(viewpoint?:string|PointLike, options?:ProjectionOptions):AnyShapeCollection
    {
        const o = projectionOptions(options, 'Shape.isometry(cam, options)');
        return this._isometry(viewpoint, !!o.hiddenLines)
    }

    /** Alias for isometry() */
    iso(viewpoint?:string|PointLike, options?:ProjectionOptions):AnyShapeCollection
    {
        return this.isometry(viewpoint, options)
    }

    /** Architectural section without adding it to the Scene - see section() */
    _section(pivot:PointLike, normal:PointLike|string=[0,0,1], hiddenLines:boolean=false):AnyShapeCollection
    {
        // A direction or a side ('top', 'front', 'xy', ...), read as meshup Mesh.section() reads it
        const isView = isPointLike(normal) || isSide(normal) || ['xy', 'yz', 'xz'].includes(normal as string);
        const n = isView ? Mesh._resolveViewDirection(normal as any) : null;
        const view = n ? new Vector(n.x, n.y, n.z) : null;
        if(!isPointLike(pivot) || !view || !(view.length() > 1e-9))
        {
            throw new Error(`Shape::section(): Invalid plane. Give a point on it and its normal, like section([0,0,50], [0,0,1]), `
                + `or a side as the normal: section([0,0,50], 'top')`);
        }
        view.normalize();

        // Work in the drawing's own frame: the cut plane is z = 0, seen from +z, with world up (or +y
        // when looking along z) as screen up. A section there is a plan from above, and what the
        // projection draws needs no turning afterwards.
        const upOnPlane = new Vector(0,0,1).subtracted(view.scaled(view.z));
        const up = (upOnPlane.length() > 1e-6) ? upOnPlane.normalized() : new Vector(0,1,0);
        const ocToFrame = new this._oc.gp_Trsf_1();
        ocToFrame.SetTransformation_2(new this._oc.gp_Ax3_3(new Point(pivot)._toOcPoint(), view._toOcDir(), up.crossed(view)._toOcDir()));
        const inFrame = new Shape();
        inFrame._ocShape = new this._oc.BRepBuilderAPI_Transform_2(this._ocShape, ocToFrame, true).Shape();

        // What lies beyond the cut, drawn as seen from the cut
        const bounds = inFrame.bbox();
        let drawing = new ShapeCollection();
        if(bounds.min().z < -this._oc.SHAPE_TOLERANCE)
        {
            const [min, max] = [bounds.min(), bounds.max()];
            const ocBeyondCut = new this._oc.BRepPrimAPI_MakeBox_4(
                new Point(min.x - 1, min.y - 1, min.z - 1)._toOcPoint(), new Point(max.x + 1, max.y + 1, 0)._toOcPoint()).Shape();
            const ocCommon = new this._oc.BRepAlgoAPI_Common_3(inFrame._ocShape, ocBeyondCut, new this._oc.Message_ProgressRange_1());
            ocCommon.Build(new this._oc.Message_ProgressRange_1());
            if(ocCommon.HasErrors())
            {
                console.warn('Shape::section(): Could not take the part beyond the cut: only the cut itself is drawn');
            }
            else if(new Shape()._fromOcShape(ocCommon.Shape()))
            {
                const beyond = new Shape();
                beyond._ocShape = ocCommon.Shape();
                drawing = beyond._project([0,0,1], hiddenLines) as ShapeCollection;
            }
        }

        // The cut itself: where the plane meets the Shape
        const ocCut = new this._oc.BRepAlgoAPI_Section_5(inFrame._ocShape, new this._oc.gp_Pln_1(), true); // the XY plane
        const cut = new Shape()._fromOcShape(ocCut.Shape());
        const cutEdges = cut ? new ShapeCollection(cut).toArray().filter(s => s.type === 'Edge') : [];
        if(cutEdges.length){ drawing.addGroup('cut', new ShapeCollection(cutEdges)) } // one collection: a group per entity would keep only the last

        // In the drawing's frame a point p lies at ((p - pivot)·x, (p - pivot)·y): for toScreen()
        const [frameX, frameY, origin] = [up.crossed(view), up, new Vector(pivot)];
        drawing._setScreen(frameX, frameY);
        drawing._screen.offset = [-origin.dot(frameX), -origin.dot(frameY)];

        return drawing.length ? drawing.moveToOrigin() as ShapeCollection : drawing;
    }

    /** Architectural section: cut this Shape with the plane through `pivot` perpendicular to
     *  `normal` (a direction, or a side like 'top' or 'front'), and draw the cut and what lies
     *  beyond it, as seen from the +normal side: the default [0,0,1] gives a floor plan, seen
     *  from above. The drawing lies on XY with world up as screen up, centered on the origin, in
     *  a 'section' layer. Groups: 'cut' (the outline of the cut), 'visible' and, with
     *  `{ hiddenLines: true }`, 'hidden'. Same API as meshup Mesh.section(pivot, normal, options). */
    @sceneLayer('section')
    section(pivot:PointLike, normal:PointLike|string=[0,0,1], options?:ProjectionOptions):AnyShapeCollection
    {
        const o = projectionOptions(options, 'Shape.section(pivot, normal, options)');
        return this._section(pivot, normal, !!o.hiddenLines);
    }

    /** Take Dimensions associated with current Shape to the projected 2D shape
     *  NOTE: We can not yet associate dimensions with ShapeCollections, 
     *  so we link it to the specific Shape within this collection
     */
    _addDimensionsToProj(viewpoint:string|PointLike, projShapes:AnyShapeCollection):Array<DimensionLine>
    {
        const dimLines = this.annotations.filter(a => a.type === 'dimensionLine');
        const newDimLines = [];

        dimLines.forEach( dimLine => {
            const dimEdge = (dimLine as DimensionLine).toEdge();
            const projDimEdge = dimEdge._project(viewpoint, false).first();
            // IMPORTANT: results of projection can be translated anywhere (there is no consistency in world-position => projected-position)
            // This means that getEqualsTranslated() can return multiple if there are same Edges around ( for example in box geometries)
            const projEdge = projShapes.getEqualsTranslated(new ShapeCollection(projDimEdge)).first();

            if (projEdge && projEdge.type === 'Edge')
            {
                const newProjDimLine = (projEdge as Edge).dimension();
                newProjDimLine.setValue(dimLine.value); // get value from old to new dimension line
                newDimLines.push(newProjDimLine);
            }
            else {
                console.warn('Shape._addDimensionsToProj(): Failed to map dimension line to project Edge')
            }
        })

        return newDimLines;
    }

    //// OUTPUTS ////

    clearMeshCache()
    {
        this._meshCache = { vertices: null, edges: null, faces: null };
    }

    /** Output all Vertices of this Shape into an Array for further processing 
     *  NOTE: Because of its importance and size we do some extra efforts here to make sure we clear all memory
    */
    toMeshVertices():Array<VertexMesh>
    {
        // Check cache first
        if(this._meshCache.vertices)
        {
            return this._meshCache.vertices;
        }

        const vertices = this.vertices();
        const meshVertices:Array<VertexMesh> = vertices.toArray().map(
            (curVertex, curVertexIndex) => 
            {
                return { 
                    objId: this._id, 
                    ocId: curVertex._hashcode(), 
                    vertices : (curVertex as Vertex).toArray(), 
                    indexInShape: curVertexIndex 
                } as VertexMesh
            }
        )
        this._meshCache.vertices = meshVertices;
        return meshVertices;
    }

    /** Deviations to mesh with. Without an explicit linearDeflection that is the default:
     *  relative to the size of each Face and Edge (MESHING_RELATIVE_DEFLECTION) */
    _meshingDeflection(quality?:MeshingQualitySettings):{ linear:number, relative:boolean, angular:number }
    {
        const explicit = quality?.linearDeflection > 0;
        return {
            linear: (explicit) ? quality.linearDeflection : MESHING_RELATIVE_DEFLECTION,
            relative: (explicit) ? quality.relative === true : true,
            angular: quality?.angularDeflection || MESHING_ANGULAR_DEFLECTION,
        };
    }

    toMeshEdges(quality:MeshingQualitySettings):Array<EdgeMesh>
    {
        const meshEdges:Array<EdgeMesh> = [];
        const edges = this.edges();

        // Check cache first to avoid double calculations
        if(this._meshCache.edges)
        {
            return this._meshCache.edges;
        }

        const deflection = this._meshingDeflection(quality);

        // TODO: introduce caching of results for speedup
        edges.forEach( (curEdge, curEdgeIndex) => 
        {   
            let vertexCoords = [];
            let ocLocation = new this._oc.TopLoc_Location_1(); // see OC docs: https://dev.opencascade.org/doc/occt-7.4.0/refman/html/class_top_loc___location.html

            if(curEdge._ocShape == null)
            {
                console.warn(`Shape::toMeshEdges: null Edge detected!`);
            }
            /*
            // DISABLED GC
            else if (!curEdge.valid())
            {
                console.warn(`Shape::toMeshEdges: Invalid Edge detected!`);
            }
            */
            else 
            {   
                const ocAdaptorCurve = new this._oc.BRepAdaptor_Curve_2(curEdge._ocShape);
                // Relative: to the size of this Edge, as BRepMesh does for the Faces (see toMeshFaces)
                const edgeDeflection = (deflection.relative) 
                    ? deflection.linear * curEdge.bbox().maxSize() || MESHING_TOLERANCE // degenerate Edge (cone apex): size 0
                    : deflection.linear;
                const ocTangDef = new this._oc.GCPnts_TangentialDeflection_2(ocAdaptorCurve, 
                    edgeDeflection, 
                    deflection.angular, 
                    quality?.edgeMinimalPoints || MESHING_MINIMUM_POINTS, 
                    quality?.tolerance || MESHING_TOLERANCE, 
                    quality?.edgeMinimalLength || MESHING_EDGE_MIN_LENGTH ); // see OC docs: https://dev.opencascade.org/doc/occt-7.4.0/refman/html/class_g_c_pnts___tangential_deflection.html

                vertexCoords = new Array(ocTangDef.NbPoints() * 3);
                for(let j = 0; j < ocTangDef.NbPoints(); j++) 
                {
                    const ocVertex = ocTangDef.Value(j+1).Transformed(ocLocation.Transformation()); // world coords
                    vertexCoords[(j * 3) + 0] = ocVertex.X();
                    vertexCoords[(j * 3) + 1] = ocVertex.Y();
                    vertexCoords[(j * 3) + 2] = ocVertex.Z();
                    ocVertex.delete();
                }
                // Output all Edges data as sequential vertices
                meshEdges.push({ 
                    vertices : vertexCoords, 
                    objId: this._id, 
                    ocId: curEdge._hashcode(), 
                    indexInShape: curEdgeIndex });

                // clean up
                ocAdaptorCurve.delete();
                ocTangDef.delete();
            }
        });

        this._meshCache.edges = meshEdges;

        return meshEdges;
    }

    /** Do some sanity tests on original when this Shape is cloned */
    _checkCloned():boolean
    {
        return this._cloned
                && Shape.isShape(this._cloned?.from)
                && this.vertices().length === this._cloned.from.vertices().length
    }

    /** Output triangulated Mesh of Faces of this Shape */
    toMeshFaces(quality:MeshingQualitySettings): Array<FaceMesh>
    {
        // OC Faces to meshed Faces:

        /* OC Docs:
            - BREPMesh_IncrementalMesh Docs: https://dev.opencascade.org/doc/occt-7.6.0/refman/html/class_b_rep_mesh___incremental_mesh.html
            - BRep_Tool: https://dev.opencascade.org/doc/occt-7.6.0/refman/html/class_b_rep___tool.html
            - Poly_Connect: https://dev.opencascade.org/doc/occt-7.6.0/refman/html/class_poly___connect.html
        
            Here the core of the meshing takes place - it converts the Shape into a Mesh. 
             Data is placed on the Faces of the Shape and retrieved by BRep_Tool.Triangulation(face)
            By cloning we can greatly reduce the calculations here

            This works by registering the cloning with Shape.clone() and then when meshing fall back to original 
                Shape, which is probably already is meshed. We use the fact that OpenCascade already keeps 
                topology mostly the same and just applies transformations for operations like move, rotate and mirror
            
            WARNING: Mirroring a cloned object does not work yet
        */
        
        let meshedShape = this as AnyShape;
        let ocMesher = null;

        // Check cache first to avoid double calculations
        if(this._meshCache.faces)
        {
            return this._meshCache.faces;
        }

        if(this._cloned && this._checkCloned())
        {
            meshedShape = this._cloned.from;
        }
        else {
            const deflection = this._meshingDeflection(quality);
            ocMesher = new this._oc.BRepMesh_IncrementalMesh_2(
                this._ocShape, 
                deflection.linear, 
                deflection.relative, // relative to the size of each Edge and Face
                deflection.angular,
                false);  // NOTE: this is needed to start triangulation
        }

        const meshFaces: Array<FaceMesh> = [];
        const faces = meshedShape.faces();

        faces.forEach( (curFace, curFaceIndex) => 
        {
            const ocLocation = new this._oc.TopLoc_Location_1();
            const ocTriangulation = new this._oc.BRep_Tool.Triangulation(curFace._ocShape, ocLocation, 0); // Poly_MeshPurpose.Poly_MeshPurpose_NONE
            const faceTransformation = ocLocation.Transformation();
            const clonedShapeTransformation = (this._cloned) ? this._ocShape.Location_1().Transformation() : null;

            if (ocTriangulation.IsNull()) 
            { 
                console.warn(`Shape:toMeshShape: Got Null Face: skipped!`)    
            }
            else 
            {
                const faceMesh = {
                    ocId: curFace._ocId,
                    objId : this._id,
                    vertices: [],
                    uvCoords: [],
                    normals: [],
                    triangleIndices: [],
                    numTriangles: 0,
                    indexInShape: curFaceIndex,
                };
    
                const numNodes = ocTriangulation.get().NbNodes();    
                // Write vertex buffer ////
                faceMesh.vertices = new Array(numNodes * 3);
                for(let i = 0; i < numNodes; i++) 
                {
                    const p = ocTriangulation.get().Node(i+1); // gp_Pnt
                    // NOTE: One of the transformations is enough (either just the face, or for main cloned Shape )
                    if(clonedShapeTransformation)
                    { 
                        // TODO: Still problem with Shapes that are mirorred - can't transform correctly. 
                        // For now cloning is cancelled when doing these operations
                        p.Transform(clonedShapeTransformation);
                    }
                    else {
                        p.Transform(faceTransformation);
                    }
                    
                    faceMesh.vertices[(i * 3) + 0] = p.X();
                    faceMesh.vertices[(i * 3) + 1] = p.Y();
                    faceMesh.vertices[(i * 3) + 2] = p.Z();
                }
    
                //// UV coordinate buffer ////

                // Important: Face orientation will be used in coming calculations
                const faceOrientation = curFace._ocShape.Orientation_1().value; // 0 = forward, 1 = backward

                if (ocTriangulation.get().HasUVNodes()) 
                {
                    // Get UV Bounds
                    let UMin = 0, UMax = 0, VMin = 0, VMax = 0;
            
                    // let UVNodes = ocTriangulation.get().InternalUVNodes();
                    let UVNodesLength = ocTriangulation.get().NbNodes();

                    faceMesh.uvCoords = new Array(UVNodesLength * 2);

                    for(let i = 0; i < UVNodesLength; i++)
                    {
                        //let p = UVNodes.Value(i + 1);
                        let p = ocTriangulation.get().UVNode(i + 1);
                        let x = p.X(), y = p.Y();
                        faceMesh.uvCoords[(i * 2) + 0] = x;
                        faceMesh.uvCoords[(i * 2) + 1] = y;
            
                        // Compute UV Bounds
                        if(i == 0){ UMin = x; UMax = x; VMin = y; VMax = y; }
                        if (x < UMin) { UMin = x; } else if (x > UMax) { UMax = x; }
                        if (y < VMin) { VMin = y; } else if (y > VMax) { VMax = y; }
                    }
            
                    // Normalize each face's UVs to 0-1
                    for (let i = 0; i < UVNodesLength; i++) 
                    {
                        let x = faceMesh.uvCoords[(i * 2) + 0],
                            y = faceMesh.uvCoords[(i * 2) + 1];
                        
                        x = ((x - UMin)/(UMax - UMin));
                        y = ((y - VMin)/(VMax - VMin));
            
                        faceMesh.uvCoords[(i * 2) + 0] = x;
                        faceMesh.uvCoords[(i * 2) + 1] = y;
                    }

                }
            
                // Face Vertex normals

                // We create a TColgp_Array10fDir here, which is a subclass of NCollection_Array1
                // Which has a constructor documented here: https://dev.opencascade.org/doc/occt-7.4.0/refman/html/class_n_collection___array1.html
                const myNormal = new this._oc.TColgp_Array1OfDir_2(1, numNodes); // see: https://dev.opencascade.org/doc/occt-7.5.0/refman/html/classgp___dir.html
                const ocTriangulateTool = this._oc.StdPrs_ToolTriangulatedShape.prototype.constructor; // OC docs: https://dev.opencascade.org/doc/occt-7.4.0/refman/html/class_std_prs___tool_triangulated_shape.html
                const ocPolyConnect = new this._oc.Poly_Connect_2(ocTriangulation); // OC docs: https://dev.opencascade.org/doc/occt-7.4.0/refman/html/class_poly___triangulation.html 
                ocTriangulateTool.Normal(curFace._ocShape, ocPolyConnect, myNormal);
                faceMesh.normals = new Array(myNormal.Length() * 3);

                for(let i = 0; i < myNormal.Length(); i++)
                {
                    let p = myNormal.Value(i + 1);

                    if(clonedShapeTransformation)
                    { 
                            p.Transform(clonedShapeTransformation);
                    }
                    else {
                            p.Transform(faceTransformation);
                    }

                    faceMesh.normals[(i * 3)+ 0] = p.X();
                    faceMesh.normals[(i * 3)+ 1] = p.Y();
                    faceMesh.normals[(i * 3)+ 2] = p.Z();
                }
            
                // Face triangles
                const triangles = ocTriangulation.get().Triangles();
                faceMesh.triangleIndices = new Array(triangles.Length() * 3);
                let validFaceTriCount = 0;

                for(let nt = 1; nt <= ocTriangulation.get().NbTriangles(); nt++) 
                {
                    let t = triangles.Value(nt);
                    let n1 = t.Value(1);
                    let n2 = t.Value(2);
                    let n3 = t.Value(3);

                    // Reverse order of Face Vertices if orientation of Face is Backward
                    if(faceOrientation == 1)
                    { 
                        let tmp = n1;
                        n1 = n2;
                        n2 = tmp;
                    }
                    faceMesh.triangleIndices[(validFaceTriCount * 3) + 0] = n1 - 1;
                    faceMesh.triangleIndices[(validFaceTriCount * 3) + 1] = n2 - 1;
                    faceMesh.triangleIndices[(validFaceTriCount * 3) + 2] = n3 - 1;
                    validFaceTriCount++;
                }
                
                faceMesh.numTriangles = validFaceTriCount;
                meshFaces.push(faceMesh);
                
                // clean up Face data
                ocTriangulation.delete(); // NOTE: Do we need to delete this? Clone does not seem to work
                ocPolyConnect.delete();

            } // end not null Face
            
        }); // end faces iteration

        // clean up
        ocMesher?.delete()

        this._meshCache.faces = meshFaces;

        return meshFaces;
    }

    /**
     *  Exports OC data to verbose mesh data for Three JS. 
     *  To avoid clear seperation between AY Geom library and Three we output here raw data
     *  There are interfaces defined in ExportModels.ts for clarity
     */
    @protectOC()
    toMeshShape(quality:MeshingQualitySettings): MeshShape
    {
        // As taken from https://github.com/zalo/CascadeStudio/blob/e90565990bc4131a6bbc2aa5334341bb350c8467/js/CADWorker/CascadeStudioShapeToMesh.js
        
        if (this.isEmpty())
        {
            console.error(`Shape::toMeshShape: null wrapped ocShape! Aborted mesh output`);
            return null;
        }
    
        const shapeMesh:MeshShape = { 
            objId: this._id,
            vertices: this.toMeshVertices(),
            edges: this.toMeshEdges(quality),
            faces: this.toMeshFaces(quality),
            style : this._getObjStyle(),
         };

        return shapeMesh;

    }

    //// SHAPECOLLECTION API ////
    /* For robustness a single Shape answers the most common ShapeCollection methods too:
        an op that MAY split (cutoffBy, difference, intersections) hands back one Shape or a
        collection depending on the geometry, and a script cannot know which in advance.
    */

    /** The first Shape of a single Shape is the Shape itself. Used to be an empty stub that
     *  returned undefined, so `shape.cutoffBy(other).first()` silently lost the shape. */
    first():this
    {
        return this;
    }

    //// EXPORT ////

    toData():Object
    {
        // override by individual Shape type
        return null;
    }

    /** Output all properties of this Shape into a { key value } row. This is where Calc gets its main data from */
    toTableData():Object
    {
        return {
            ocId : this._ocId,
            objId : this._id,
            // typing
            isCollection: false,
            type : this.type,
            // geometry properties
            isValid: this.valid(),
            bbox : this.bbox().toData(), 
            bboxWidth : this.bbox().width(),
            bboxDepth : this.bbox().depth(),
            bboxHeight : this.bbox().height(),
            center: this.center().toData(), // Vector as data
            numVertices : this.vertices().length,
            numEdges : this.edges().length,
            numWires : this.wires().length,
            numFaces : this.faces().length,
            numShells : this.shells().length,
            numSolids : this.solids().length,
            length : this.length(), 
            surface : this.surface(), // TODO
            area : this.area(), // TODO
            volume : this.volume(), // TODO
            // TODO: add programmatic instances in here, to do advanced calculations - for example distances
            // TODO: serialize BREP data?
        }
    }

    /** Export 2D Shape to SVG */
    toSVG(options:toSVGOptions = { all: false, annotations: true}):string
    {
        // for now use ShapeCollection.toSVG()
        // NOTE: this method will be overwriten in Edge
        return new ShapeCollection(this).toSVG(options);
    }

    /** Export this Shape as a GLB binary.
     *
     *  Goes through the shared exporter: the Shape is tessellated into its meshup stand-in
     *  (see brep/toMeshup.ts) and written by the mesh kernel's GLTF builder, so a per-Shape
     *  export is identical in format to what a whole scene produces.
     *
     *  NOTE: this replaces the old OpenCascade RWGltf_CafWriter route, which depended on
     *  GLTFBuilder methods that no longer exist and could not run. */
    async toGLTF(_options?:ExportGLTFOptions): Promise<ArrayBuffer>
    {
        const { brepShapeToMeshup } = await import('./toMeshup');
        const { SceneNode } = await import('@archiyou/meshup');

        const exported = brepShapeToMeshup(this as any);
        if(!exported)
        {
            throw new Error(`Shape::toGLTF(): this ${this.type} has no exportable geometry.`);
        }

        const root = SceneNode.root('scene');
        root.add(exported as any);
        return await root.toGLB() as unknown as ArrayBuffer;
    }

    /** Convenience method to save the shape to a file
     *   the extension determines the file format
     *   Supported formats: glb, svg, step, stl, dxf
    */
    async save(filename:string, options:any={}):Promise<string|undefined>
    {    
        return await new ShapeCollection(this).save(filename, options);
    }

    

}