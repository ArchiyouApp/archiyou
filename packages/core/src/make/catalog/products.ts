/**
 *  make/catalog/products.ts — what a product of the sheet is, and which product a part is.
 *
 *  A product row (the sheet's products) read for matching: its groups, how its parts are
 *  measured (by its form: linear, sheet or piece), its sizes and the stock it is cut from. And,
 *  for a part of a model with its measure, how well it fits a product and what quantities it
 *  adds. Shared by shape.product() and the products API; no state, no sheet, no run.
 */

import type { PartMeasure } from '../../modeler/parts';

/** A row of the products table (`tables.products`): the columns this class reads. The
 *  other columns (prices, LCA, sources) are kept and shown, but not needed. */
export interface ProductRow
{
    product_id: string;
    /** One or more groups, comma separated: a product line and families ('OSB-SE, OSB'). */
    product_group?: string | null;
    /** beam, board, batt, roll, strip, layer, tile, profile, pile, piece, window, door, ... */
    form?: string | null;
    thickness?: number | null;
    width?: number | null;
    height?: number | null;
    length?: number | null;
    'base unit'?: string | null;
    /** Its short trade name without its size, as an offer lists it: 'SLS', 'ESB', 'Wood fiber batt' */
    short?: string | null;
    [column: string]: unknown;
}

/** Quantities of a line, in the units of the sheet. Until 2026-12 these were st, lengte,
 *  oppervlak, volume and zaaglengte: the script API still takes those, and says they were renamed. */
export interface ProductQuantities
{
    /** pieces */
    pcs?: number;
    /** m */
    length?: number;
    /** m2 */
    area?: number;
    /** m3 */
    volume?: number;
    /** m sawn */
    cut_length?: number;
}

/** How parts are measured for a product: see the top of this file. */
export type ProductMeasure = 'linear' | 'sheet' | 'piece';

export interface Product
{
    id: string;
    groups: Array<string>;
    /** beam, board, batt, piece, ...: how it is measured */
    form: string;
    measure: ProductMeasure;
    /** Linear: the cross-section, sorted (mm). Piece: every size the sheet gives, sorted. */
    dims: Array<number>;
    /** Sheet: the thickness (mm), or null when the sheet gives none. */
    thickness: number | null;
    /** The stock a part is cut from (mm), Infinity for what is sold by the metre or m2.
     *  Linear: [length]. Sheet: [width, length], sorted. */
    stock: Array<number>;
    row: ProductRow;
}

export const LINEAR = new Set(['beam', 'pile', 'profile']);
export const SHEET = new Set(['board', 'batt', 'roll', 'strip', 'layer', 'tile']);
/** Batts are pressed into a bay across their width, so only the cut to length is sawn. */
const SAWN_TO_LENGTH_ONLY = new Set(['batt']);
const SAWN = new Set(['board', 'batt']);



/** A positive number from a cell, else null. */
export function size(value: unknown): number | null
{
    const n = typeof value === 'string' ? Number(value) : value;
    return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
}

const sorted = (values: Array<number | null>): Array<number> =>
    values.filter((v): v is number => v !== null).sort((a, b) => a - b);

/** A product row, read for matching. */
export function toProduct(row: ProductRow): Product
{
    const form = String(row.form ?? '').trim().toLowerCase();
    const [thickness, width, height, length] = [row.thickness, row.width, row.height, row.length].map(size);
    const measure: ProductMeasure = LINEAR.has(form) ? 'linear' : SHEET.has(form) ? 'sheet' : 'piece';
    const groups = String(row.product_group ?? '').split(',').map(g => g.trim()).filter(Boolean);

    const shape = {
        linear: { dims: sorted([thickness, width, height]), thickness: null, stock: [length ?? Infinity] },
        sheet: { dims: [], thickness, stock: [width ?? Infinity, length ?? Infinity].sort((a, b) => a - b) },
        piece: { dims: sorted([thickness, width, height, length]), thickness: null, stock: [] },
    }[measure];

    return { id: String(row.product_id).trim(), groups, form, measure, ...shape, row };
}

/** How well a part fits a product: a rank (lower is better), or null when it does not fit. */
export function fit(product: Product, m: PartMeasure, tolerance: number): Array<number> | null
{
    const near = (a: number, b: number) => Math.abs(a - b) <= tolerance;
    const part = [m.thickness, m.width, m.length];

    if (product.measure === 'linear')
    {
        const [stock] = product.stock as [number];
        const section = product.dims.length >= 2
            ? near(m.thickness, product.dims[0]!) && near(m.width, product.dims[1]!)
            : product.dims.every(d => near(m.thickness, d));
        // the shortest stock length that is long enough
        return section && m.length <= stock + tolerance ? [stock] : null;
    }

    if (product.measure === 'sheet')
    {
        if (product.thickness !== null && !near(m.thickness, product.thickness)) { return null; }
        // the smallest sheet that holds the part whole, else the largest sheet
        const [a, b] = product.stock as [number, number];
        return sheetUse(product, m, tolerance).pieces === 1 ? [0, a * b, a, b] : [1, -a * b, -a, -b];
    }

    // a piece: the sizes the sheet gives are the part's largest ones (a part has three, a row
    // with thickness, width, height and length four: its largest three)
    const dims = product.dims.slice(-part.length);
    const largest = part.slice(part.length - dims.length);
    return dims.every((d, i) => near(largest[i]!, d)) ? [0] : null;
}

/** A part turned to fit its product: of a sheet product, so that its size equal to the product's
 *  thickness is its thickness; of a beam, so that its sizes equal to the section are the section. An offcut can be smaller than it is thick: insulation under a window, 80 mm high
 *  in a wall of 140, has 80 as its smallest size. Unchanged when no size matches. */
