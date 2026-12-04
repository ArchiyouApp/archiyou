/**
 *  make/parts/types.ts — a part as make.parts() and a published component have it.
 */

import type { ProductQuantities } from '../catalog/products';

/**
 *  What a part grows with when a component is scaled (see PartManager.scaleToArea(), shape.component()):
 *   - unit: the component's own unit (m2 of a wall, pcs of a door); the default
 *   - area, length, height: that measure of the element (studs grow with a wall's length)
 *   - element: once per element (handling, installing a wall as a whole)
 */
export type PartPer = 'unit' | 'area' | 'length' | 'height' | 'element';
export const PART_PERS: ReadonlyArray<PartPer> = ['unit', 'area', 'length', 'height', 'element'];

/** A shape of the model ('part'), or something a script added without a shape ('added'):
 *  make.add() of a product or of work, the screws of make.fasten(). */
export type PartKind = 'part' | 'added';

export type PartQuantities = Required<ProductQuantities>;

/** The size of a part (mm), as its oriented box: thickness <= width <= length. */
export interface PartSize
{
    kind: string;
    thickness: number;
    width: number;
    length: number;
}

/** One part: a row of the parts table a model and a published component have. */
export interface PartRow
{
    /** The shape's name ('stud[3]'), or the id that was added */
    name: string;
    /** Where it is: the names of the part managers it was combined through, then its layers and
     *  its collection group. ['walls', 'southWall', 'frame'] */
    group: Array<string>;
    /** Its layer path ('walls/frame'); '' when it has none or was added */
    layer: string;
    /** The component it is part of ('timber_frame_wall_esb'), or '' */
    component: string;
    kind: PartKind;
    /** Its size; null for what was added */
    size: PartSize | null;
    /** m3, net: the part as modelled */
    volume: number;
    /** The material id ('softwood_structural'), or '' */
    material: string;
    /** The product id ('sls-38x235'), or '' */
    product: string;
    /** The operation id of added work ('install_wall'), or '' */
    operation: string;
    /** The product's form ('beam'), the work unit of an operation ('pcs'), or '' */
    form: string;
    /** In the make database's units: pcs, length (m), area (m2), volume (m3), cut_length (m sawn); net */
    quantities: PartQuantities;
    per: PartPer;
    /** Of a part of a component: the side of the element its own length runs along ('height' for a
     *  stud of a wall, 'length' for a plate), so its length grows with that side when the component
     *  is scaled; '' when it does not (a board, a screw). Set when a component publishes its parts. */
    along?: 'length' | 'height' | 'thickness' | '';
    /** Material waste as a fraction, or null for the setting of its form */
    waste: number | null;
    /** The product whose recipe it follows, or '' for its own */
    recipe: string;
    /** How the script described it (`{ label }`), else '' */
    label: string;
    /** Dimensions of its own: `parts.tag('phase', 'stage 2')` */
    tags: Record<string, string>;
}

/** A part of a live model: with its shape, which a published one does not have. */
export interface LiveRow extends PartRow
{
    shape?: any;
}

/** What a part table can be grouped and filtered by: a column, or a tag */
export type PartDimension = 'group' | 'layer' | 'component' | 'material' | 'product' | 'operation' | 'form' | 'name' | 'kind' | 'label' | 'per' | string;

export interface PartIssue
{
    level: 'warning' | 'error';
    where: string;
    name: string;
    message: string;
}

/** The parts as they are published and read back: `parts.toJSON()`, `PartManager.fromJSON()`. */
export interface PartsData
{
    format: 1;
    name: string | null;
    /** The make database the products were found in */
    makeDb: string;
    rows: Array<PartRow>;
}
