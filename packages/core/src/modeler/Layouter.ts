import { Vector as MeshupVector, type Mesh } from '@archiyou/meshup'
import { ShapeCollection } from '@archiyou/meshup'
import { isKernelShapeCollection } from './typeguards'
import { SceneNode as MeshupSceneNode } from '@archiyou/meshup'

import type {
    ExplodedViewOptions,
    LayoutAnimationOptions,
    LayoutTransformation,
    LayoutTransformationResult,
    LayoutViewOptions,
    PartStackLayoutOptions,
    PackedLayoutOptions,
    AnyShape,
} from './types'
import { collectParts } from './parts'
import { placementsOf, type LayoutPlacement } from './placements'
import { loadedPack3d } from '../make/Make'
import { layoutKindOf, type LayoutKind } from '../animator/Animation'
import { MM_PER_UNIT } from '../units/UnitConverter'

import { TOLERANCE } from '@archiyou/meshup'

/** The shortcut behind `collection.layout(name, options)`: `new Layouter(collection).<name>(options).apply()`.
 *  Moves the shapes of the collection themselves and returns the collection.
 *  @param name 'packed', 'partstack' (or 'stack', 'stacks'), 'row' (or 'flat') or 'exploded'
 *  @param options those of packed(), partStack(), rowOrtho() or exploded() */
export function layoutShapes<T>(shapes: T, name: LayoutKind | string, options: Record<string, any> = {}): T
{
    const kind = layoutKindOf(name)
    if (!kind)
    {
        throw new Error(`ShapeCollection::layout(): "${name}" is not a layout. Use 'packed', 'partstack', 'row' or 'exploded'.`)
    }

    const modeler = (shapes as any)._modeler ?? (shapes as any).toArray?.().find((s: any) => s?._modeler)?._modeler
    const layouter = new Layouter(shapes as any, { mmPerUnit: MM_PER_UNIT[modeler?.units?.()] ?? 1 })
    const run: Record<LayoutKind, () => Layouter> = {
        packed: () => layouter.packed(options),
        partstack: () => layouter.partStack(options),
        row: () => layouter.rowOrtho(options),
        exploded: () => layouter.exploded(options),
    }
    run[kind]().apply()
    return shapes
}

/** The transforms moved along X so that what runs from minX to maxX has its middle at `centerX`. No centerX, no move. */
function centeredOnX(transforms: Array<LayoutTransformation>, minX: number, maxX: number, centerX?: number): Array<LayoutTransformation>
{
    if (centerX === undefined) { return transforms }
    const shift = centerX - (minX + maxX) / 2;
    return transforms.map(transform =>
    {
        const [x, y, z] = transform.translation;
        return { ...transform, translation: [x + shift, y, z] as [number, number, number] };
    });
}

/** How far a box goes along the unit direction `dir` to keep `distance` from each of `others`,
 *  as the exploded view places a part. Boxes that are that far apart along one axis are far
 *  enough apart. The box jumps past the others it still comes near, each by the least it takes
 *  on any axis; past one it does not come back to it, so it ends within one jump per box (fixed
 *  steps could run out on a part inside a bigger one's box). */
function clearingTravel(box: { min(): any, max(): any }, others: Array<{ min(): any, max(): any }>, dir: [number, number, number], distance: number): number
{
    const bounds = (b: { min(): any, max(): any }) => ({ min: [b.min().x, b.min().y, b.min().z], max: [b.max().x, b.max().y, b.max().z] })
    const moving = bounds(box)
    const placed = others.map(bounds)
    const axes = [0, 1, 2].filter(i => Math.abs(dir[i]) > 1e-9)

    const near = (t: number, o: { min: number[], max: number[] }) =>
        Math.hypot(...[0, 1, 2].map(i => Math.max(0, o.min[i] - (moving.max[i] + t * dir[i]), (moving.min[i] + t * dir[i]) - o.max[i]))) < distance - TOLERANCE
    const leaving = (o: { min: number[], max: number[] }) => Math.min(...axes.map(i => (dir[i] > 0)
        ? (o.max[i] + distance - moving.min[i]) / dir[i]
        : (moving.max[i] - o.min[i] + distance) / -dir[i]))

    const settle = (t: number, jumps: number): number =>
    {
        const blocking = placed.filter(o => near(t, o))
        if (!blocking.length || !axes.length || jumps > placed.length) { return t }
        return settle(Math.max(t, ...blocking.map(leaving)), jumps + 1)
    }
    return settle(0, 0)
}

