/**
 * 
 *  ShapeCollection: A Collection with Shapes or ShapeCollections
 *   For example when with intersection and splits the Shapes into seperate Shape instances (Vertex, Edge, Wire, Face, Shell etc.)
 *
 *    ShapeCollection makes operating on multiple Shapes as easy as working on single Shapes (Inspired like JTS/GEOS). 
 *    
 *    TODO: Introduce typed ShapeCollections ShapeCollection<Edge> using generics
 */

 
// constants
import { SHAPE_EXTRUDE_DEFAULT_AMOUNT, SHAPE_SCALE_DEFAULT_FACTOR } from '.';

import type { ArchiyouApp, PointLike, PointLikeOrAnyShapeOrCollection,
         ShapeType, AnyShape, AnyShapeOrSequence, AnyShapeOrCollection,AnyShapeCollection, 
         MakeShapeCollectionInput,
         Pivot,AnyShapeSequence, Alignment, Bbox, Side, ProjectionOptions,
         MeshingQualitySettings,ExportGLTFOptions,
         LayoutOptions, 
         DimensionLevelSettings, AnnotationAutoDimStrategy,
         MeshShape, MeshShapeBuffer, MeshShapeBufferStats,
         Annotation, MainAxis, toDXFOptions, toSVGOptions  } from '.' // see types

import { Point, Vector, Shape, Vertex, Edge, Wire, Face, Shell, Solid, Brep } from './index'

// Scene + style come from the mesh kernel — one SceneNode graph and one Style model for both.
import { SceneNode } from '@archiyou/meshup'
import { renderDrawing } from '../../exporters/SVGExporter'
import type { StyleData } from '@archiyou/meshup'
import { Exporter } from './Exporter'
import { BaseAnnotation } from '../../annotator/AnnotatorBaseAnnotation'

import { isCoordArray, isPointLike, isPointLikeSequence, 
      isAnyShape, isAnyShapeCollection, isMainAxis, isSide } from './typeguards' // typeguards
 
import { flattenEntitiesToArray, flattenEntities, roundToTolerance, projectionOptions } from '.'  // utils


// special libraries
import { Color } from '@archiyou/meshup'
import { gridCounts, moveUntilTouching } from '@archiyou/meshup'
//import { packer } from 'guillotine-packer' // see: https://github.com/tyschroed/guillotine-packer
// import { DxfWriter, Units } from '@tarikjabiri/dxf'; // TODO: after refactor
 
 interface PackerItem {
   name:string
   width:number
   height:number
   shapeIndex:number
 }
 interface PackerResultItem {
   bin:number
   width:number
   height:number
   x:number
   y:number
   item:PackerItem
 }