export function orient(product: Product, m: PartMeasure, tolerance: number): PartMeasure
{
    // a piece of a beam shorter than its section (a block of 38 mm cut from a 38x235): its two
    // sizes that are the section, and the third its length
    if (product.measure === 'linear' && product.dims.length === 2)
    {
        const dims = [m.thickness, m.width, m.length];
        const [a, b] = product.dims as [number, number];
        for (let i = 0; i < 3; i++)
        {
            for (let j = 0; j < 3; j++)
            {
                if (i === j || Math.abs(dims[i]! - a) > tolerance || Math.abs(dims[j]! - b) > tolerance) { continue; }
                return { ...m, thickness: dims[i]!, width: dims[j]!, length: dims[3 - i - j]! };
            }
        }
        return m;
    }
    const thickness = product.thickness;
    if (product.measure !== 'sheet' || thickness === null || Math.abs(m.thickness - thickness) <= tolerance) { return m; }
    const dims = [m.thickness, m.width, m.length];
    const i = dims.findIndex(d => Math.abs(d - thickness) <= tolerance);
    if (i < 0) { return m; }
    const [width, length] = dims.filter((_, k) => k !== i) as [number, number];
    return { ...m, thickness: dims[i]!, width, length };
}

/** Ranks compare value by value; equal infinite sizes (sold per m2) are equal. */
export const compareRanks = (a: Array<number>, b: Array<number>): number =>
    a.map((v, i) => (v === b[i] ? 0 : v - b[i]!)).find(d => d !== 0) ?? 0;

/** How many pieces of stock a part takes, and how much is sawn (mm), in the orientation
 *  that takes the fewest pieces. A side the stock has no size for is not cut. */
export function sheetUse(product: Product, m: PartMeasure, tolerance: number): { pieces: number, sawn: number }
{
    const [a, b] = product.stock as [number, number];
    const count = (x: number, s: number) => (s === Infinity ? 1 : Math.max(1, Math.ceil((x - tolerance) / s)));
    const cut = (x: number, s: number) =>
    {
        if (s === Infinity) { return false; }
        const rest = x % s;
        return rest > tolerance && s - rest > tolerance;
    };

    // width along a and length along b, or the other way round
    const [across, along] = count(m.width, a) * count(m.length, b) <= count(m.width, b) * count(m.length, a) ? [a, b] : [b, a];
    const pieces = count(m.width, across) * count(m.length, along);

    if (!SAWN.has(product.form)) { return { pieces, sawn: 0 }; }
    const rip = !SAWN_TO_LENGTH_ONLY.has(product.form) && cut(m.width, across) ? m.length : 0;
    const crosscut = cut(m.length, along) ? m.width : 0;
    return { pieces, sawn: rip + crosscut };
}

/** The quantities one part adds to its product's line, in the sheet's units. */
export function partQuantities(product: Product, m: PartMeasure, tolerance: number): Required<ProductQuantities>
{
    const volume = m.volume / 1e9;
    if (product.measure === 'linear')
    {
        return { pcs: 1, length: m.length / 1000, area: 0, volume, cut_length: 0 };
    }
    if (product.measure === 'sheet')
    {
        const { pieces, sawn } = sheetUse(product, m, tolerance);
        return { pcs: pieces, length: 0, area: m.width * m.length / 1e6, volume, cut_length: sawn / 1000 };
    }
    return { pcs: 1, length: 0, area: 0, volume, cut_length: 0 };
}

export const sizeText = (m: PartMeasure): string =>
    [m.thickness, m.width, m.length].map(v => Math.round(v * 10) / 10).join(' x ');

/** A product as a specification names it: its type and the size that tells it apart
 *  ('SLS stud 38x235', 'Wood fibre sheathing 16 mm'). */
export function productLabel(p: Product, translate: (type: string) => string = (type) => type): string
{
    // the type up to its first comma that is not inside brackets: 'Rough board (sawn, unplaned), spruce';
    // `translate` gives it in the user's language (the `product_type` rows of the tab `translation`)
    const type = translate(String(p.row['type'] ?? p.id).replace(/\([^)]*\)/g, m => m.replace(/,/g, '\u0000')).split(',')[0]!.replace(/\u0000/g, ',').trim());
    const size = p.measure === 'linear' && p.dims.length === 2 ? p.dims.map(d => Math.round(d)).join('x')
        : p.measure === 'sheet' && p.thickness ? `${p.thickness} mm` : '';
    return size ? `${type} ${size}` : type;
}

/** A product by its short name, as an offer lists it ('SLS 38x235', 'ESB 12', 'Breather'): the
 *  products tab's `short` with the size that tells it apart, a beam's cross-section or a board's
 *  or batt's thickness; null when it has no short name (then productLabel() names it).
 *  `translate` gives the name in the user's language (the `product_short` rows of the tab
 *  `translation`), `number` writes the thickness as the user does (12,5). */
export function productShort(p: Product, translate: (short: string) => string = (short) => short,
    number: (value: number) => string = (value) => String(value)): string | null
{
    const short = String(p.row['short'] ?? '').trim();
    if (!short) { return null; }
    const size = p.measure === 'linear' && p.dims.length === 2 ? p.dims.map(d => Math.round(d)).join('x')
        : SAWN.has(p.form) && p.thickness ? number(p.thickness) : '';
    const name = translate(short);
    return size ? `${name} ${size}` : name;
}

/** Fasteners and tape: what a list of what something is made of leaves out */
export function isSundry(p: Product): boolean
{
    return p.row['application'] === 'fasteners' || p.groups.includes('TAPE');
}