export class Layouter
{
    private _scene: MeshupSceneNode
    private _result: LayoutTransformationResult | null = null
    /** Millimetres in one model unit: the 3D packer works in whole millimetres. */
    private _mmPerUnit: number

    constructor(sceneOrShapes: MeshupSceneNode | ShapeCollection<any>, options: { mmPerUnit?: number } = {})
    {
        this._scene = this._normalizeInput(sceneOrShapes)
        this._mmPerUnit = options.mmPerUnit ?? 1
    }

    scene(): MeshupSceneNode
    {
        return this._scene
    }

    /** Copied flattened shapes of scene to do stuff with */
    workNodeShapes(): Array<{ node: MeshupSceneNode, shape: Mesh }>
    {
        return this._shapeNodes().map(s => 
        {
            return {
                node: s,
                shape: copyShapeDetached(s.shape()), // detached workshape - does not pollute the scene
            }
        });
    }

    /** Turn flattened node shapes into a ShapeCollection */
    shapeCollection(): ShapeCollection
    {
        const shapes = this._shapeNodes()
                        .map((n) => n.shape()).filter(shape => shape !== null)
        return new ShapeCollection(shapes); // NOTE: reference, not copy
    }

    result(): LayoutTransformationResult
    {
        return this._requireResult()
    }

    reset(): this
    {
        this._result = null
        return this
    }

    /** The layout as rigid transforms about each part's own centre: where its centre goes and
     *  how it is turned about it, which a scene graph can apply (a transform here is a recipe
     *  for the kernel, see modeler/placements.ts). Nothing is copied or moved. */
    placements(): Array<LayoutPlacement>
    {
        return placementsOf(this._requireResult())
    }
    
    //// LAYOUT METHODS ////

    /** Generate transforms for the exploded view layout 
     *  Because we need check distances between shape we work with detached copies of shapes
     *   to not pollute the scene with temporary transforms.
    */
    exploded(options: ExplodedViewOptions = {}): this
    {

        let distance = options?.distance;
        if(!distance)
        {
            // auto distance based on bbox size
            distance = this.shapeCollection().bbox().maxSize()/10.0;
        }

        const shapeNodes = this.workNodeShapes(); 

        // Pick a center of the exploded view
        const colCenter = this.shapeCollection().bbox().center(); 
        // First order shapes by distance to center (closest first), then by area.
        shapeNodes.sort((a, b) =>
        {
            const distanceDelta = a.shape.distance(colCenter) - b.shape.distance(colCenter)
            if (Math.abs(distanceDelta) > TOLERANCE) { return distanceDelta }
            return (a.shape?.area?.() ?? 0) - (b.shape?.area?.() ?? 0)
        });

        const placedShapeNodes = [
            shapeNodes[0] // start with first
        ]
        const placedBoxes = placedShapeNodes.map(n => n.shape.bbox())
        
        // Now iterate over Shapes and move along explode vector until no collision with previously placed shapes
        shapeNodes.forEach(({ node, shape }, index) =>
        {

            const explodeDir = shape.center().toVector().subtract(colCenter).normalize();
            // If shape is at the center, assign an arbitrary direction
            if (explodeDir.length() < 1e-6){ explodeDir.setX(1).setY(0).setZ(0);}

            // Find a position for the shape that does not collide with previously placed shapes
            if(index > 0) // skip first shape
            {
                const travel = clearingTravel(shape.bbox(), placedBoxes, [explodeDir.x, explodeDir.y, explodeDir.z], distance)
                if (travel > 0) { shape.move(explodeDir.copy().scale(travel)) }
                // done with this shape, add to placed list
                placedShapeNodes.push({ node, shape });
                placedBoxes.push(shape.bbox());
            }
        });

        // placedShapeNodes now has the final positions for each shape, we can generate transforms
        const transforms: Array<LayoutTransformation> = placedShapeNodes.map(({ node, shape }) =>
        {
            const translation = shape.center().toVector().subtract((node.shape() as Mesh).center()).toArray() as [number, number, number];
            return {
                sceneNode: node,
                translation,
                rotation: [0, 0, 0, 1] as [number, number, number, number],
                scale: [1, 1, 1] as [number, number, number],
            }
        });

        this._result = {
            name: 'exploded',
            translationMode: 'relative',
            transforms
        }

        return this
    }