// Import decorators directly (not via the barrel) — the barrel is a cycle and decorators
// run at class-definition time, before it has finished initialising.
import { checkInput } from './decorators'
import { hostModeler, hostUnits, hostAnnotator, nextName } from './host'
import { tagIs, tagCollectionIs } from '../ifcTag'
import { addAnchorMethods, copyMarks, type Anchor, type AnchorOptions, type PlaceOptions, type PlaceTarget } from '../anchors'
import { alignPartByPoints } from '../placing'
import { addHelperMethod } from '../helper'
import { addTopologyMethods } from '../topology/install'
import type { Topology } from '../topology/Topology'
import type { TopologyOptions } from '../topology/read'
import { getKernel } from "./index"
import type { Kernel, KShape } from "./kernel"

 export class ShapeCollection
 {
      /*  ShapeCollection cannot contain other ShapeCollections. Hierarchies live in the
          meshup SceneNode graph — see _layer. */
      /** The brep kernel. A lazy getter, not a field: ShapeCollections are constructed
       *  constantly (including before the kernel is loaded)and only a handful of methods —
       *  toKCompound() and friends — actually need the kernel. */
      get _k():Kernel { return getKernel() }
      /** Opaque back-reference to the host Modeler — see Shape._modeler and ./host.ts */
      _modeler:any = null;
      /** The scene layer node holding this collection's Shapes, when it is scene-backed.
       *  Mirrors meshup ShapeCollection._layer and is what the @colScene* decorators resolve. */
      _layer:SceneNode|null = null;
      /** Collection name, mirrored onto _layer. */
      _name:string|undefined;
      _parent:AnyShapeOrCollection;
      shapes:Array<AnyShape> = []; // No ShapeCollection here
      _groups:{[key:string]:Array<AnyShape>} = {}; // mechanism to define groups within ShapeCollection (experimental)

      _packerModule:any; // caching of dynamically imported guillotine-packer

      annotations:Array<Annotation> = []; // array of annotations associated with this ShapeCollection

      /** How a projection (elevation, isometry, section) put 3D onto this flat drawing: a point p
       *  lands at (p·u + offset[0], p·v + offset[1]). Moves keep it up to date; null for anything
       *  that is not a projection. See toScreen(), and meshup ShapeCollection._screen. */
      _screen:{ u:[number,number,number], v:[number,number,number], offset:[number,number] }|null = null;
   
      constructor(entities?:MakeShapeCollectionInput, ...args)
      {
         if (entities)
         {
            entities = (Array.isArray(entities) && !isCoordArray(entities)) ? entities.concat(args) : [entities, ...args];
            // NOTE: Array.flat() might be interesting, except it does collapse coord arrays. Manual way to flatten entities?
            entities = flattenEntities(entities); // NOTE: we could also use flattenEntitiesToArray

            this.fromAll(entities);
         }
      }

      /** Drop the kernel shapes of all Shapes */
      _clearKShapes()
      {
         this.shapes.forEach(s => s._clearKShape());
      }

      /** Try to convert anything to a ShapeCollection */
      // We use an incremental way of iterating over collections (Arrays, ShapeCollections), testing the entities and adding them
      // IMPORTANT TODO: if new ShapeCollection from existing one - what to do with taking over attributes? 
      @checkInput('MakeShapeCollectionInput', 'auto') // no conversion of types
      fromAll(entities?:MakeShapeCollectionInput):AnyShapeCollection
      {
         // protect against single PointLike
         entities = (Array.isArray(entities) && !isCoordArray(entities)) ? entities : [entities]; 
         entities = flattenEntities(entities); // NOTE: we could also use flattenEntitiesToArray
         
         this._addEntities(entities); // pack all together
         this._setFakeArrayKeys();
         this._setFakeNameKeys();

         return this;
      }

      /** Class method */
      static fromAll(s:any,...args):ShapeCollection
      {
         let entities = (Array.isArray(s) && !isCoordArray(s)) ? s.concat(args) : [s, ...args];
         return new ShapeCollection().fromAll(entities);
      }

      /** Add entities (geometry and shapes) to Shape Collection */
      // Extra: add entities as group to organize shapes inside the ShapeCollection
      @checkInput(['MakeShapeCollectionInput', ['String', null]], ['auto','auto']) // no conversion of types
      _addEntities(entities?:MakeShapeCollectionInput, group?:string):AnyShapeCollection
      {
         if(entities == null)
         {
            return this;
         }
         
         let allEntities = flattenEntitiesToArray(entities);

         // auto grouping strategy: for now only group when incoming entities is a Collection and if a name is given to the collection
         
         allEntities.forEach( es => 
         {
            let addedShapes = []; // keep track of added Shapes for grouping

            if (es === null || es === undefined) // null of undefined
            {
               console.warn('ShapeCollection::_addEntities: Skipped nullish entity!')
            }
            else if(isPointLike(es))
            {
               let vertex = (!(es instanceof Vertex)) ? new Vertex(es as PointLike) : es as Vertex;
               addedShapes.push(vertex);
               this.shapes.push(vertex); // IMPORTANT: don't make new Vertex is already one: otherwise problems with selectors!
            }
            // single ShapeCollection
            else if(isAnyShapeCollection(es))
            {
               // auto grouping - keeps track of the previous collection
               if(!group) // if not already user defined group
               { 
                  const collName = (es as ShapeCollection).getName() as string;
                  group =  (collName !== 'UnnamedShapeCollection') ? collName : null;
               }

               // flatten an given ShapeCollection into this one
               const shapes = (es as ShapeCollection).shapes.filter(s => !s.isEmpty()); // Check for validity of Shapes
               this.shapes = this.shapes.concat(shapes);
               this.annotations = this.annotations.concat((es as ShapeCollection).annotations); // Merge annotations of incoming ShapeCollection too
               addedShapes = addedShapes.concat(shapes);
            }
            // one of the Modeler's own collections (meshup's: they carry the scene in brep mode
            // too, holding brep Shapes): its shapes, collections within it flattened
            else if(typeof (es as any)?.isShapeCollection === 'function' && (es as any).isShapeCollection())
            {
               const before = this.shapes.length;
               this._addEntities((es as any).toArray());
               addedShapes = addedShapes.concat(this.shapes.slice(before));
            }
            else if(isPointLikeSequence(es)) // NOTE: this needs to be later than single ShapeCollection
            {
               const points = new ShapeCollection(es); // bring all point sequences in collection
               points.forEach( e => 
               {
                  if(isPointLike(e))
                  {
                     let vertex = (!(e instanceof Vertex)) ? new Vertex(e) : e;
                     this.shapes.push(vertex);
                     addedShapes.push(vertex);
                  }
                  else if(isAnyShape(e))
                  {
                     if ( !((e as Shape).isEmpty()) )
                     {
                        this.shapes.push(e as Shape);
                        addedShapes.push(e);
                     }
                     else {
                        console.warn(`ShapeCollection::_addEntities: Empty Shape detected: ${e}. Skipped!`);
                     }
                  }
                  else if(isAnyShapeCollection(e))
                  {
                     let vertices = (e as ShapeCollection).getShapesByType('Vertex');
                     this.concat( vertices ); // append all vertices in collection
                     addedShapes = addedShapes.concat(vertices);
                  }
               })
            }
            // single Shape: also protect against empty Shapes
            else if(isAnyShape(es))
            {
               if (!((es as Shape).isEmpty()))
               {
                  this.shapes.push(es as AnyShape);
                  addedShapes.push(es);
               }
               else {
                  console.warn(`ShapeCollection::_addEntities: Empty Shape ("${es.type}") detected. Skipped!`)
               }
            }
            else {
               console.warn(`ShapeCollection::_addEntities: Unknown entity ${es}: Skipped!`);
            }

            // order incoming entities in group (NOTE: can be an array of ShapeCollections)
            if (group)
            {
               if(this._groups[group])
               {
                  this._groups[group] = this._groups[group].concat(addedShapes)
               }
               else {
                  this._groups[group] = addedShapes;
               }
               group = null; // reset
            }
         }
         );

         this._setFakeGroupKeys();

         return this;
      }

      /** Add entities as named group */
      // TODO: organize scene tree too!
      @checkInput([['String', null], 'MakeShapeCollectionInput'], ['auto','auto']) // no conversion of types
      addGroup(group?:string, entities?:MakeShapeCollectionInput):AnyShapeCollection
      {
         let c = this._addEntities(entities, group);
         this._setFakeGroupKeys();
         return c;
      }

      _defineGroup(name:string, shapes?:ShapeCollection)
      {
         if(!shapes){ shapes = this }

         if(!name)
         {
            return null;
         }

         if(this._groups[name])
         {
            this._groups[name] = this._groups[name].concat(shapes.toArray());
         }
         else {
            this._groups[name] = shapes.toArray();
         }

         this._setFakeGroupKeys();
      }

      /** Get available groups in this ShapeCollection */
      groups():Array<string>  
      {
         return Object.keys(this._groups);
      }

      /** Names of all groups in this collection. Same as groups(), as meshup names it */
      groupNames():Array<string>
      {
         return this.groups();
      }

      /** Get shapes in group as ShapeCollection */
      getGroup(name:string):ShapeCollection
      {
         if(name)
         {
            return (this._groups[name]) ? new ShapeCollection(this._groups[name]) : null;
         }
         return null;
      }

      /** Alias for getGroup */
      group(name:string):ShapeCollection
      {
         return this.getGroup(name);
      }

      /** Iterate over Shapes by group, ungrouped Shapes are grouped together 
       *    NOTE: for grouping within ShapeCollection see ShapeCollection addGroup()
       *    This is not the same as the global group() function that makes a ShapeCollection
      */
      forEachGroup(func:(groupName:string, groupedShapes:ShapeCollection) => void)
      {
         const allGroupedShapes = new ShapeCollection();
         this.groups().forEach((groupName) => 
         {
            const groupedShapes = this.getGroup(groupName)
            func(groupName, groupedShapes);
            allGroupedShapes.add(groupedShapes);
         })

         // gather ungrouped Shapes as one group
         const nonGroupedShapes = this.shallowCopy().remove(allGroupedShapes)
         if (nonGroupedShapes.length)
         {
            func(null, nonGroupedShapes)
         }
      }


      /** EXPERIMENTAL: try to be compatible with Arrays by setting index keys on this instance
       *  @param from the first Shape that is new, when some were only added at the end: all of them
       *     again for every Shape makes adding thousands one by one slow */
      _setFakeArrayKeys(from:number=0)
      {
         if (from > 0 && this[from - 1] === this.shapes[from - 1] && this[from] === undefined)
         {
            this.shapes.slice(from).forEach((shape, i) => this[from + i] = shape);
            return;
         }
         // remove previous if any
         let i = 0;
         while(true)
         {
            if (this[i])
            {
               delete this[i];
               i++;
            }
            else {
               break;
            }
         }
         // add fake keys
         this.shapes.forEach( (shape,index) => this[index] = shape);
      }

      /** EXPERIMENTAL: Set references to Shapes by name directly on instance */
      _setFakeNameKeys()
      {
         this.shapes.forEach(s => {
            if(s.name() && s[s.name() as string] === undefined) // don't overwrite existing properties
            {
               this[s.name() as string] = s;
            }
         })
      }

      /** EXPERIMENTAL: directly access groups by adding property to instance 
       *   TODO: Check for overwriting properties!
      */
      _setFakeGroupKeys()
      {
         Object.entries(this._groups).forEach(([k,v]) => { 
            if (this[k] === undefined)  // don't set existing props (like shapes) because this will break access to real data
            { 
               this[k] = new ShapeCollection(v) 
            }
         }); 
      }

      //// TRANFORMATIONS ////

      /** The kernel shapes of the Shapes */
      toKShapes():Array<KShape>
      {
         return this.shapes.map( shape => shape._kShape ).filter(k => k != null);
      }

      /** Combine all children Shapes into one compound kernel shape (for export) */
      toKCompound():KShape
      {
         return this._k.makeCompound(this.toKShapes());
      }

      getShapes():Array<AnyShape>
      {
         return this.shapes;
      }

      //// ARRAY API ////

      /** Array API - for consitent API with Array */
      get length():number
      {
         return this.count();
      }

      /** Array API - For consistency with Array */
      @checkInput('AnyShapeSequence', 'ShapeCollection')
      concat(other:AnyShapeSequence):AnyShapeCollection
      {
         other = other as ShapeCollection;
         this.shapes = this.shapes.concat(other.shapes);
         this.annotations = this.annotations.concat(other.annotations); // Merge annotations of incoming ShapeCollection too
         this._setFakeArrayKeys();
         return this;
      }

      /** Array API — with one deliberate difference from `Array.prototype.map`: when EVERY
       *  result is a Shape (or a ShapeCollection), the results come back as a ShapeCollection,
       *  so collection methods stay chainable the way they do off filter().
       *  A callback that produces values (numbers, strings, Points) answers with a plain Array,
       *  so `col.map(s => s.bbox().width())` reads back the numbers instead of losing them to
       *  _addEntities(). This used to wrap unconditionally. Same contract as the mesh kernel's
       *  ShapeCollection.map(), so a script behaves the same in both. */
      map(mapFunc: (element:AnyShape, index?:number, array?:Array<AnyShape>) => AnyShapeOrCollection ):AnyShapeCollection
      map<T>(mapFunc: (element:AnyShape, index?:number, array?:Array<AnyShape>) => T ):Array<T>
      map<T>(mapFunc: (element:AnyShape, index?:number, array?:Array<AnyShape>) => T ):AnyShapeCollection|Array<T>
      {
         const results = this.shapes.map(mapFunc);
         const allShapes = results.length > 0
            && results.every((r:any) => isAnyShape(r) || isAnyShapeCollection(r));
         return (allShapes) ? new ShapeCollection(results as Array<any>) : results;
      }

      /** Array API  */
      every(checkFunc: (element:AnyShape, index?:number, array?:Array<AnyShape>) => boolean ):boolean
      {
         return this.shapes.every(checkFunc);
      }

      /** Add Shape to ShapeCollection */
      @checkInput('AnyShapeOrCollection', 'ShapeCollection')
      add(shapes?:AnyShapeOrSequence, ...args):this
      {
         // TODO: Adding to ShapeCollection is by reference. This makes it not exclusively owned
         // This sometimes leads to bugs, especially in map/forEach loops and global variables (not using let/const)
         const before = this.shapes.length;
         this._addEntities([shapes, ...args])
         this._setFakeArrayKeys(before);

         return this;
      }

      /**  Array API - Add Shape to ShapeCollection*/
      @checkInput('AnyShape', 'auto')
      push(shape:AnyShape):ShapeCollection
      {
         this.add(shape);
         return this;
      }

      /** Add Shape to ShapeCollection but not if it is already in it */
      @checkInput('AnyShapeOrCollection', 'ShapeCollection')
      addUnique(shapes?:ShapeCollection, ...args):this
      {
         const hashes = this.shapes.map(s => s._hashcode());
         const newShapes = shapes.toArray().filter(s => !hashes.includes(s._hashcode()))
         this.add(newShapes);
         return this;
      }

      /** Remove Shapes from ShapeCollection */
      @checkInput('AnyShapeOrCollection', 'ShapeCollection')
      remove(shapes:AnyShapeOrCollection, ...args): ShapeCollection
      {
         let removeShapes = shapes as ShapeCollection;

         this.shapes = this.shapes.filter( s => !removeShapes.has(s));

         // check groups and remove if needed
         Object.values(this._groups).forEach( groupColl => 
         {
            removeShapes.forEach((removeShape) => {
               const indexOf = groupColl.indexOf(removeShape)
               if( indexOf !== -1)
               {
                  groupColl.splice(indexOf, 1)
               }
            })
         })

         this._setFakeArrayKeys();
         this._setFakeGroupKeys();

         return this;
      }

      /** Clear current ShapeCollection */
      empty():this
      {
         this.remove(this);
         return this;
      }



      /** Add Shape at beginning of collection */
      @checkInput('AnyShape', 'auto')
      prepend(shape:AnyShape):ShapeCollection
      {
         this.shapes = [shape].concat(this.shapes);
         this._setFakeArrayKeys();
         return this;
      }


      /** Add Shape to right of current ShapeCollection */
      @checkInput('AnyShape', 'auto')
      addAligned(shape:AnyShape):this
      {
         const NEXT_MARGIN = 10;

         if(this.isEmpty())
         {
            // just add new Shape in center
            this.add(shape.moveToOrigin());
         }
         else {
            // add new Shape next other shapes
            let shapePosition = this.center().add(this.bbox().width() + NEXT_MARGIN + shape.bbox().width());
            this.add(shape.moveTo(shapePosition));
         }

         return this;
      }

      @checkInput(['AnyShapeOrCollection','AnyShapeOrCollection'],['ShapeCollection','ShapeCollection'])
      replace(shapes:AnyShapeOrCollection, newShapes:AnyShapeOrCollection):ShapeCollection
      {
         this.remove(shapes as ShapeCollection)
         this.add(newShapes as ShapeCollection);

         return this;
      }

      //// SHAPE API ////

      /** Set attribute to all shapes */
      attribute(key:string, value:any):AnyShapeCollection
      {
         if(!(typeof(key) === 'string') || !value){ throw new Error(`ShapeCollection::atribute: Please supply a key and value! (ie. attribute('name', 'archiyou'))`) }

         this.forEach(shape => shape.attribute(key,value))

         return this;
      }

      /** Shape API - move all Shapes in ShapeCollection */
      @checkInput('PointLike','Vector') // this automatically transforms Types
      move(vector:PointLike, ...args):AnyShapeCollection
      {
         this.shapes.forEach( shape => shape.move(vector as Vector));
         this._moveScreen(vector as Vector);

         return this;
      }

      /** Where a 3D point lands in this projection: the transform the isometry, elevation or
       *  section applied to the model, followed by any move since. Null when this collection is
       *  not a projection. Same as meshup ShapeCollection.toScreen().
       *
       *  ```ts
       *  front = model.elevation('front');
       *  front.toScreen(model.bbox().max()); // the top corner, as drawn
       *  ```
       */
      toScreen(point:PointLike):Point|null
      {
         if(!this._screen){ return null }
         const p = new Point(point);
         const { u, v, offset } = this._screen;
         return new Point(p.x*u[0] + p.y*u[1] + p.z*u[2] + offset[0], p.x*v[0] + p.y*v[1] + p.z*v[2] + offset[1], 0);
      }

      /** Set how a projection put 3D onto this drawing: a point p lands at (p·u, p·v) */
      _setScreen(u:PointLike, v:PointLike):this
      {
         const [a, b] = [new Vector(u), new Vector(v)];
         this._screen = { u: [a.x, a.y, a.z], v: [b.x, b.y, b.z], offset: [0, 0] };
         return this;
      }

      /** Turn the projection transform with a rotation of the drawing around z, about `pivot`:
       *  for a projection that turns what it drew */
      _turnScreen(degrees:number, pivot:PointLike):this
      {
         if(!this._screen){ return this }
         const r = degrees * Math.PI / 180;
         const [c, s] = [Math.cos(r), Math.sin(r)];
         const turn = (x:number, y:number):[number,number] => [c*x - s*y, s*x + c*y];
         const { u, v, offset } = this._screen;
         const p = new Point(pivot);
         const [ox, oy] = turn(offset[0] - p.x, offset[1] - p.y);
         const rows = [0, 1, 2].map(i => turn(u[i], v[i]));
         this._screen = {
            u: rows.map(r => r[0]) as [number,number,number],
            v: rows.map(r => r[1]) as [number,number,number],
            offset: [ox + p.x, oy + p.y],
         };
         return this;
      }

      /** What travels with a move of the drawing: its projection transform and the annotations
       *  linked to it (like the dimension lines a projection carries over), which would otherwise
       *  stay behind where the drawing was made. Same as meshup ShapeCollection.translate() */
      _moveScreen(vector:Vector):void
      {
         if(this._screen)
         {
            this._screen.offset = [this._screen.offset[0] + vector.x, this._screen.offset[1] + vector.y];
         }
         this.annotations.forEach(a => (a as any)?.translate?.(vector.x, vector.y, vector.z));
      }



      /**  Shape API - Move center of Collection to a given point */
      // NOTE: This might be a bit weird: Moving all Shapes in this Collection to the same coordinate */
      @checkInput('PointLike','Vector') // this automatically transforms Types
      moveTo(to:PointLike, ...args):AnyShapeCollection
      {
         let moveVec = (to as Vector).subtract(this.center().toVector());
         this.shapes.forEach( shape => shape.move(moveVec));
         this._moveScreen(moveVec);

         return this;
      }

      /** Move the whole Collection along `direction` until one of its Shapes touches `other`, or
       *  stops `gap` short of it. See Shape.moveUntil() */
      moveUntil(other:AnyShapeOrCollection, direction:string|PointLike, gap:number=0):AnyShapeCollection
      {
         const dir = (typeof direction === 'string') ? direction : new Point(direction).toArray() as [number, number, number];
         moveUntilTouching(this as any, other as any, dir, gap,
            () => Math.min(...this.shapes.map(shape => shape.distance(other))), 'ShapeCollection.moveUntil()');
         return this;
      }

      /** Center Shape so that the center of the Shape is at the origin */
      moveToOrigin():AnyShapeCollection
      {
         this.moveTo(0,0,0);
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
      
      /** Move shapes to given x coordinate */
      @checkInput(Number, 'auto')
      moveToX(x:number):this
      {
         this.shapes.forEach(s => s.moveToX(x));
         return this;
      }

      /** Move shapes to given x coordinate */
      @checkInput(Number, 'auto')
      moveToY(y:number):this
      {
         this.shapes.forEach(s => s.moveToY(y));
         return this;
      }

      /** Move shapes to given x coordinate */
      @checkInput(Number, 'auto')
      moveToZ(z:number):this
      {
         this.shapes.forEach(s => s.moveToZ(z));
         return this;
      }

      /** Shape API */
      @checkInput([ [Number,0],[Number,0], [Number,0], ['Pivot', 'center']], [Number,Number,Number,'auto']) // IMPORTANT: not able to directly convert Pivot to Vector because pivot needs current Shape (can that be accessed in decorator?)
      rotateEuler(degX?:number, degY?:number, degZ?:number, pivot?:PointLike):AnyShapeCollection
      {
         if (pivot === 'center'){ pivot = this.center();} // use center of ShapeCollection as pivot, not of individual Shape
         this.shapes.forEach( shape => shape.rotateEuler(degX, degY, degZ, pivot));
         return this;
      }

      /** Shape API */
      @checkInput([ [Number,0],[Number,0], [Number,0], ['Pivot', 'center']], [Number,Number,Number,'auto']) // IMPORTANT: not able to directly convert Pivot to Vector because pivot needs current Shape (can that be accessed in decorator?)
      rotatedEuler(degX?:number, degY?:number, degZ?:number, pivot?:PointLike):AnyShapeCollection
      {
         let newCollection = this.copy();
         if (pivot === 'center'){ pivot = this.center();} // use center of ShapeCollection as pivot, not of individual Shape
         newCollection.shapes.forEach( shape => shape.rotateEuler(degX, degY, degZ, pivot));
         return this;
      }

      /** Shape API - Rotate all Shapes around their centers with a given x,y,z angles */
      @checkInput('PointLike', Vector)
      rotate(r:PointLike, ...args):AnyShapeCollection // allows flattened notation rotate(180,0,-90)
      {
         let rv = r as Vector; // automatically converted to Vector
         let newCollection = new ShapeCollection();
         newCollection.shapes.forEach( shape => shape.rotateX(rv.x).rotateY(rv.y).rotateZ(rv.z) );
         return this;
      }

      /** Shape API - Rotate all Shapes around the x-axis with a given angle and given pivot (default: center) */
      @checkInput([Number,['Pivot','center']], [Number, 'auto'])
      rotateX(deg:number, pivot?:Pivot):AnyShapeCollection
      {
         if (pivot === 'center'){ pivot = this.center();} // use center of ShapeCollection as pivot, not of individual Shape
         this.shapes.forEach( shape => shape.rotateX(deg, pivot));
         return this;
      }

      /** Shape API - Rotate all Shapes around the y-axis with a given angle and given pivot (default: center) */
      @checkInput([Number,['Pivot','center']], [Number, 'auto'])
      rotateY(deg:number, pivot?:Pivot):AnyShapeCollection
      {
         if (pivot === 'center'){ pivot = this.center();} // use center of ShapeCollection as pivot, not of individual Shape
         this.shapes.forEach( shape => shape.rotateY(deg, pivot));
         return this;
      }

      /** Shape API - Rotate all Shapes around the z-axis with a given angle and given pivot (default: center of ShapeCollection) */
      @checkInput([Number,['Pivot','center']], [Number, 'auto'])
      rotateZ(deg:number, pivot?:Pivot):AnyShapeCollection
      {
         if (pivot === 'center'){ pivot = this.center();} // use center of ShapeCollection as pivot, not of individual Shape

         this.shapes.forEach( shape => shape.rotateZ(deg, pivot));
         return this;
      }

      /** Shape API - Rotate all Shapes around a specific axis with a given angle (default: [0,0,1]) and given pivot (default: center) */
      @checkInput([Number,['PointLike',[0,0,1]],['Pivot','center'] ], [Number, 'Vector', 'auto'])
      rotateAround(angle:number, axis?:PointLike, pivot?:Pivot):AnyShapeCollection
      {
         if (pivot === 'center'){ pivot = this.center();} // use center of ShapeCollection as pivot, not of individual Shape
         this.shapes.forEach( shape => shape.rotateAround(angle, axis, pivot));

         return this;
      }

      /** Scale entire ShapeCollection */
      @checkInput([['PointLike',SHAPE_SCALE_DEFAULT_FACTOR], ['PointLike', null]],['auto','Point'])
      scale(factor?:number|PointLike, pivot?:PointLike):AnyShapeCollection
      {
         pivot = pivot || this.center();
         this.shapes.forEach( shape => shape.scale(factor,pivot));
         return this;
      }

      /** Scale entire ShapeCollection and return copy */
      @checkInput([['PointLike',SHAPE_SCALE_DEFAULT_FACTOR], ['PointLike', null]],['auto','Point'])
      scaled(factor?:number|PointLike, pivot?:PointLike):AnyShapeCollection
      {
         let newCollection = this._copy();
         newCollection.scale(factor, pivot);
         return newCollection;
      }

      /** Shape API - Align Shapecollection to other Shape or ShapeCollection */
      @checkInput(['AnyShapeOrCollection',['Pivot','center'],['Alignment', 'center']],['ShapeCollection','auto','auto'])
      align(other:AnyShapeOrCollection, pivot?:Pivot, alignment?:Alignment):AnyShapeOrCollection
      {
         const otherCollection = other as ShapeCollection; // autoconverted
         const others = (otherCollection.count() === 1) ? otherCollection.first() : otherCollection;

         // pivot using bbox() of ShapeCollection
         const pivotAlignPerc:Array<number> = (this.bbox().shape())._alignPerc(pivot)
         const fromPosition = this.bbox().getPositionAtPerc(pivotAlignPerc).toVector();
         const toPosition = (ShapeCollection.isShapeCollection(others)) 
                                ? others.bbox().getPositionAtPerc((others.bbox().shape())._alignPerc(alignment)).toVector()
                                : (others as Shape)._alignPosition(alignment); // start/end of a linear Shape

         this.move(toPosition.subtracted(fromPosition));

         return this;
      }

      /** Shape API - Move and turn the collection as one, so its points go to those given: see Shape.alignByPoints() */
      alignByPoints(fromPoints:Array<PointLike|string>, toPoints:Array<PointLike>, withScale:boolean=false):this
      {
         alignPartByPoints(this, fromPoints, toPoints, withScale);
         return this;
      }

      /** Shape API - Same as alignByPoints() but returns a copy */
      alignedByPoints(fromPoints:Array<PointLike|string>, toPoints:Array<PointLike>, withScale:boolean=false):ShapeCollection
      {
         return this.copy().alignByPoints(fromPoints, toPoints, withScale);
      }

      /** Shape API - */
      rotateVecToVec(...args):AnyShapeCollection
      {
         console.warn('ShapeCollection.rotateVecToVec: **** TO BE IMPLEMENTED ****');
         return this;
      }

      /** Shape API - Make an geometric array by offset ShapeCollection */
      array(size:number|Array<number>, spacings:number|Array<number>):AnyShapeCollection
      {
         let newShapes = new ShapeCollection();
         this.shapes.forEach( shape => {
            newShapes.add( shape.array(size,spacings));
         });

         return newShapes;
      }

      /** Shape API */
      @checkInput([Number,'PointLike'], [Number, 'Point']) 
      _array1D(size:number, spacingOffset:PointLike):AnyShapeCollection
      {
         let newCollection = new ShapeCollection();
         this.shapes.forEach( shape => {
            newCollection.add( shape._array1D(size,spacingOffset));
            // NOTE: array always returns the original Shape too - we get doubles in new ShapeCollection
         });

         return newCollection.unique(); // Remove doubles with unique()
      }


      /** Shape API - Mirror Shapes relative to X-plane (x=0) with its collection center as pivot or given offset x-coord */
      @checkInput([[Number,null]], ['auto'])
      mirrorX(offset?:number):AnyShapeCollection
      {
         offset = offset ?? this.center().y; // based on given offset or center of collection

         this.shapes.forEach( shape => {
            shape.mirrorX(offset);
         })
         return this;
      }

      /** Shape API - Mirror copies of Shapes relative to X-plane (x=0) with its collection center as pivot or given offset x-coord */
      @checkInput([[Number,null]], 'auto')
      _mirroredX(offset?:number)
      {
         const newCollection = new ShapeCollection();
         offset = (offset !== null) ? offset : this.center().y; // based on given offset or center of collection
         this.shapes.forEach(shape => newCollection.add(shape._mirroredX(offset)));
         return newCollection;
      }

      /** Shape API - Mirror copies of Shapes relative to X-plane (x=0) with its collection center as pivot or given offset x-coord */
      @checkInput([[Number,null]], 'auto')
      mirroredX(offset?:number)
      {
         return this._mirroredX(offset);
      }

      /** Shape API - Mirror Shapes relative to Y plane (y=0) with its collection center as pivot or given offset y-coord */
      @checkInput([[Number,null]], 'auto')
      mirrorY(offset?:number):AnyShapeCollection
      {
         offset = offset ?? this.center().x; // based on given offset or center of collection

         this.shapes.forEach( shape => {
            shape.mirrorY(offset);
         })
         return this;
      }

      /** Shape API - Mirror copies of Shapes relative to Y plane (y=0) with its collection center as pivot or given offset y-coord */
      @checkInput([[Number,null]], 'auto')
      _mirroredY(offset?:number)
      {
         const newCollection = new ShapeCollection();
         offset = offset ?? this.center().x // based on given offset or center of collection
         this.shapes.forEach(shape => newCollection.add(shape._mirroredY(offset)));
         return newCollection;
      }

      /** Shape API - Mirror copies of Shapes relative to Y plane (y=0) with its collection center as pivot or given offset y-coord */
      @checkInput([[Number,null]], 'auto')
      mirroredY(offset?:number)
      {
         return this._mirroredY(offset);
      }

      /** Shape API - Mirror Shapes relative to Z plane (z=0) with its collection center as pivot or given offset z-coord */
      @checkInput([[Number,null]], 'auto')
      mirrorZ(offset?:number):AnyShapeCollection
      {
         offset = offset ?? this.center().z; // based on given offset or center of collection
         this.shapes.forEach( shape => {
            shape.mirrorZ(offset);
         })
         return this;
      }

      /** Shape API - Mirror copies of Shapes in Z-plane (z=0) with its collection center as pivot or given offset z-coord */
      @checkInput([[Number,null]], 'auto')
      _mirroredZ(offset?:number)
      {
         const newCollection = new ShapeCollection();
         offset = offset ?? this.center().z; // based on given offset or center of collection
         this.shapes.forEach(shape => newCollection.add(shape._mirroredZ(offset)));
         return newCollection;
      }

      /** Shape API - Mirror copies of Shapes relative to XZ plane with its collection center as pivot or given offset z-coord */
      @checkInput([[Number,null]], 'auto')
      mirroredZ(offset?:number)
      {
         return this._mirroredZ(offset);
      }

      /** Shape API - offset Shapes in Collection */
      @checkInput([[Number,null],[String, null],['PointLike', null]], ['auto', 'auto', 'Vector'])
      offset(amount?:number, type?:string, onPlaneNormal?:PointLike):AnyShapeCollection
      {
         this.shapes.forEach( shape => (shape as Shape).offset(amount, type, onPlaneNormal) )

         return this;
      }


      /** Shape API - Extrude Shapes in ShapeCollection a certain amount in a given direction (default: [0,0,1]) */
      @checkInput([ [Number, SHAPE_EXTRUDE_DEFAULT_AMOUNT], ['PointLike', null ]], [Number, 'auto'])
      extrude(amount?:number, direction?:PointLike):AnyShapeCollection
      {
         // Each Shape's extrude() replaces it in the scene and hands back the NEW Shape (a Face
         // becomes a Solid). Return those, as meshup does — a collection still holding the old
         // Faces would fuse into a hollow Shell at the next union().
         const results = this.shapes
            .map(shape => shape.extrude(amount, direction) ?? shape)
            .flatMap(r => ShapeCollection.isShapeCollection(r) ? (r as unknown as ShapeCollection).toArray() : [r as AnyShape]);
         return new ShapeCollection(results);
      }


      @checkInput([Number, [String, 'center']], [Number, String])
      thicken(amount:number,  direction?:string):ShapeCollection
      {
         this.forEach( shape => 
         {
           shape.thicken(amount, direction) 
         })
         return this;
      }


      /* !!!! TODO  SHAPE API !!!!
         
         more operations that make sense:
         - thicken
         - sweep?
         - loft?

      */

      /** Just a simple forwarder fillet */
      fillet(radius:number, at?:any):ShapeCollection
      {
         const SHAPES_FILLET = ['Wire','Face', 'Solid']
         this.forEach( 
            shape => {
               if (SHAPES_FILLET.includes(shape.type))
               {
                  (shape as Wire|Face|Solid)?.fillet(radius, at)
               }
            });
         return this;
      }

      /** Shape API: Copy entire ShapeCollection and its Shapes and return a new one */
      _copy():ShapeCollection
      {
         const newShapeCollection = new ShapeCollection();
         // copy by group - including non-grouped shapes as seperate group (=null)
         this.forEachGroup( (groupName, groupShapes) => 
         {
            const copiedShapes = groupShapes.map(shape => shape._copy())
            newShapeCollection.addGroup(groupName, copiedShapes); 
         })
         newShapeCollection.setName( nextName( 'CopyOf' + this.getName() ));
         newShapeCollection._setFakeArrayKeys();
         copyMarks(this, newShapeCollection);

         return newShapeCollection;
      }

      /** Shape API: Copy entire ShapeCollection and its Shapes and return a new one (add to Scene) */
      // NOTE: this is a deep copy! We use this by default to be in line with Shape API
      copy():ShapeCollection
      {
         const newShapeCollection = this._copy();
         newShapeCollection._addToScene(); // copies of tmp() Shapes stay tmp
         return newShapeCollection;
      }

      /** Make new ShapeCollection without copying the Shapes */
      shallowCopy():ShapeCollection
      {
         return new ShapeCollection(this.shapes);
      }

      clone():ShapeCollection
      {
         return new ShapeCollection(this.shapes.map(s => s.clone()));
      }

      /** Shape API — a getter, matching Shape.type and meshup's SceneNodeShape contract.
       *  NOTE: this was a method in the pre-monorepo sources. Everything now reads it as a
       *  property, so leaving it callable made `isShapeCollection()` compare a function to a
       *  string and always answer false. */
      get type():string
      {
         // TODO: Distinguish between: Mixed and the same geometries (like ShapeCollection, EdgeCollection, VertexCollection etc)
         return 'ShapeCollection';
      }

      /** Shape API */
      isShape():boolean
      {
         return false; // Don't make this return - it turns out it's confusing!
      }

      /** Shape/ShapeCollection API consistency */
      isShapeCollection():boolean
      {
         return this.type == 'ShapeCollection';
      }

      /** meshup's ShapeCollection and scene decorators accept anything answering true here. */
      isShapeClass():boolean
      {
         return true;
      }

      /* Test if a given object is a ShapeCollection */
      static isShapeCollection(obj:any): boolean
      {
         return (!obj) ? false : (obj.type && obj.type == 'ShapeCollection');
      }

      /** Shape API */
      center():Point
      {
         switch (this.count())
         {
            case 0:
               return null;
            case 1:
               return (this.first().bbox()) ? this.first().bbox().center() : null; 
            default:
               return this.bbox().center();
         }
      }

      /** Check if all Shapes in this collection are 2D and on the same plane */
      is2D()
      {
         if(!this.shapes.every(s => s.is2D()))
         {
            return false
         }
         else {
            // check same axis
            const firstShape2DAxisMissing = this.first().bbox().axisMissingIn2D();
            return this.shapes.every(s => s.bbox().axisMissingIn2D() === firstShape2DAxisMissing);
         }
      }

      /* If this ShapeCollection is 3D */
      is3D():boolean
      {
         return this.bbox().is3D()
      }

      /** Shape API - get combined bbox of all Shapes in Collection */
      bbox(withAnnotations:boolean=false):Bbox|null
      {
         if(this.length == 0) return null;

         let combinedBbox = this.first().bbox(withAnnotations);
         this.shapes.forEach((shape,i) => {
            if(i > 0)
            {
               // This does not take in the shapes not tied to shapes
               const bbox = shape.bbox(withAnnotations);
               if(bbox)
               {
                  combinedBbox = combinedBbox.added(bbox);
               }
            }
         })
         
         if(withAnnotations)
         {
            // Add Annotations linked to Collection
            this.getAnnotations().forEach( a => combinedBbox = combinedBbox.added((a.toShape() as any).bbox(false)));
            
            // Extra: enlarge bbox with possible Annotations within or nearby
            /*
            this._brep._annotator.getAnnotationsInBbox(combinedBbox)
                  .forEach( a => combinedBbox = combinedBbox.added(a.toShape().bbox(false)));
            */
         }

         // link this collection to Bbox so it can link annotations
         combinedBbox.setParent(this);
         combinedBbox._fromShape(this); // so bbox().box() etc land in the collection's scene

         return combinedBbox;
      }

      /** Shape API: get combined Shape area */
      area():number
      {
         return this.reduce((agg,s) => agg + s.area(), 0)
      }

      /** Shape API: get combined Shape volume */
      volume():number
      {
         return this.reduce((agg,s) => agg + s.volume(), 0)
      }

      /** Shape API */
      _hashcode():string
      {
         // TODO: We need to have this to be consistent with Shape
         return null;
      }
      

      /** Shape API */
      @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
      _intersections(others:PointLikeOrAnyShapeOrCollection):ShapeCollection
      {         
         if(this.count() == 0)
         {
            // no Shapes in ShapeCollection
            return this;
         }

         if (isPointLike(others))
         {
            others = new Point(others)._toVertex(); // convert PointLike to Vertex so it is a Shape
         }

         let intersections = new ShapeCollection();
         this.forEach(shape => {
            let curIntersections = shape._intersections(others); // can be one shape of a ShapeCollection
            if (curIntersections)
            {
               intersections.add(curIntersections); // ShapeCollections will be flattened
            }
         })

         return intersections;
      }

      /** Create intersecting Shapes between Shapes in this collection and other Shape or Collection */
      @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
      intersections(others:PointLikeOrAnyShapeOrCollection):ShapeCollection
      {
         return this._intersections(others)
      }

      /** What the Shapes in this collection share with other(s): the Shape itself when it is one,
       *  a ShapeCollection when there are several, null when there is nothing. The same answer as
       *  meshup's; intersections() always gives a collection. */
      @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
      intersection(others:PointLikeOrAnyShapeOrCollection):AnyShape|ShapeCollection
      {
         const found = this.toArray().map(shape => shape._intersection(others)).filter(s => s);
         return new ShapeCollection(found).checkSingle();
      }

      /** Get Shapes that intersect with given Shape(s) */
      @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
      intersecting(other:PointLikeOrAnyShapeOrCollection):ShapeCollection
      {
         let otherShapeOrCollection = isPointLike(other) ? new Point(other)._toVertex() : other; // convert PointLike to Vertex so it is a Shape
         
         let intersectors = new ShapeCollection();
         this.shapes.forEach( shape => 
         {
            if (otherShapeOrCollection._intersections(shape) != null)
            {
               intersectors.add(shape)
            }
         })

         return intersectors;
      }

      /** Alias for intersecting */
      @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
      intersectors(other:PointLikeOrAnyShapeOrCollection):ShapeCollection
      {
         return this.intersecting(other);
      }

      /** Shape API */
      @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
      contains(other:PointLikeOrAnyShapeOrCollection):boolean
      {
         return (this.find(shape => shape.contains(other)) != null);
      }

      /** Find Shapes within ShapeCollection that entirely contain given other Shape */
      @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
      containers(other:PointLikeOrAnyShapeOrCollection):ShapeCollection|AnyShape
      {
         return this.filter(shape => shape.contains(other));
      }

      /** Return nearest Shape within this Collection to other given Shape(s) */
      // TODO: write test
      @checkInput('PointLikeOrAnyShapeOrCollection', 'auto')
      nearest(other:PointLikeOrAnyShapeOrCollection):AnyShape
      {  
         const otherShapes = new ShapeCollection();  
         // convert PointLikes to Vertex
         if (isPointLike(other))
         {
            otherShapes.add(new Point(other as PointLike)._toVertex())
         }
         else {
            otherShapes.add(new ShapeCollection(other));
         }
         
         let nearestShape:AnyShape = null;
         let nearestDistance:number = null;

         this.forEach( colShape => {
            otherShapes.forEach( otherShape => {
               if(!nearestDistance || colShape.distance(otherShape) < nearestDistance)
               {
                  nearestShape = colShape;
                  nearestDistance = colShape.distance(otherShape);
               }
            })
         })

         return nearestShape;
      }
      
      /** Shape API */
      _intersectionsWithEdge()
      {
         // TODO
         return null;
      }

      /** Shape API:  Get alle Edges of Shapes */
      vertices():ShapeCollection
      {
         let allVerts = new ShapeCollection();
         this.shapes.forEach( s => { allVerts = allVerts.concat(s.vertices()) });
         return allVerts;
      }

      /** Shape API: Get alle Edges of Shapes */
      edges():ShapeCollection
      {
         let allEdges = new ShapeCollection();
         this.shapes.forEach( s => { allEdges = allEdges.concat(s.edges()) });
         return allEdges;
      }

      /** Shape API: Get all Wires of Shapes in this Collection */
      wires():ShapeCollection
      {
         let allWires = new ShapeCollection();
         this.shapes.forEach( s => { allWires.concat(s.wires()) });
         return allWires;
      }

      /** Shape API: Get all Faces of Shapes */
      faces():ShapeCollection
      {
         let allFaces = new ShapeCollection();
         this.shapes.forEach( s => { allFaces.concat(s.faces()) });
         return allFaces;
      }
      
      /** Shape API: Get all Shells of Shapes */
      shells():ShapeCollection
      {
         let allShells = new ShapeCollection();
         this.shapes.forEach( s => { allShells.concat(s.shells()) });
         return allShells;
      }

      /** Shape API: Get all Solids of Shapes */
      solids():ShapeCollection
      {
         let allSolids = new ShapeCollection();
         this.shapes.forEach( s => { allSolids.concat(s.solids()) });
         return allSolids;
      }

      //// THE MESH KERNEL'S NAMES (meshup ShapeCollection) ////

      /** The Solids of the collection: the mesh kernel's name for solids() */
      meshes():ShapeCollection
      {
         return this.solids();
      }

      /** The lines in the collection, its Edges and Wires (meshup's Curves) */
      curves():ShapeCollection
      {
         return new ShapeCollection(this.shapes.filter(s => ['Edge', 'Wire'].includes(s.type)));
      }

      /** Move every Shape: the mesh kernel's name for move() */
      translate(vector:PointLike, ...args):AnyShapeCollection
      {
         return this.move(vector, ...args);
      }

      /** Every Shape back to the default style */
      resetStyle():this
      {
         this.shapes.forEach(s => s.resetStyle());
         return this;
      }

      /** The Solids of the collection united into one: meshup's mergeAll() */
      mergeAll():AnyShape|AnyShapeCollection
      {
         const solids = this.solids();
         if (!solids.length){ console.warn('ShapeCollection::mergeAll(): No solids.'); return null; }
         return solids.union();
      }

      /** Return new ShapeCollection with only the visible Shapes.
       *  Named onlyVisible() to match meshup's ShapeCollection, where the plain
       *  name would shadow the 'visible' group shortcut of a projection. */
      onlyVisible():ShapeCollection|AnyShape
      {
         return this.filter(s => s.visible());
      }

      /** Shape API 
       *   IMPORTANT: ShapeCollection.select() should probably be run in the context 
       *       of the collection, not of individual shapes. Improving this can greatly improve
       *       chaining like box().select('E||Z').select('E<<X') - where the last select is in context of collection
      */
      /** Select sub-shapes across this collection AS A WHOLE, like the mesh kernel: `E||left` on
       *  four edges is the left-most edge of the four, not each edge's own left side. The
       *  collection is selected through a temporary compound, and every hit is mapped back to
       *  the member (or member sub-shape) it is, so styles and identity survive. One hit comes
       *  back as that Shape, more as a ShapeCollection — the same unwrapping Shape.select() does. */
      select(selectString:string=null):AnyShape|ShapeCollection
      {
         if (this.length === 0){ return this; }
         if (this.length === 1){ return this.first().select(selectString); }

         // A bare Shape over the compound — NOT _fromKShape(), which would explode the compound
         // back into this collection. The Selector only needs edges()/vertices()/faces() and bbox().
         const compound = new Shape();
         (compound as any)._kShape = this.toKCompound();
         const raw = new ShapeCollection(compound.select(selectString));

         const mapped = raw.toArray().map(hit =>
         {
            // the collection's own member, when the hit IS one (a whole Edge of a Wire collection)
            const member = this.toArray().find(s => s._kShape?.isSame(hit._kShape));
            if (member){ return member; }
            // otherwise the member's sub-shape the hit was taken from
            const owner = this.toArray().find(s => s.getSubShapes(hit.type).toArray().some(sub => sub._kShape?.isSame(hit._kShape)));
            const sub = owner?.getSubShapes(hit.type).toArray().find(sub => sub._kShape?.isSame(hit._kShape));
            const found = sub ?? hit;
            // a sub-shape is a fresh wrapper: give it the host its owner has, so dim()/label()
            // and the scene still reach it
            const host = owner ?? this.toArray()[0];
            if (found._modeler == null && host?._modeler){ found._modeler = host._modeler; }
            if (found._scene == null && host?._scene){ found._scene = host._scene; }
            if (sub){ sub._parent = owner; }
            return found;
         });

         return new ShapeCollection(mapped).distinct().checkSingle();
      }


      /**  Array API - Pop last Shape from ShapeCollection*/
      pop():ShapeCollection
      {
         this.shapes.pop();
         this._setFakeArrayKeys();
         return this;
      }

      /** Reverse order of the Shapes */
      reverse()
      {
         this.shapes.reverse();
         this._setFakeArrayKeys();
         return this;
      }
      
      /** Shape API */
      removeFromScene():this
      {
         this.shapes.forEach( shape => {
            shape.removeFromScene();
         })
         return this;
      }

      /** Mark every Shape in the collection temporary (see Shape.tmp()): out of the scene, and
       *  kept out. As meshup's ShapeCollection.tmp() */
      tmp():this
      {
         this.shapes.forEach(shape => shape.tmp());
         return this;
      }

      /** Shape API */
      replaceShape(newShapes:Shape|ShapeCollection)
      {
         this.shapes.forEach( shape => {
            shape.replaceShape(newShapes);
         })
      }

      /** Shape API: Project 3D Shapes on XY plane */
      @checkInput([['PointLike',[0,1,0]], ['Boolean', false]],['Vector', 'auto'])
      _project(planeNormal?:PointLike, all?:boolean):ShapeCollection
      {
         const visibleShapes = new ShapeCollection(this.filter( shape => shape.visible() === true)); // filter can return single Shape
         // All Shapes in one drawing: they hide one another, and each line keeps its Shape's style
         return new Shape()._projectKShapes(visibleShapes.toKShapes(), planeNormal as Vector, all,
                  visibleShapes.toArray().filter(s => s._kShape != null)) as ShapeCollection;
      }

      /** Plain orthographic projection: every edge as seen from `from`, the ones at the back
       *  too, with nothing hidden (as meshup ShapeCollection.project()).
       *
       *  NOTE: this runs the hidden-line removal and takes the visible and hidden edges together.Unlike meshup, lines at the back that fall
       *  on lines at the front are not merged. This used to be project(planeNormal, all), a
       *  projection along a normal; a direction still projects that way. */
      project(from:Side|PointLike='front', options?:ProjectionOptions):ShapeCollection
      {
         return this._projectFlat(from, projectionOptions(options, 'ShapeCollection.project(from, options)'));
      }

      /** Shape API: plain projection without adding to Scene - see project() */
      _projectFlat(from:Side|PointLike='front', options?:ProjectionOptions):ShapeCollection
      {
         const projected = this._elevation(from, { ...projectionOptions(options, 'ShapeCollection.project(from, options)'), hiddenLines: true });
         return new ShapeCollection(projected.toArray()); // all edges, without the visible/hidden groups
      }

      /** Shape API: Generate elevation from a side or direction without adding to Scene */
      _elevation(from:Side|PointLike='front', options?:ProjectionOptions):ShapeCollection
      {
         const o = projectionOptions(options, 'ShapeCollection.elevation(from, options)');
         // Again: We are hacking the Shape class a bit here - to use Shape._elevationFrom() on a compound
         const tmpShape = this._projectionStandIn(o.includeHiddenShapes);
         return tmpShape._elevationFrom(from, !!o.hiddenLines) as ShapeCollection;
      }

      /** A Shape standing in for the collection in a projection (to use Shape._isometry() and
       *  friends): it projects the members each as itself, so their lines keep their styles. */
      _projectionStandIn(includeHiddenShapes?:boolean):Shape
      {
         const shapes = this._projectedShapes(includeHiddenShapes);
         const tmpShape = new Shape();
         tmpShape._kShape = shapes.toKCompound();
         tmpShape._projectionSources = shapes.toArray().filter(s => s._kShape != null);
         return tmpShape;
      }

      /** The shapes a projection draws: the visible ones, or all with includeHiddenShapes */
      _projectedShapes(includeHiddenShapes?:boolean):ShapeCollection
      {
         return includeHiddenShapes ? this : new ShapeCollection(this.filter( shape => shape.visible() === true)); // filter can return single Shape
      }
      
      /** Orthographic elevation of the collection: its visible edges as seen from `from` (a side
       *  like 'front' or a direction). With `{ hiddenLines: true }` the hidden edges too - or use
       *  project(). Same API as meshup ShapeCollection.elevation(from, options). */
      elevation(from:Side|PointLike='front', options?:ProjectionOptions):ShapeCollection
      {
         return this._elevation(from, options);
      }

      /** Shape API: Architectural section without adding it to the Scene - see section() */
      _section(pivot:PointLike, normal:PointLike|string=[0,0,1], options?:ProjectionOptions):ShapeCollection
      {
         const o = projectionOptions(options, 'ShapeCollection.section(pivot, normal, options)');
         // Only what has a surface to cut, as meshup sections only its Meshes: the lines of an
         // earlier elevation lying in the scene stay out of it
         const shapes = this._projectedShapes(o.includeHiddenShapes).filter(s => ['Face', 'Shell', 'Solid'].includes(s.type));
         if(!shapes.length){ return new ShapeCollection() }
         // Again: We are hacking the Shape class a bit here - to use Shape._section() on the
         // members, each as itself so their lines keep their styles
         const tmpShape = new Shape();
         tmpShape._kShape = shapes.toKCompound();
         tmpShape._projectionSources = shapes.toArray().filter(s => s._kShape != null);
         return tmpShape._section(pivot, normal, !!o.hiddenLines) as ShapeCollection;
      }

      /** Architectural section of the collection: cut it with the plane through `pivot`
       *  perpendicular to `normal`, and draw the cut and what lies beyond it - see Shape.section().
       *  Same API as meshup ShapeCollection.section(pivot, normal, options). */
      section(pivot:PointLike, normal:PointLike|string=[0,0,1], options?:ProjectionOptions):ShapeCollection
      {
         return this._section(pivot, normal, options);
      }

      /** Shape API: Isometric view from a corner of the ViewCube ('frontlefttop') or a direction,
       *  without adding it to the Scene. Options as isometry() */
      _isometry(viewpoint?:string|PointLike, options?:ProjectionOptions):ShapeCollection
      {
         const o = projectionOptions(options, 'ShapeCollection.isometry(cam, options)');
         // Again: We are hacking the Shape class a bit here
         const tmpShape = this._projectionStandIn(o.includeHiddenShapes);
         return tmpShape._isometry(viewpoint, !!o.hiddenLines) as ShapeCollection;
      }

      /** Isometric view from a corner of the ViewCube ('frontlefttop') or a direction like
       *  [-1,-1,1]. With `{ hiddenLines: true }` the hidden edges too. Same API as meshup
       *  ShapeCollection.isometry(cam, options). */
      isometry(viewpoint?:string|PointLike, options?:ProjectionOptions):ShapeCollection
      {
         return this._isometry(viewpoint, options)
      }

      iso(viewpoint?:string|PointLike, options?:ProjectionOptions):ShapeCollection
      {
         return this.isometry(viewpoint, options)
      }

      //// ARRAY LIKE API ////

      /** Array API - Alias for ForEach to have compatitibility with Array */
      forEach(func: (value: AnyShape, index: number, arr:Array<any>) => void ): ShapeCollection
      {
         this.shapes.forEach(func);
         return this;
      }
      
      /** Array API - Alias for sort to have compatitibility with Array */
      sort(func: (a: any, b: any) => number ):ShapeCollection
      {
         this.shapes.sort(func); // in place changing
         this._setFakeArrayKeys(); // IMPORTANT: otherwise indices are out of sync
         return this;
      }

      /** Array API - Alias for find to have compatitibility with Array */
      find(func: (value: any, index: number, arr:Array<any>) => any ): any
      {
         return this.shapes.find(func);
      }

      /** Array API - Filter Shapes in this Collection and return a new ShapeCollection or single Shape
       */
      filter(func: (value: any, index: number, arr:Array<any>) => boolean ):ShapeCollection
      {
         return new ShapeCollection(this.shapes.filter(func))
      }

      reduce(func: (prevValue: number, curValue:AnyShape, index:number, arr:Array<AnyShape>) => number, startSum:number):number
      {
         return this.shapes.reduce(func, startSum);
      }

      /** Get Shapes at index. NOTE: We can also use the fake index keys like collection[0] */
      @checkInput(Number.isInteger, 'auto')
      at(index:number)
      {
         return this.shapes[index];
      }

      /** Exclude given Shape from current collection */
      not(shape:AnyShape):ShapeCollection
      {
         return new ShapeCollection(this.filter(s => !s.same(shape)))
      }

      /** A new ShapeCollection without the given Shapes: every reference to them is left out
       *  (compared as not() does, by the kernel shape). Takes Shapes, ShapeCollections and arrays
       *  of them. This collection stays as it is: remove() takes them out of it instead.
       *
       *  @example
       *  all().exclude(boards).color('grey')
       */
      exclude(...shapes:Array<AnyShapeOrCollection|Array<AnyShape>>):ShapeCollection
      {
         const out = new Set(new ShapeCollection(shapes).toArray().map(s => s._hashcode()));
         return this.filter(s => !out.has(s._hashcode()));
      }

      /** Check if ShapeCollection is empty */
      isEmpty():boolean
      {
         return this.length === 0;
      }

      /** Alias for length */
      count():number
      {
         return this?.shapes?.length || 0;
      }

      specific()
      {
         /* To match API of Shape */
         return this.collapse();
      }

      //// SHAPE COMBINATION ALGORITHMS ////

      /** Try to calculate the bounding Wire 
       *   Work in progress
       *    See original code: https://github.com/Open-Cascade-SAS/OCCT/blob/ae1683705ef5c9a7e767c5c873e7d725b04d262f/src/ShapeAnalysis/ShapeAnalysis_FreeBounds.cxx#L89
      */
      boundary():Wire
      {
         // Not implemented
         return null;
      }

      //// NAVIGATING SHAPES ////

      /** Get Shapes of given type in ShapeCollection */
      @checkInput('ShapeType', 'auto')
      getShapesByType(type:ShapeType):ShapeCollection
      {
        let shapes = this.shapes.filter( s => s.type == type );
        return new ShapeCollection(shapes); // always return ShapeCollection. Can be empty
        // TODO: make specific ShapeCollection: like VertexCollection?
      }

      @checkInput('ShapeTypes', Array)
      getShapesByTypes(types:Array<ShapeType>):ShapeCollection
      {
        let shapes = this.shapes.filter( s => types.includes(s.type));
        return new ShapeCollection(shapes); // always return ShapeCollection. Can be empty
        // TODO: make specific ShapeCollection: like VertexCollection?
      }

      /** Shape API - Get all subshapes of type from Shapes in Collection */
      @checkInput('ShapeType', 'auto') 
      getSubShapes(type:ShapeType):ShapeCollection
      {
         const TYPE_TO_FUNC = { 'Vertex' : 'vertices', 'Edge' : 'edges', 'Wire' : 'wires', 'Face' : 'faces', 'Shell' : 'shells', 'Solid' : 'solids' }
         return this[TYPE_TO_FUNC[type]]();
      }

      /** Get first Shape of Collection */
      first():AnyShape
      {
         return this.shapes[0];
      }

      /** Get last Shape of Collection */
      last():AnyShape
      {
         return this.shapes[this.shapes.length - 1];
      }

      /** Get all direct children Shapes in this Collection */
      children():Array<AnyShape>
      {
         return this.shapes;
      }

      /** Alias: remove this eventually! */
      all():Array<AnyShape>
      {
         return this.children();
      }

      /** get lowest Shape type */
      lowestType():ShapeType
      {
         const TYPES_ORDERED = ['Solid', 'Shell', 'Face', 'Wire', 'Edge', 'Vertex'];

         let lowestType = null;
         let lowestTypeIndex = -1;
         this.shapes.forEach(s => {
            let i = TYPES_ORDERED.indexOf(s.type);
            if (i > lowestTypeIndex){
               lowestTypeIndex = i;
               lowestType = s.type;
            }
         });

         return lowestType;
      }

      /** check if this Collection has a specific instance of a Geometry */
      @checkInput('AnyShapeOrCollection', 'auto')
      has(s:AnyShapeOrCollection):boolean
      {
         if (Shape.isShape(s))
         {
            // NOTE: we can compare instances of AY Shapes or really underlying OC Shapes
            // return this.shapes.includes(s as AnyShape);
            return (this.shapes.find(shape => shape.same(s as Shape)) != null)
         }
         else {
            // is ShapeCollection
            let collectionShapes = (s as ShapeCollection).all();
            for (let i = 0; i < collectionShapes.length; i++)
            {
               let collShape = collectionShapes[i];
               if (this.shapes.find(shape => shape.same(s as Shape)) != null)
               {
                  return true;
               }
            }
            return false;
         }
      }

      /** Array API */
      includes(s:AnyShapeOrCollection):boolean
      {
         return this.has(s);
      }

      /** Check if this Collection has a Shape of a given type */
      @checkInput('ShapeType', 'auto')
      hasType(type:ShapeType):boolean
      {
         return this.getShapesByType(type).length > 0; 
      }

      /** Array API - Get index of given Shape, if not exists -1 */
      @checkInput('AnyShape', 'auto')
      indexOf(s:Shape):number
      {
         return this.shapes.indexOf(s);
      }

      /** Array API - */
      @checkInput([Number.isInteger, Number.isInteger], [Number, Number])
      slice(start:number,end:number):ShapeCollection
      {
         return new ShapeCollection(this.shapes.slice(start,end));
      }

      /** Get the Shapes in current collection that are also in the other one with the same Geometry */
      @checkInput('AnyShapeOrCollection', 'auto')
      getEquals(others:AnyShapeOrCollection):ShapeCollection
      {  
         let equals = [];

         let othersCollection = (isAnyShape(others)) ? new ShapeCollection(others as Shape) :  others as ShapeCollection;

         this.shapes.forEach( curShape => 
         {
            let equalShape = othersCollection.shapes.find(otherShape => curShape.equals(otherShape as any)); // HACK: use any here to avoid TS errors for now
            if (equalShape){
                  equals.push(curShape)
            }
         });

         return new ShapeCollection(equals);
      }

      /** Get the Shapes that the same, but might be translated 
       *    NOTE: this might not be enough to establish 
       * 
      */
      @checkInput('AnyShapeOrCollection', 'auto')
      getEqualsTranslated(others:AnyShapeOrCollection):ShapeCollection
      {
         let equals = [];

         let othersCollection = (isAnyShape(others)) ? new ShapeCollection(others as Shape) :  others as ShapeCollection;

         this.shapes.forEach( curShape => 
         {
            let equalShape = othersCollection.shapes.find(otherShape => curShape._copy().moveTo(0,0,0).equals(otherShape._copy().moveTo(0,0,0) as any));
            if (equalShape)
            {
                  equals.push(curShape)
            }
         });

         return new ShapeCollection(equals);
      }
      
      /** Combine two ShapeCollections and also try to upgrade Shapes that might be combined into higher order Shapes */
      // TODO: performance looks very slow. Can we improve this?
      @checkInput('AnyShapeCollection', 'auto')
      combine(other:ShapeCollection):ShapeCollection
      {
         if(!(other instanceof ShapeCollection))
         {
            console.error(`ShapeCollection::combine: Please supply other ShapeCollection to combine!`);
            return null;
         }
         else {
            this.concat(other);
            this.upgrade();

            return this;
         }
      }


      /** Try to combine collection of shapes into a higher order ShapeCollection */
      // TODO: What to do with the old Shapes when this collection is updated?
      upgrade():ShapeCollection
      {
         this._connectLinearShapes();
         // TODO: Combine Wires into Faces
         // TODO: Combine Faces into Shells
         // TODO: Combine Shells into Solids

         return this;
      }


      /** Try to combine into higher order Shape of same type of Shapes in Collection */
      upgradeShapesByType():this
      {
         const UPGRADE_SHAPE_TYPES = ['Face','Shell'] as Array<ShapeType>; // TODO: more

         UPGRADE_SHAPE_TYPES.forEach( (curType,i) => {
            const groupedByType = this.getShapesByType(curType);
            if(groupedByType.length)
            {
               // We try to be smart by first grouping Shapes if they touch or not, then try to combine them
               const groupedByTouching = groupedByType.groupTouching();
               groupedByTouching.forEachGroup((name,grouped) => {
                  if(grouped.length > 1)
                  {
                     // Try to combine into higher order Shape
                     let combinedShape;

                     switch(curType)
                     {
                        case 'Face':
                           combinedShape = new Shell().fromFaces(grouped);
                           break;
                        case 'Shell': 
                           combinedShape = new Solid().fromShells(grouped);
                           break;
                        default:
                           console.warn(`ShapeCollection: upgradeShapesByType(): Unknown current type "${curType}". Please check code.`)
                     }

                     // Test result
                     const curUpgradeType = (i < UPGRADE_SHAPE_TYPES.length - 1) ? UPGRADE_SHAPE_TYPES[i+1] : 'Solid';
                     if(combinedShape?.type === curUpgradeType)
                     {
                        // Remove old ones from Collection and add new upgraded
                        this.remove(grouped);
                        this.add(combinedShape);
                     }
                  }
               })

            }
         }) 

         return this;
      }

      /** Combine touching Shapes into groups with names like touching{{n=0,1,2}} */
      groupTouching():this
      {
         const touchGroups = [] as Array<ShapeCollection>;
         const shapeTolerance = this._k.SHAPE_TOLERANCE;

         this.shapes.forEach((curShape,i) => {
            if(i === 0)
            {
               touchGroups.push(new ShapeCollection(curShape));
            }
            else {
               // see if curShape touches any shape in the touchGroups
               let putInGroup = false;
               touchGroups.every( groupColl => 
               {
                  groupColl.forEach( groupShape => 
                  {
                     if(!putInGroup && groupShape.distance(curShape) <= shapeTolerance)
                     {
                        groupColl.add(curShape)
                        putInGroup = true;
                     }
                  })
               })
   
               // cur Shape not in any touching group
               if(!putInGroup)
                  {
                     // Add group 
                     touchGroups.push(new ShapeCollection(curShape))
               }
            }
         })
         
         // Make groups
         touchGroups.forEach( (groupColl,i) => this._defineGroup(`touching${i}`, groupColl))

         return this;
      }

      /** Check downgrade */
      checkDowngrade():ShapeCollection
      {
         this.shapes = this.map( shape => shape.checkDowngrade() ).toArray();
         this._setFakeArrayKeys();

         return this;
      }

      /** Force unique Geometry based on the equals() method ( not hash ) */
      @checkInput([['Number',null]], ['auto'])
      unique(tolerance?:number):ShapeCollection 
      {
         const UNIQUE_TOLERANCE = 0.1; // the kernel's tolerance is 0.001 (see kernel.ts SHAPE_TOLERANCE)
         tolerance = tolerance || UNIQUE_TOLERANCE;
         // first use distinct to filter out Shapes with same hash
         const shapes = this.distinct();
         const usedShapes = new ShapeCollection(); // list of shapes already matched
         const uniqueShapes = new ShapeCollection(); 

         shapes.forEach( curShape => 
         {
            if (!usedShapes.includes(curShape))
            {
               uniqueShapes.push(curShape);
               // with tolerance!
               const equalShapes = shapes.filter( testShape => curShape.equals(testShape, tolerance) ); // Includes curShape
               usedShapes.add(equalShapes); // remove equals shapes from consideration
            }
         })

         return uniqueShapes;
      }

      /** Remove doubles based on OC hash */
      distinct():ShapeCollection
      {
         let distinctShapesByHash = {};

         this.forEach( shape => 
         {
            let hash = shape._hashcode();
            if (!distinctShapesByHash[hash])
            {
               distinctShapesByHash[hash] = shape;
            }
         })

         this.shapes = Object.values(distinctShapesByHash);
         
         this._setFakeArrayKeys();

         return this;
      }

      /** Try to sew Shapes (like Edges, Wires, Faces, Shells) together to create a Face, Shell, Solid or Compound  */
      _sewed():AnyShapeOrCollection
      {
         const kFaces = this.shapes.flatMap(curShape => (curShape._kShape) ? curShape._kShape.subShapes('Face') : []);
         if (kFaces.length === 0)
         {
            return this; // nothing with a surface: unchanged
         }

         try
         {
            // one Shape (a Face, Shell or Solid), or a ShapeCollection of the pieces that do not meet
            const kSewed = this._k.makeShell(kFaces);
            const sewed = new Shape()._fromKShape(kSewed);
            if (sewed){ return sewed; }
         }
         catch(e)
         {
            console.warn(`ShapeCollection::_sewed: Could not sew the Shapes: ${e?.message || e}`);
         }

         // unchanged Shape or ShapeCollection
         return this;

      }

     /** Combining Linear Shapes (Edges and Wires) into Wires connected by Vertices
     *    For Edges that overlap this does not work ( union could work: TODO )
     *    All other Shapes except Edges are kept in the collection
     *    TODO: Use OC native methods here!
     */
      _connectLinearShapes()
     {
         const edges = this.getShapesByType('Edge'); 
         const wires = this.getShapesByType('Wire')
         const wireEdges = new ShapeCollection();
         wires.forEach( w => 
            {
               wireEdges.concat(w.edges());
            }
         ) 

         let allEdges = edges.concat(wireEdges);

         if (allEdges.length <= 1)
         {
            // no or only one Edge(s) to combine
            console.warn(`ShapeCollection::_connectLinearShape: No linear (Edges,Wires) Shapes to combine! Returned original`);
            return this;
         }

         this.remove(edges);
         this.remove(wires);

         let groupedEdges:Array<Array<Edge>> = new Wire()._groupEdges(edges);
         // add Wires and remaining Edges back to Collection
         groupedEdges.forEach( edgeGroup => 
         {
            if(edgeGroup.length == 1)
            {
               this.add(edgeGroup); // single Edge Wire revert back to Edge
            }
            else {
               // make a Wire from the Edges
               this.add( new Wire().fromEdges(edgeGroup) ); // just add the newly combined Wire
            }
         });

         return this;
      }

      /** Removing Shapes that are contained by others in the Collection  */
      _removeContained():ShapeCollection
      {
         let notContainedShapes = [];
         for(let p = 0; p < this.shapes.length; p++)
         {
            let curShape = this.shapes[p];
            let isContained = false;
            for (let s = 0; s < this.shapes.length; s++)
            {
               let otherShape = this.shapes[s];
               if (curShape != otherShape)
               {
                  if(otherShape.contains(curShape))
                  {
                     isContained = true;
                     break;
                  }
               }
            }
            if (!isContained)
            {
               notContainedShapes.push(curShape);
            }
         }

         // remove Shapes
         this.shapes = notContainedShapes;
         this._setFakeArrayKeys();
         
         return this;
      }

      /** The same as _removeContained but returns a new Collection */ 
      _removedContained()
      { 
         let newColl = this.copy();
         newColl._removeContained();
         return newColl;
      }

      /** Test if the collections are the same */
      @checkInput('AnyShapeOrCollection', 'ShapeCollection')
      equals(other:AnyShapeOrCollection):boolean
      {
         const otherCollection = other as ShapeCollection; // autoconverted
         const others = (otherCollection.count() === 1) ? otherCollection.first() : otherCollection;

         if(!ShapeCollection.isShapeCollection(others))
         {
            console.warn(`ShapeCollection::equals(): Other operant is a Shape. Returned false`)
            return false;
         }

         if (this.count() != others.count())
         {
            return false;
         }
         else 
         {
            return this.every( shape => {
               return new ShapeCollection(other).find(otherShape => otherShape.equals(shape))
            })
         }
      }

      /** Check null or single, and return single value if the case  */
      checkSingle():AnyShape|ShapeCollection
      {
         if(this.shapes.length === 0)
         {
            return null;
         }
         else if (this.shapes.length == 1)
         {
            return this.shapes[0] as AnyShape;
         }
         else {
            return this; 
         }
      }

      /** Collapse ShapeCollection into one Shape if there is only one */
      collapse():AnyShape|ShapeCollection
      {
         if(this.shapes.length == 0)
         {
            return null;
         }
         else {
            return this.checkSingle();
         }
      }

      toArray(): Array<AnyShape>
      {
         return this.shapes;
      }

      //// BOOLEAN OPERATIONS (compatible with Shape API) ////

      /* Private Subtract without adding to scene */
      @checkInput('AnyShapeOrCollection', 'auto')
      _subtracted(other:AnyShapeOrCollection):ShapeCollection
      {
         const newShapes = new ShapeCollection();
         /* When other is ShapeCollection we need to keep track of what Shapes 
            were subtracted by any operant Shape : These will not be part resulting collection
         */
         const subtractedShapes = new ShapeCollection();  
         this.shapes.forEach( shape =>
            {
               if (isAnyShape(other))
               {
                  newShapes.add(shape._subtracted(other));
               }
               else if (ShapeCollection.isShapeCollection(other)) { // iterate Shape collection
                  other.forEach(otherShape =>
                  {
                     if(Shape.isShape(otherShape))
                     {
                        const subtractedShape = shape._subtracted(otherShape);

                        if(!subtractedShape)
                        {
                           // No resulting Shape, just skip
                        }
                        // There was an alteration to a Shape in Collection - either generating a ShapeCollection or a other Shape
                        else if(ShapeCollection.isShapeCollection(subtractedShape) || !shape.equals(subtractedShape as Shape)) // second term will not be evaluated when ShapeCollection
                        {
                           newShapes.add(subtractedShape);
                           subtractedShapes.add(shape); // keep track of it, to exclude it from the results
                        }
                        else {
                           // add original shape (to keep data like names)
                           newShapes.add(shape);
                        }
                     }
                  })
               }
            })

         return new ShapeCollection(newShapes.filter(s => !subtractedShapes.includes(s)));
      }

      /** Subtract Shape or ShapeCollection from current ShapeCollection and return new ShapeCollection */
      @checkInput('AnyShapeOrCollection', 'auto')
      subtracted(other:AnyShapeOrCollection):ShapeCollection
      {
        return this._subtracted(other);
      }

      @checkInput('AnyShapeOrCollection', 'auto')
      subtract(other:AnyShapeOrCollection):ShapeCollection
      {
         this.shapes = this._subtracted(other).toArray();
         this._setFakeArrayKeys();
         return this;
      }

      /** Shape API - Try to union all shapes in Collection (without adding to Scene) */
      @checkInput([['AnyShapeOrCollection',null ],[Boolean, false]], ['auto', 'auto'])
      _unioned(other?:AnyShapeOrCollection, noRecurse?:boolean):ShapeCollection|AnyShape
      {
         // just add the other to collection, and then union
         if(other)
         {
            this.add(other);
         }

         let results = new ShapeCollection();

         this.forEach( (curShape,i) => 
         {
            if (i === 0)
            {
               results.add(curShape);
            }
            else
            {
               // Check if any previous union results can be unioned with curShape
               let didUnion = false;
               results.toArray().every( resultShape => {
                  const unionResult = resultShape._unioned(curShape);
                  if(unionResult)
                  {
                     // there was a union, keep track of mutations
                     results.remove(resultShape); // remove old shape
                     results.add(unionResult) // add new unioned Shape/ShapeCollection
                     didUnion = true;
                     return false; // break loop
                  }
                  return true;
               }) 

               // Shape was not unioned, add to results as is
               if(!didUnion)
               {
                  results.add(curShape._copy());
               }
            }
         })

         // We recurse one level by trying again to union the results
         if(!noRecurse && results.length > 1)
         {
            // To increase chances of succesful union order by volume
            // TODO: introduce a smarter approach
            results.sort((a,b) => b.volume() - a.volume())
            results = new ShapeCollection(results._copy()._fused());
         }

         return results.checkSingle();
      }


      /** Shape API - Try to union all shapes in Collection 
       *   TODO: test and make more robust for a variety of Shapes in a Collection
      */
      /** Fuse every Shape in this collection into one.
       *
       *  NOTE: this used to call `this.added()`, which never existed on ShapeCollection — the
       *  method threw for as long as it has been here. It now folds the Shapes together with
       *  the boolean union the Shape class provides. */
      union():AnyShape|this
      {
         if(this.shapes.length === 0){ return this }

         const fused = this._fused() as AnyShape;
         // A Shape made by a boolean has no host yet: take the one the collection's Shapes have
         // before they leave the scene, or _addToScene() below has no scene to go to
         (fused as any)._modeler ??= hostModeler(this);
         // The style of the first Shape, hidden or not included: meshup fuses the others into a
         // copy of the first, so `collection(a, b).hide().union()` stays hidden there
         if (fused !== this.shapes[0]){ fused.style.merge(this.shapes[0].style.explicitData() as StyleData); }

         this.removeFromScene(); // Remove current Shapes
         this.empty();
         this.add(fused); // Add the fused Shape to current collection
         // ...and to the scene in their place, as meshup's ShapeCollection.union() does. It never
         // got there, so a union of hidden parts (`.hide().union()`) left nothing to see.
         fused._addToScene();

         // The fused Shape itself, as meshup's ShapeCollection.union() answers — a script chains
         // `.union().cutoff(...)` on it. The collection now holds that one Shape.
         return fused;
      }

      /** The Shapes in this collection fused into one, leaving them and the scene alone
       *  (private: union() without its scene changes). Null for an empty collection. */
      _fused():AnyShape|null
      {
         if(this.shapes.length === 0){ return null }

         let fused:AnyShape = this.shapes[0];
         for(let i = 1; i < this.shapes.length; i++)
         {
            const next = fused._unioned(this.shapes[i]);
            if(next){ fused = ShapeCollection.isShapeCollection(next) ? (next as any).first() : next as AnyShape }
         }
         return fused;
      }
      

      //// STYLING AND VISIBILITY WITH Obj API ////

      /**  Shape API - Add all shapes in the collection to the Scene, clearing their tmp() flag */
      addToScene():ShapeCollection
      {
         // For now, flatten collection into existing layer
         // TODO: We could start a new layer to keep collection together
         // this._brep.layer( this._brep.getNextLayerName(this.getName()));
         this.all().forEach(shape => shape.addToScene());
         //this._brep.resetLayers(); // return active layer to scene
         return this;
      }

      /** Internal addToScene() that respects tmp(): tmp Shapes stay out of the scene */
      _addToScene():ShapeCollection
      {
         this.all().forEach(shape => shape._addToScene());
         return this;
      }

      color(color:any):this
      {
         this.forEach( shape => shape.color(color));

         return this;
      }

      /** Make all Shapes in this ShapeCollection dashed lines */
      dashed():this
      {
         this.forEach( shape => shape.dashed());
         return this;
      }

      /** Make all Shapes in this ShapeCollection unbroken lines again (undoes dashed()) */
      continuous():this
      {
         this.forEach( shape => shape.continuous());
         return this;
      }

      /** Assign lineWidth to all Shapes in collection  */
      @checkInput(Number, 'auto')
      lineWidth(lw:number):this
      {
         this.forEach( shape => shape.lineWidth(lw));
         return this;
      }

      /** Give every Shape in this Collection these classes, for drawings. See Shape.addClass() */
      addClass(...names:Array<string>):this
      {
         this.forEach( shape => shape.addClass(...names));
         return this;
      }

      removeClass(...names:Array<string>):this
      {
         this.forEach( shape => shape.removeClass(...names));
         return this;
      }

      /** Every class a Shape in this Collection has, once each */
      classes():Array<string>
      {
         return [...new Set(this.toArray().flatMap(shape => shape.classes()))];
      }
      
      /** Shape API - Style all Shapes in Collection */
      setStyle(newStyle:Partial<StyleData>):ShapeCollection
      {
         this.forEach( shape => shape.setStyle(newStyle));
         return this;
      }

      //// MESH-KERNEL API PARITY ////

      /** Fuse the Shapes in this collection into one. Mesh-kernel name for union(). */
      merge():AnyShape|this
      {
         return this.union();
      }

      /** Mesh-kernel name: every Shape as its mesh — which for brep is the Shape itself.
       *  See Shape.toMesh(). */
      toMesh():this
      {
         return this;
      }

      /** Repeat the whole collection on a 3D grid. Mesh-kernel parity with row().
       *  Counts are floored and clamped to at least 1, so grid(4,3,0) is a flat 4x3 grid
       *  in XY rather than an empty collection. */
      grid(cx:number=2, cy:number=2, cz:number=1, spacing:number=10):ShapeCollection
      {
         const [nx,ny,nz] = gridCounts([cx,cy,cz], 'ShapeCollection::grid()');
         const bb = this.bbox();
         if(!bb){ return this }
         const step = [ bb.width() + spacing, bb.depth() + spacing, bb.height() + spacing ];

         const out = new ShapeCollection();
         for (let z = 0; z < nz; z++){
         for (let y = 0; y < ny; y++){
         for (let x = 0; x < nx; x++)
         {
            const first = (x === 0 && y === 0 && z === 0);
            this.shapes.forEach(sh =>
            {
               const shape = first ? sh : sh.copy(false);
               shape.move(x * step[0], y * step[1], z * step[2]);
               out.add(shape);
            })
         }}}
         return out;
      }

      /** The corner points of every Shape in this collection. */
      points():Array<Point>
      {
         return this.shapes.flatMap(s => (s as any).points?.() ?? []);
      }

      /** Mirror every Shape in this collection in place, with the mesh kernel's arguments
       *  (direction, then position — see Shape.mirror()); use `.copy().mirror(...)` for a
       *  mirrored duplicate. Without a position each Shape mirrors about the COLLECTION's
       *  centre, not its own, so the group keeps its arrangement — as meshup does. */
      mirror(dir?:PointLike|MainAxis, pos?:PointLike|number):this
      {
         // one plane for all Shapes: also a vector alone can say where it is ([250] is x = 250)
         const { origin, normal } = new Shape()._mirrorPlane.call(this, dir, pos);
         this.forEach(shape => shape.mirror(normal, origin));
         return this;
      }

      /** Flatten every Shape in this collection onto the coordinate plane perpendicular to
       *  `axis` (default 'z'), then drop the doubles that creates - both across Shapes (two
       *  identical walls flattened onto the same rectangle) and within them (see
       *  Shape._flattened()). Dropped Shapes are removed from the scene. Mutates this
       *  collection. Mirrors meshup's ShapeCollection.flatten(). */
      @checkInput([['MainAxis','z']], ['auto'])
      flatten(axis?:MainAxis):this
      {
         const results = this.shapes.map(shape => 
         {
            const flat = shape.flatten(axis); // replaces the Shape in the scene
            return (flat ?? shape) as AnyShape;
         });

         const seen = new Set<string>();
         const kept = results.filter(s => 
         {
            const key = (s as any)._flatKey?.() ?? s._id;
            if(seen.has(key)){ return false };
            seen.add(key);
            return true;
         })

         const keptSet = new Set(kept);
         results.forEach(s => { if(!keptSet.has(s)){ s.removeFromScene() }});

         this.shapes = kept;
         this._setFakeArrayKeys();
         return this;
      }

      /** Repeat the whole collection `count` times along `direction`, spaced by `spacing`
       *  between combined bounding boxes. Parity with the mesh kernel's ShapeCollection.row(). */
      row(count:number, spacing:number=10, direction:PointLike='x'):ShapeCollection
      {
         const dirVec = new Vector(direction).normalized();
         const bb = this.bbox();
         if(!bb){ return this }
         const offsetSize = new Vector(bb.width(), bb.depth(), bb.height()).scaled(dirVec).length();

         const out = new ShapeCollection();
         for (let i = 0; i < count; i++)
         {
            const step = dirVec.scaled(i * (offsetSize + spacing));
            this.shapes.forEach(s =>
            {
               const shape = (i === 0) ? s : s.copy(false);
               shape.move(step);
               out.add(shape);
            })
         }
         return out;
      }

      /** Place the whole collection on a given height by its combined bounding box, by
       *  default on the XY plane — the shapes keep their positions relative to each other.
       *  Parity with the mesh kernel's ShapeCollection.place(). */
      place(z:number=0):this
      {
         const bb = this.bbox();
         if(!bb){ return this }
         this.forEach(shape => shape.move(0, 0, z - bb.min().z));
         return this;
      }

      /** NOTE: We don't use set/get here, because it doesnt play well with chaining.
       *  Overloaded like meshup — see Shape.name(). */
      name(n:string):this;
      name():string|undefined;
      name(n?:string):this|string|undefined
      {
         return (n) ? this.setName(n) : this.getName();
      }

      /** What this is in a building model, for the IFC export: 'ifc:IfcWindow', 'ifc:door'. One
       *  element when it has a layer of its own (a group), else every shape in it. As meshup's
       *  (ifcTag.ts). Chainable. */
      is(tag:string, options?:Record<string, any>):this
      {
         return tagCollectionIs(this, tag, options);
      }

      /** Name this collection. Mirrored onto its scene layer node when it has one, so a
       *  named group shows up under that name in the scene graph. */
      setName(newName:string):this
      {
         this._name = newName;
         if(this._layer){ this._layer.name = newName }
         return this;
      }

      getName():string|undefined
      {
         // NOTE: falls back to a placeholder rather than undefined - some algorithms depend on a string
         return (typeof this._name === 'string') ? this._name : 'UnnamedShapeCollection';
      }

      /** Shape API - hide all Shapes in Collection */
      hide():this
      {
         this.forEach( shape => shape.hide());

         return this;
      }

      /** Shape API - show all Shapes in Collection */
      show():this
      {
         this.forEach( shape => shape.show());
         return this;
      }


      pack(options:LayoutOptions, copy:boolean=true):ShapeCollection
      {
         // TODO: implement without old guillotine-packer
         return null;
         /*
         const DEFAULT_BIN_WIDTH = 1000; // NOTE: still in local model-units (can be anything basically)
         const DEFAULT_BIN_HEIGHT = 1000;
         const DEFAULT_AUTOROTATE = false;
         const DEFAULT_FLATTEN = false;
         const BOX_MARGIN_DEFAULT = 5;
         const BIN_MARGIN = 100; 
         
         const position = new Vertex(0,0,0);
         const binWidth = options?.stockWidth || DEFAULT_BIN_WIDTH;
         const binHeight = options?.stockHeight || DEFAULT_BIN_HEIGHT;

         const autoRotate = options?.autoRotate ?? DEFAULT_AUTOROTATE;
         const flatten = options?.flatten ?? DEFAULT_FLATTEN;
         
         if(autoRotate || flatten){ copy = true };

         const boxMargin = (options?.margin !== undefined) ? options.margin : BOX_MARGIN_DEFAULT;
         const boxes = this.toArray().map( (shape,i) => 
         {
            let s = (copy) ? shape._copy() : shape;
            if(autoRotate) s.rotateToLayFlat(); 
            if(flatten)
            {
               const f = s._flattened(); 
               if(!f)
               { 
                  console.error(`ShapeCollection::pack(): Can not flatten Shape at index ${i} of type ${s.type}`)
               }
            } 
            return this._makeBinPackBox(s, boxMargin, i)
         });


         // place boxes with skewest width-height ratio first
         boxes.sort((a,b) => this._calculateSizeSkewness(b) - this._calculateSizeSkewness(a)); // order boxes from big to small for better fitting
         
         const packResult = packer(
            { 
               binHeight: binHeight,
               binWidth: binWidth,
               items: boxes,
            },
            { 
               kerfSize: boxMargin, 
               allowRotation: true 
            }
         ); // returns Array<Array<PackerResultItem>>

         // now align shapes to all bins
         let numPackedBins = packResult.length;
         let toShapeCollection = (!copy) ? this : new ShapeCollection();

         packResult.every((bin,binIndex) => 
         {  
            // start placing Shapes according to resultItem
            (bin as Array<PackerResultItem>).forEach(resultItem => 
            {
               // NOTE: resultItems xy are left top
               const box = resultItem as PackerResultItem;
               let boxCenter = [box.x + box.width/2 + (binIndex*(binWidth+BIN_MARGIN)+position.x), 
                                 box.y + box.height/2 + position.y];
               
               let workShape = this.at(box.item.shapeIndex);
               if(copy)
               { 
                  let newWorkShape = workShape._copy(); // IMPORTANT: don't add to scene - flattened leaves this copy around
                  newWorkShape = (autoRotate) ? newWorkShape.rotateToLayFlat() : newWorkShape;
                  newWorkShape = (flatten) ? newWorkShape._flattened() : newWorkShape;
                  
                  toShapeCollection.addGroup('cut', newWorkShape);
                  workShape = newWorkShape;
               } // copy shape or move in place
               // check if we need to rotate 90 degrees (NOTE: Shape bbox are original size while Box are with margin!)
               if((Math.round(workShape.bbox().width())) != Math.round(box.width))
               {
                  workShape.rotateZ(90);
               }
               
               workShape.moveTo(boxCenter);
               
            })
            return true; // continue every loop
            
         })

         // Add bins in seperate group
         const binShapes = new ShapeCollection();
         if(options?.drawStock === undefined || options.drawStock === true)
         {
            new Array(numPackedBins).fill(null).forEach( (n, bi) => 
            {
               let binStartX = bi*(binWidth+BIN_MARGIN)+position.x;
               let binStartY = position.y;
               let outline = new Face()
                              .makePlaneBetween([binStartX, binStartY],[binStartX+binWidth, binStartY+binHeight])
                              ._toWire();
               binShapes.add(outline);
            })
            
         }

         // return binpacked Shapes and optionally stock outlines in ShapeCollection
         return (binShapes) ? toShapeCollection.addGroup('bins', binShapes) : toShapeCollection;

         */
      }

      _makeBinPackBox(shape:AnyShape, margin:number=10, index:number):any // TODO: typing
      {
         // IMPORTANT: The shape needs to be on XY plane!
         let workShapeBbox = shape.bbox() // DISABLED: .enlarged(margin) - use packer.kerfSize
         const box = { 
            name: shape.getName(), 
            width: workShapeBbox.width(), 
            height: workShapeBbox.depth(),
         } as PackerItem; 
         box.shapeIndex = index; // IMPORTANT: to keep track of box-Shape link
         return box;
      }

      _calculateSizeSkewness(box:any)
      {
         // higher is more skewness
         let whSkew = box.width/box.height;
         let hwSkew = box.height/box.width;
         return (whSkew > hwSkew) ? whSkew : hwSkew;
      }

      //// ANNOTATIONS ////

      /** Add annotations of this ShapeCollection */
      addAnnotations(a:Annotation|Array<Annotation>):this
      {
        // NOTE: an annotation already linked here is not added again — the two-sided link
        // (DimensionLine.link) and the Annotator both add it. Mirrors meshup.
        const annotations = (Array.isArray(a) ? a : [a])
                              .filter(ann => BaseAnnotation.isAnnotation(ann) )
                              .filter(ann => !this.annotations.includes(ann))
        this.annotations = this.annotations.concat(annotations)
        return this;
      }

      /** Dimension automatically. Give the levels as the lines they cut at: `{ y: 219 }` is the
       *  line y = 219, dimensioning what it crosses along x; `{ x: 0.25 }` a line at a quarter of
       *  the width (a number from 0 to 1 is a fraction of the size). Give as many as you want, as
       *  arguments or in an array. Without levels a single flat part is dimensioned as a part.
       *
       *  @param levels the levels, as { x | y | z } with their options (offset, minDistance,
       *                align, showLine); a string forces a strategy: 'part' or 'levels'
       *
       *  @example
       *  // two bars in plan, 600 apart: a line x = 500 across them dimensions them along y
       *  plan = collection(rect(2000, 100), rect(2000, 100).moveY(600));
       *  plan.autoDim({ x: 500, offset: 300 })
      */
      autoDim(...levels:Array<any>):ShapeCollection
      {
         // TODO: How to tie annotations to ShapeCollection?
         hostAnnotator(this, 'ShapeCollection::autoDim()').autoDim(this, ...levels);

         return this;
      }


      //// OUTPUT DATA ////

      /** Shape API - Turn Edges (Line, Arc, Spline etc) into discreet (straight) edges for use in THREE JS
       *    Flattens all Shapes into one array of edges */
      toMeshShapes(quality?:MeshingQualitySettings):Array<MeshShape>
      {  
         let shapeMeshes:Array<MeshShape> = [];
         this.shapes.forEach( s => 
         {
            const meshShape = s.toMeshShape(quality);
            if (meshShape)
            {
               shapeMeshes.push(meshShape);
            }
         });

         return shapeMeshes;
      }

      /** Output all Shapes in Collection to a single ShapeMeshBuffer */
      toMeshShapeBuffer(quality:MeshingQualitySettings):MeshShapeBuffer
      {         
         let meshShapes = this.toMeshShapes(quality);

         let numShapes = meshShapes.length;
         let numVertices = meshShapes.reduce( (acc,shapeMesh) => acc + shapeMesh.vertices.length, 0 );
         let numEdges = meshShapes.reduce( (acc,shapeMesh) => acc + shapeMesh.edges.length, 0 );
         let numFaces = meshShapes.reduce( (acc,shapeMesh) => acc + shapeMesh.faces.length, 0 );
         let numTriangles = meshShapes.reduce( (acc,shapeMesh) => acc + shapeMesh.faces.reduce( (sum, faceMesh) => sum + faceMesh.numTriangles, 0), 0 );

         let stats:MeshShapeBufferStats = { 
            numShapes: numShapes, 
            numVertices: numVertices,
            numEdges: numEdges,
            numFaces: numFaces,
            numTriangles: numTriangles
         }

         let meshShapeBuffer:MeshShapeBuffer = {
            verticesBuffer: [], // size of NumVertices*3
            verticesInfo: [], // info per Vertex
            edgesBuffer: [], // size of NumEdges*2*3
            lineEdgesInfo: [], // info per Edge
            trianglesVertices: [], // variable
            triangleIndices: [], // num triangles * 3
            trianglesVertexColors: [],
            triangleNormals: [],
            triangleUVs: [],
            trianglesInfo: [], // info per triangle
            stats: stats,
         }

         meshShapes.forEach( (curMeshShape, curMeshShapeIndex) =>
         {
            meshShapeBuffer.verticesBuffer = meshShapeBuffer.verticesBuffer.concat(
               curMeshShape.vertices.reduce( (sum, v) => sum.concat(v.vertices), []));
            
            // Per OC Edge we got sequential Vertices coords: either 6 coords for Line Edge, or a multiple of 3 coords
            // We need to output as coordinate pairs
            curMeshShape.edges.forEach( curShapeEdge => 
            {
               let lineSegmentsCoords = [];

               let numVertices = curShapeEdge.vertices.length/3;
               let coordBuffer = curShapeEdge.vertices;
               let prevVertexCoords = null;

               let lineSegmentIndexStart = meshShapeBuffer.edgesBuffer.length/6;
               let lineSegmentIndexEnd = lineSegmentIndexStart + numVertices-1;

               // Info per LineEdge
               let edgeInfo = { objId: curShapeEdge.objId, shapeId: curShapeEdge.ocId, subShapeType: 'Edge', indexInShape: curShapeEdge.indexInShape, 
                              color: new Color(curMeshShape?.style?.stroke?.color || curMeshShape?.style?.color || '#333333').darken(0.5).toInt(), // darken lines a bit
                              edgeGroupLineSegmentsRange: [lineSegmentIndexStart,lineSegmentIndexEnd ] };

               // for the first line segment
               meshShapeBuffer.lineEdgesInfo.push(edgeInfo as any); // avoid TS warning

               for (let v = 0; v < numVertices; v++)
               {
                  // if more then 2 vertices: start pairing by adding previous coordBuffer first
                  if(v >= 2)
                  {
                     // add a edgeInfo object per line segment (2*3 coords)
                     meshShapeBuffer.lineEdgesInfo.push(edgeInfo as any); // avoid TS warning
                     lineSegmentsCoords = lineSegmentsCoords.concat(prevVertexCoords);
                  }
                  let vertexCoords = [coordBuffer[v*3],coordBuffer[v*3+1], coordBuffer[v*3+2]]; // [x,y,z]
                  lineSegmentsCoords = lineSegmentsCoords.concat(vertexCoords); // add vertex coords
                  prevVertexCoords = vertexCoords;  
               }

               meshShapeBuffer.edgesBuffer = meshShapeBuffer.edgesBuffer.concat(lineSegmentsCoords);
            })

            curMeshShape.faces.forEach( f => 
            {
               let lastVertexIndex = (meshShapeBuffer.trianglesVertices.length == 0 ) ? 0 : (meshShapeBuffer.trianglesVertices.length) / 3 ;
               meshShapeBuffer.trianglesVertices = meshShapeBuffer.trianglesVertices.concat(f.vertices); // triangle vertices buffer
               let newVertexIndices = f.triangleIndices.map(i => i + lastVertexIndex);
               meshShapeBuffer.triangleIndices = meshShapeBuffer.triangleIndices.concat(newVertexIndices);

               let newVertexColors = [];
               for(let v = 0; v < f.vertices.length/3; v++)
               {
                  let shapeColor = curMeshShape?.style?.fill?.color || '#333333'; // TODO: nice defaults
                  let rgba = new Color(shapeColor).toGl();
                  newVertexColors.push(rgba[0],rgba[1],rgba[2]);
               }
               meshShapeBuffer.trianglesVertexColors = meshShapeBuffer.trianglesVertexColors.concat( newVertexColors )
               meshShapeBuffer.triangleNormals = meshShapeBuffer.triangleNormals.concat(f.normals);
               meshShapeBuffer.triangleUVs = meshShapeBuffer.triangleNormals.concat(f.uvCoords);

               let trianglesInfo = [];
               let faceInfo = {  objId: f.objId, 
                                 shapeId: f.ocId,
                                 subShapeType: 'Face', 
                                 indexInShape: f.indexInShape,
                                 color: curMeshShape?.style?.fill?.color,
                                 faceGroupVertexIndices : newVertexIndices,
                                }
               // replicate info for numTriangles per Face
               for(let c = 0; c < f.numTriangles; c++)
               {
                  trianglesInfo.push(faceInfo);
               }

               meshShapeBuffer.trianglesInfo = meshShapeBuffer.trianglesInfo.concat(trianglesInfo);
            })

          
            // Info per entity
            meshShapeBuffer.verticesInfo = meshShapeBuffer.verticesInfo.concat( 
                  curMeshShape.vertices.map( 
                     (v) => ({ 
                        objId: v.objId, 
                        shapeId: v.ocId, 
                        subShapeType: 'Vertex', 
                        indexInShape: v.indexInShape, 
                        color: new Color(curMeshShape?.style?.stroke?.color || curMeshShape?.style?.color || '#333333').darken(0.5).toInt()  })) as any // Get rid of TS error. TODO: Look into it!
            );

         })

         // set line stats
         meshShapeBuffer.stats.numLines = meshShapeBuffer.edgesBuffer.length / 6;

         return meshShapeBuffer;
      }  

      toData():Array<Object> // TS typing
      {
         return this.shapes.map(shape => shape.toData());
      }

      toString():string
      {
         return `ShapeCollection<${(this.shapes.length > 0 ? this.shapes.map(s => s.toString()) : 'empty')}>`;
      }



      //// UTILS ////

      /** Get all edges of 2D XY Shapes in this collection 
       *    Supply true to force all Shapes, even invisible ones!
      */
      _get2DXYShapeEdges(all:boolean=false):ShapeCollection
      {
         const shapeEdges = new ShapeCollection();

         this.forEach(shape => 
         {
            if (shape.is2DXY() && (all || shape.visible()))
            {
               shapeEdges.add(shape.edges()); // NOTE: this._parent refers to main Shape of subshapes
            }
         });
         return shapeEdges;
      }

      /** Get Annotations tied to the collection or sub Shapes
       *
       *  NOTE: deduped. An annotation links itself to the Shape it measures AND is added to
       *  the collection that was dimensioned (see Annotator.autoDimPart), so the same object
       *  is in both lists — concatenating them drew every dimension twice, exactly on top of
       *  itself. Mirrors meshup's ShapeCollection.getAnnotations().
       *
       *  @param onlyVisibleShapes skip annotations of Shapes that are hidden
       */
      getAnnotations(onlyVisibleShapes:boolean=false):Array<Annotation>
      {
         const shapeAnnotations = this.shapes.reduce((agg,s) =>
         {
               return (onlyVisibleShapes && !s.visible()) ? agg : agg.concat(s.annotations)
         },[]);

         return [...new Set([...this.annotations, ...shapeAnnotations])];
      }

      /** Export Shapes that are 2D and on XY plane to SVG
       *
       *  The document itself — framing, stylesheet, line weight, annotations — is assembled
       *  in core (see exporters/SVGExporter.ts), by the same code the mesh kernel goes through.
       *  This kernel only contributes its line-work. It used to write the whole document
       *  here, byte-duplicating meshup's stylesheet and re-deriving the same margins, which
       *  is how the two came to disagree about what a drawing's extents even are.
       *
       *  @param options { all:boolean, annotations:boolean, unitsPerMm:number }
      */
      toSVG(options?:toSVGOptions):string
      {
         return renderDrawing(this, {
            all: options?.all === true,
            annotations: options?.annotations !== false,
            unitsPerMm: options?.unitsPerMm,
            units: hostUnits(this),
         });
      }


      toDXF(options:toDXFOptions = {}):string|null
      {
         console.warn(`ShapeCollection::toDXF(): DXF export is currently disabled, as we are re-evaluating the best approach for this. Please reach out if you want to use or contribute to this feature!`);
         return null;

         /*
         const UNITS_TO_DXF_UNITS = {
            mm: Units.Millimeters,
            cm: Units.Centimeters,
            dm: Units.Decimeters,
            m: Units.Meters,
            in: Units.Inches,
            ft: Units.Feet,
            yd: Units.Yards,
            mi: Units.Miles,
         } as Record<ModelUnits, any>;

         const DEFAULT_OPTIONS = { all: false, annotations: true };
         options = { ...DEFAULT_OPTIONS, ...(options ?? {}) };
         const shapeEdges = this._get2DXYShapeEdges(options?.all);
         if (shapeEdges.length == 0)
         { 
            console.warn(`ShapeCollection::toDXF(): No 2D Shapes on XY plane found in collection!`);
            return null;
         }

         const writer = new DxfWriter();
         writer.setUnits(UNITS_TO_DXF_UNITS[hostUnits(this) as ModelUnits] || Units.Unitless);
         const modelSpace = writer.document.modelSpace;

         shapeEdges.forEach( edge => {
               (edge as Edge).toDXF(modelSpace); // add Edge as line to DXF modelspace
         });

         if(options?.annotations)
         {
            this.getAnnotations().forEach( a => {
               if(a._type === 'dimensionLine')
               {
                   (a as DimensionLine).toDXF(modelSpace);
               }
            });
         }

         return writer.stringify();
         */
      }

      /** Export this ShapeCollection as a GLB binary — see Shape.toGLTF() for the route. */
      async toGLTF(_options?:ExportGLTFOptions): Promise<ArrayBuffer>
      {
         const { brepShapeToMeshup } = await import('./toMeshup');
         const { SceneNode } = await import('@archiyou/meshup');

         const root = SceneNode.root('scene');
         this.shapes.forEach(s =>
         {
            const exported = brepShapeToMeshup(s as any);
            if(exported){ root.add(exported as any) }
         });

         return await root.toGLB() as unknown as ArrayBuffer;
      }

      /** Convenience method for saving files in browser and node */
      async save(filename?:string, options:any={}, shapes:ShapeCollection|null=null): Promise<string|undefined>
      {
         const shapesToSave = ShapeCollection.isShapeCollection(shapes) ? shapes : this;

         return await new Exporter({} as ArchiyouApp)
            .save(filename, options, shapesToSave);
      }


 }


 

/** Anchors (../anchors.ts): the same methods as on the mesh kernel's shapes */
export interface ShapeCollection
{
    /** Name a place this is put by, or read one: `bracket.anchor('seat')`. See the mesh kernel's Shape.anchor() */
    anchor(name:string):Anchor
    anchor(name:string, at:string|Record<string, any>|Array<number>, where?:string|Array<number>|AnchorOptions, options?:AnchorOptions):this
    /** The anchors it has, as they are now */
    anchors():Array<Anchor>
    /** Make every shape in it a helper: to build with, no part of the model */
    helper(on?:boolean):this
    /** Put it somewhere by an anchor, moved and turned: on a face, an anchor, a point or { at, axis } */
    place(target:any, anchor?:string|Array<string>|PlaceOptions, options?:PlaceOptions):this
    /** The vertices, edges and faces of all of it together. See the mesh kernel's ShapeCollection.topology() */
    topology(options?:TopologyOptions):Topology
    /** Short for topology() */
    topo(options?:TopologyOptions):Topology
}
addAnchorMethods(ShapeCollection.prototype)
addTopologyMethods(ShapeCollection.prototype)
addHelperMethod(Shape.prototype, ShapeCollection.prototype)