    /** Layout all shapes in an orthographic row layout.
     *  For 3D shapes use OBbox for orientation with smallest dimension parallel to Z axis.
     */
    rowOrtho(options: LayoutViewOptions = {}): this
    {

        const spacing = options.spacing ?? 5;
        const [ox, oy, oz] = options.origin ?? [0, 0, 0];

        /*  Only what has an oriented box can be laid flat: a vertex has none, and asking for it
            used to throw — out of every layout export of a model with a point in it. The rest
            stays where it is, as in partStack(). */
        const measurable = this._shapeNodes().filter(node => typeof (node.shape() as any)?.obbox === 'function');

        let lastX = 0;
        const transforms = measurable.map((node, i) =>
        {
            const obbox = (node.shape() as Mesh).obbox();
            const quaternion = obbox.toOrthoQuaternion();
            // NOTE: we don't really need to work with shapes here
            const translate = obbox.center().toVector().reverse() // to origin
                                    .add([ox + lastX + obbox.length()/2, oy, oz]); // then in row: laid flat, the longest side runs along X

            lastX += obbox.length() + spacing; // update lastX for next shape, add spacing

            return {
                sceneNode: node,
                translation: translate.toArray() as [number, number, number],
                rotation: Object.values(quaternion) as [number, number, number, number],
                scale: [1, 1, 1] as [number, number, number],
            }
        }) as Array<LayoutTransformation>; 

        this._result = {
            name: 'layout',
            translationMode: 'relative',
            transforms: centeredOnX(transforms, ox, ox + lastX - spacing, options.centerX),
        }

        return this;
    }

    /** Lay every part out flat and stack its pieces, one stack per part, side by side in a
     *  row — the pile of cut material a project starts from, most-used part first.
     *
     *  Where rowOrtho() lays out SHAPES, one after another, this lays out PARTS: the four legs
     *  of a table are one stack four boards high, not four boards in a row. On a model with
     *  any repetition that is the difference between a row you can read and a row that runs off
     *  the page — and it is what someone taking the cut list to a saw actually has in front of
     *  them.
     *
     *  What counts as "the same part" is not this module's opinion: it is `collectParts()`,
     *  which `Make.partList()` and `docs.instruct` share. Same layer, same kind, same section,
     *  same length. Note the layer — two identical beams in different sub-assemblies are two
     *  parts, and so two stacks, which is the answer a cut list and a manual already give.
     *
     *  Each piece is turned the way rowOrtho turns one, by the OBB's own ortho quaternion:
     *  longest side along X, thinnest along Z. So a stack grows in Z by the part's thickness,
     *  a row advances in X by its length, and the whole arrangement sits on the XY plane.
     *
     *  Anything that is not a part — a curve, a vertex, a solid too degenerate to measure —
     *  gets no transform and stays where it was. It is said out loud rather than silently
     *  dropped, because a stray shape sitting in the middle of the stacks looks like a bug in
     *  the layout.
     */
    partStack(options: PartStackLayoutOptions = {}): this
    {

        const spacing = options.spacing ?? 5;
        const gap = options.gap ?? 0;
        const includeHidden = options.includeHidden === true;
        const [ox, oy, oz] = options.origin ?? [0, 0, 0];

        /*  Detected here unless the caller already knows — an instructable does, and its parts
            are the ones its steps are written in terms of. See Instruct._stepParts(). */
        const parts = options.parts
            ?? collectParts(this._scene, { labels: false, order: 'scene', includeHidden });

        /*  Most used first: the biggest pile leads, and volume breaks a tie so that two parts
            you need four of each are ordered the way a cut list orders them. */
        const ordered = [...parts].sort((a, b) =>
            (b.quantity - a.quantity) || (b.measure.volume - a.measure.volume));

        // collectParts hands back the shapes; the transforms have to name the nodes holding them
        const nodesByShape = new Map<AnyShape, MeshupSceneNode>(
            this._shapeNodes().map(node => [node.shape(), node] as [AnyShape, MeshupSceneNode]));

        let lastX = 0;

        const transforms = ordered.flatMap(part =>
        {
            /*  The part's own measurements, not each piece's, so a stack stays square: the
                pieces of a part are the same size to within the rounding that merged them, and
                stepping by each piece's own thickness would let a stack lean. */
            const { thickness, length } = part.measure;
            const x = ox + lastX + length / 2;
            lastX += length + spacing;

            return part.shapes
                .map((shape, i) =>
                {
                    const node = nodesByShape.get(shape);
                    if (!node) { return null }

                    const obbox = shape.obbox();
                    const z = oz + thickness / 2 + i * (thickness + gap);

                    return {
                        sceneNode: node,
                        // to the origin, then to its place in the stack — as rowOrtho does it
                        translation: obbox.center().toVector().reverse().add([x, oy, z])
                                        .toArray() as [number, number, number],
                        /*  Per piece, not per part: four legs of one part can stand in four
                            different directions in the model, and each needs its own turn to
                            end up lying the same way as the rest of its stack. */
                        rotation: Object.values(obbox.toOrthoQuaternion()) as [number, number, number, number],
                        scale: [1, 1, 1] as [number, number, number],
                    }
                })
                .filter((transform): transform is LayoutTransformation => transform !== null);
        }) as Array<LayoutTransformation>;

        const placed = new Set(transforms.map(transform => transform.sceneNode));
        const skipped = this._shapeNodes().filter(node => !placed.has(node)).length;

        if (skipped)
        {
            console.warn(`Layouter::partStack(): ${skipped} shape${skipped === 1 ? ' is' : 's are'} `
                + `not a part — curves, points, or solids with no measurable volume — so `
                + `${skipped === 1 ? 'it was' : 'they were'} left where ${skipped === 1 ? 'it is' : 'they are'}. `
                + `Only solids stack.`);
        }

        this._result = {
            name: 'partstack',
            translationMode: 'relative',
            transforms: centeredOnX(transforms, ox, ox + lastX - spacing, options.centerX),
        }

        return this
    }

    /** Pack every part into bins in 3D, the pieces of a part together.
     *
     *  Like partStack(), the pieces of a part (same layer, kind, section and length, see `collectParts()`) are laid flat,
     *  longest side along X and thinnest along Z, and piled on each other. The piles are what is packed: boxes of the
     *  part's length and width, and as high as its pieces stacked (a pile that is higher than the bin is split into the
     *  fewest piles that fit). The 3D load planner puts the piles in a bin, turned about the vertical if that helps, so that
     *  each stands on the floor or on other piles; when one bin is not enough, bins stand side by side along Y.
     *
     *  Because the pieces of a part are in one pile, the same parts always end up together. The bin is
     *  `length` x `width` x `height` (default 2400 x 1200 x 1200 mm) and grows to hold the biggest pile.
     *
     *  Anything that is not a part (a curve, a point, a solid too degenerate to measure) gets no transform and stays where it
     *  was, with a warning, as in partStack().
     *
     *  The planner is loaded on demand: scripts get it when they call `packed(`; from code, await `loadPack3dModule()` of
     *  the Make module first.
     */
    packed(options: PackedLayoutOptions = {}): this
    {
        const planner = loadedPack3d();
        if (!planner)
        {
            throw new Error('Layouter::packed(): the 3D load planner is not loaded. Scripts get it automatically when they call packed(); '
                + 'from code, await loadPack3dModule() from the Make module first.');
        }

        const scale = this._mmPerUnit;
        const mm = (value: number): number => Math.ceil(value * scale - 1e-6);
        const spacing = options.spacing ?? 5 / scale;
        const gap = options.gap ?? 0;
        const [ox, oy, oz] = options.origin ?? [0, 0, 0];
        const binDirection = options.binDirection ?? 1;
        const parts = options.parts
            ?? collectParts(this._scene, { labels: false, order: 'scene', includeHidden: options.includeHidden === true });

        /*  A pile per part, split when it is higher than the bin: `perPile` pieces of thickness t stand
            perPile * t + (perPile - 1) * gap high. The bin grows to hold the biggest pile. */
        const binHeight = Math.max(options.height ?? 1200 / scale, ...parts.map(p => p.measure.thickness));
        const piles = parts.flatMap(part =>
        {
            const { thickness, width, length } = part.measure;
            const perPile = Math.max(1, Math.floor((binHeight + gap) / (thickness + gap)));
            return Array.from({ length: Math.ceil(part.shapes.length / perPile) }, (_, k) =>
            {
                const shapes = part.shapes.slice(k * perPile, (k + 1) * perPile);
                return { part, shapes, thickness, width, length, height: shapes.length * thickness + (shapes.length - 1) * gap };
            });
        });
        const bin = {
            length: Math.max(options.length ?? 2400 / scale, ...piles.map(p => p.length)),
            width: Math.max(options.width ?? 1200 / scale, ...piles.map(p => p.width)),
            height: Math.max(binHeight, ...piles.map(p => p.height)),
        };

        const plan = planner.solve({
            name: 'packed layout',
            // a pile is turned about the vertical at most: it stands as it is laid
            items: piles.map(p => ({ dims: [mm(p.length), mm(p.width), mm(p.height)], orientations: 'upright' as const })),
            bins: [{ dims: [mm(bin.length), mm(bin.width), mm(bin.height)] }],
        }, { gap: mm(spacing), support: options.support, iterations: options.iterations });

        const nodesByShape = new Map<AnyShape, MeshupSceneNode>(
            this._shapeNodes().map(node => [node.shape(), node] as [AnyShape, MeshupSceneNode]));
        const yaw: [number, number, number, number] = [0, 0, Math.SQRT1_2, Math.SQRT1_2];

        const transforms = plan.bins.flatMap((load, b) =>
        {
            const binY = oy + binDirection * b * (bin.width + Math.max(bin.width / 10, spacing * 10));
            return load.placements.flatMap(placement =>
            {
                const pile = piles[placement.item];
                const turned = placement.orientation === 1;
                const corner = [ox + placement.x / scale, binY + placement.y / scale, oz + placement.z / scale];
                return pile.shapes.flatMap((shape, i) =>
                {
                    const node = nodesByShape.get(shape);
                    if (!node) { return [] }
                    const obbox = shape.obbox();
                    // the piece's centre in the pile as laid out, then turned about the pile's corner when the pile is
                    const px = pile.length / 2, py = pile.width / 2;
                    const centre = [
                        corner[0] + (turned ? pile.width - py : px),
                        corner[1] + (turned ? px : py),
                        corner[2] + pile.thickness / 2 + i * (pile.thickness + gap),
                    ];
                    const ortho = Object.values(obbox.toOrthoQuaternion()) as [number, number, number, number];
                    return [{
                        sceneNode: node,
                        translation: obbox.center().toVector().reverse().add(centre).toArray() as [number, number, number],
                        rotation: turned ? multiplyQuaternions(yaw, ortho) : ortho,
                        scale: [1, 1, 1] as [number, number, number],
                    }];
                });
            });
        }) as Array<LayoutTransformation>;

        const placed = new Set(transforms.map(transform => transform.sceneNode));
        const skipped = this._shapeNodes().filter(node => !placed.has(node)).length;
        if (skipped)
        {
            console.warn(`Layouter::packed(): ${skipped} shape${skipped === 1 ? ' is' : 's are'} not packed: `
                + `curves, points and solids with no measurable volume are not parts, and a pile that fitted no bin stays out. `
                + `${skipped === 1 ? 'It was' : 'They were'} left where ${skipped === 1 ? 'it is' : 'they are'}.`);
        }

        // how far the piles really reach along X: a bin is rarely full
        const reach = plan.bins.flatMap(load => load.placements.flatMap(placement =>
        {
            const start = ox + placement.x / scale;
            const pile = piles[placement.item];
            return [start, start + (placement.orientation === 1 ? pile.width : pile.length)];
        }));

        this._result = {
            name: 'packed',
            translationMode: 'relative',
            transforms: centeredOnX(transforms, Math.min(...reach), Math.max(...reach), options.centerX),
        };
        return this
    }

    apply(): this
    {
        this._applyTransforms(this._requireResult().transforms)
        return this
    }

    applyAsCopy(): MeshupSceneNode
    {
        const result = this._requireResult()
        const cloned = this._cloneSceneNode(this._scene)
        const transforms = result.transforms
            .map(transform =>
            {
                const copiedNode = cloned.map.get(transform.sceneNode)
                if (!copiedNode) { return null }
                const copiedTransform: LayoutTransformation = {
                    sceneNode: copiedNode,
                    translation: [...transform.translation] as [number, number, number],
                    rotation: [...transform.rotation] as [number, number, number, number],
                    scale: [...transform.scale] as [number, number, number],
                }
                return copiedTransform
            })
            .filter((transform): transform is LayoutTransformation => transform !== null)

        this._applyTransforms(transforms)
        return cloned.scene
    }

    async saveAsAnimation(gltfContent: ArrayBuffer | Uint8Array, options: LayoutAnimationOptions = {}): Promise<Uint8Array>
    {
        const { GLTFBuilder } = await import('../GLTFBuilder')
        return new GLTFBuilder(gltfContent).addAnimation(this._requireResult(), options).then(b => b.toGLB())
    }

    private _shapeNodes(): Array<MeshupSceneNode>
    {
        return [this._scene, ...this._scene.descendants()].filter(node => node.hasShape()) as Array<MeshupSceneNode>
    }

    /** If ShapeCollection turn it into a Scene */
    private _normalizeInput(sceneOrShapes: MeshupSceneNode | ShapeCollection<any>): MeshupSceneNode
    {
        if (sceneOrShapes instanceof MeshupSceneNode)
        {
            return sceneOrShapes
        }

        // Kernel-neutral: a brep ShapeCollection must take this branch too
        if (isKernelShapeCollection(sceneOrShapes))
        {
            return this._sceneFromCollection(sceneOrShapes as ShapeCollection<any>)
        }

        throw new Error('Layouter: expected a SceneNode or ShapeCollection input.')
    }

    /** Convert a ShapeCollection into a MeshupSceneNode */
    private _sceneFromCollection(shapes: ShapeCollection<any>): MeshupSceneNode
    {
        const root = MeshupSceneNode.root<MeshupSceneNode>('root')

        shapes.toArray().forEach(shape =>
        {
            const nodeName = shape?._node?.name ?? MeshupSceneNode.getName(shape)
            const child = new MeshupSceneNode(nodeName)
            child.setStyle(shape?._node?.style?.explicitData?.() ?? {})
            ;(child as any)._shape = shape
            root.addChild(child)
        })

        return root
    }

    private _requireResult(): LayoutTransformationResult
    {
        if (!this._result)
        {
            throw new Error('Layouter: no cached layout. Call exploded(), layoutView(), or flatLayout() first.')
        }

        return this._result
    }

    private _applyTransforms(transforms: Array<LayoutTransformation>): void
    {
        transforms.forEach(transform =>
        {
            const shape = transform.sceneNode.shape()
            if (!shape) { return }

            if (!this._isIdentityQuaternion(transform.rotation))
            {
                shape.rotateQuaternion?.({
                    w: transform.rotation[3],
                    x: transform.rotation[0],
                    y: transform.rotation[1],
                    z: transform.rotation[2],
                })
            }

            if (!this._isZeroVector(transform.translation))
            {
                shape.translate?.(transform.translation)
            }

            if (!this._isIdentityScale(transform.scale))
            {
                this._applyScale(shape, transform.scale)
            }
        })
    }

    private _applyScale(shape: any, scale: [number, number, number]): void
    {
        const isUniformScale = Math.abs(scale[0] - scale[1]) < 1e-9 && Math.abs(scale[1] - scale[2]) < 1e-9
        if (isUniformScale)
        {
            shape.scale?.(scale[0])
            return
        }

        if (shape?.mode === 'mesh')
        {
            shape.scale?.(scale)
            return
        }

        throw new Error('Layouter: non-uniform scale is not supported for this shape kernel.')
    }

    private _cloneSceneNode(source: MeshupSceneNode): { scene: MeshupSceneNode; map: Map<MeshupSceneNode, MeshupSceneNode> }
    {
        const node = new MeshupSceneNode(source.name)
        node.setStyle(source.style.explicitData())

        const map = new Map<MeshupSceneNode, MeshupSceneNode>([[source, node]])

        if (source.hasShape())
        {
            node.setShape(copyShapeDetached(source.shape()) as any)
        }

        source.children().forEach(child =>
        {
            const clonedChild = this._cloneSceneNode(child)
            node.addChild(clonedChild.scene)
            clonedChild.map.forEach((value, key) => map.set(key, value))
        })

        return { scene: node, map }
    }

    //// UTILS ////

    private _isZeroVector(vector: [number, number, number]): boolean
    {
        return Math.sqrt(vector[0] ** 2 + vector[1] ** 2 + vector[2] ** 2) < TOLERANCE
    }

    private _isIdentityQuaternion(rotation: [number, number, number, number]): boolean
    {
        return Math.abs(rotation[0]) < TOLERANCE
            && Math.abs(rotation[1]) < TOLERANCE
            && Math.abs(rotation[2]) < TOLERANCE
            && Math.abs(rotation[3] - 1) < TOLERANCE
    }

    private _isIdentityScale(scale: [number, number, number]): boolean
    {
        return Math.abs(scale[0] - 1) < TOLERANCE
            && Math.abs(scale[1] - 1) < TOLERANCE
            && Math.abs(scale[2] - 1) < TOLERANCE
    }
}

/** The rotation that turns by `b` first and then by `a`, as [x, y, z, w]. */
function multiplyQuaternions(a: [number, number, number, number], b: [number, number, number, number]): [number, number, number, number]
{
    const [ax, ay, az, aw] = a;
    const [bx, by, bz, bw] = b;
    return [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ];
}

/** A copy that is not in the scene and never will be by itself.
 *
 *  Clearing `_node` and `_modeler` is not enough: a shape that was itself made with
 *  `copy()` carries `_scene`, the scene root, and `copy()` finds the active layer through
 *  it — so exploding a model with copied parts in it put a copy of each of them into
 *  whatever layer the script left active, and every later export saw them. The sticky
 *  `_suppressScene` flag (what `tmp()` sets) is what keeps `copy()` from adding it. */
export function copyShapeDetached(shape: any): any
{
    const modeler = shape?._modeler ?? null
    const node = shape?._node ?? null
    const suppressed = shape?._suppressScene

    shape._modeler = null
    shape._node = null
    shape._suppressScene = true
    const copy = shape.copy()
    shape._modeler = modeler
    shape._node = node
    shape._suppressScene = suppressed

    copy._modeler = modeler
    copy._node = null
    copy._scene = null

    return copy
}
