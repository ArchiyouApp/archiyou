/**
 *  make/parts/order.ts — what to buy for parts: lengths of stock and the parts cut from them,
 *  sheets by their area, the rest by the piece. No state, no run.
 */

import { materialPrice } from '../products/recipes';
import type { Product, ProductQuantities } from '../catalog/products';

/** The width of a saw cut (mm), between two parts cut from one length. */
export const DEFAULT_KERF = 4;

/** A line of the order list: a product to buy, in the stock it is sold in. */
export interface OrderLine
{
    /** The component it is for ('timber_frame_wall'), when the list is split by component; else ''. */
    component: string;
    product: string;
    /** The product as a specification names it: 'SLS stud 38x235'. */
    description: string;
    /** The stock it is bought in (mm): [length] of a beam, [width, length] of a sheet; empty
     *  for what is sold per m, per m2 or per piece. */
    stock: Array<number>;
    /** How many to buy, in `unit`. */
    quantity: number;
    /** pcs (pieces of stock, or pieces), m or m2 */
    unit: 'pcs' | 'm' | 'm2';
    /** What the model needs, net, in `netUnit`. */
    net: number;
    /** m for a beam, m2 for a sheet, pcs for anything else */
    netUnit: 'pcs' | 'm' | 'm2';
    /** The price of one `unit`, excluding margins and VAT. */
    price: number;
    /** quantity x price */
    total: number;
}

/** How many lengths of stock (mm) the parts (mm) are cut from: longest first, each into the
 *  first length it still fits in, with a saw cut of `kerf` between two parts. */
export function cutLengths(parts: Array<number>, stock: number, kerf: number = DEFAULT_KERF): number
{
    return cutPlan(parts.map(length => ({ length, label: '' })), stock, kerf).length;
}

/** The lengths of stock (mm) the parts are cut from, and which parts each: as cutLengths() */
export function cutPlan<P extends { length: number }>(parts: Array<P>, stock: number, kerf: number = DEFAULT_KERF): Array<{ parts: Array<P>, rest: number }>
{
    const bars: Array<{ parts: Array<P>, rest: number }> = [];
    [...parts].sort((a, b) => b.length - a.length).forEach(part =>
    {
        const bar = bars.find(b => b.rest >= part.length + kerf);
        if (bar) { bar.rest -= part.length + kerf; bar.parts.push(part); }
        else { bars.push({ parts: [part], rest: stock - part.length }); }
    });
    return bars;
}

export const noQuantities = (): Required<ProductQuantities> => ({ pcs: 0, length: 0, area: 0, volume: 0, cut_length: 0 });

/** The price of a quantity of a product, excluding margins: see materialPrice(). */
export const priceOf = (product: Product, q: ProductQuantities): number =>
    materialPrice(product.row, { ...noQuantities(), ...q });

/** What to buy of a product for the parts (lengths in mm, beams only) and the quantities
 *  added by size: beams in lengths of stock, cut from them; sheets in pieces of stock by
 *  their area with its waste; what is sold per m or m2 in those, with its waste. */
export function orderOf(product: Product, parts: Array<number>, added: Required<ProductQuantities>, waste: number, kerf: number)
    : Pick<OrderLine, 'stock' | 'quantity' | 'unit' | 'net' | 'netUnit' | 'price'>
{
    const up = (v: number, step: number) => Math.ceil(Math.round(v / step * 1e6) / 1e6) * step;
    if (product.measure === 'linear')
    {
        const [stock] = product.stock as [number];
        const net = (parts.reduce((sum, l) => sum + l, 0) + added.length * 1000) / 1000;
        if (stock === Infinity)
        {
            return { stock: [], quantity: up(net * (1 + waste), 0.1), unit: 'm', net, netUnit: 'm', price: priceOf(product, { length: 1 }) };
        }
        // added by size: lengths of stock with the waste; added in pieces: those
        const extra = added.length ? up(added.length * 1000 * (1 + waste) / stock, 1) : up(added.pcs, 1);
        return { stock: [stock], quantity: cutLengths(parts, stock, kerf) + extra, unit: 'pcs', net, netUnit: 'm', price: priceOf(product, { length: stock / 1000 }) };
    }
    if (product.measure === 'sheet')
    {
        const [a, b] = product.stock as [number, number];
        const net = added.area;
        if (b === Infinity)
        {
            return { stock: [], quantity: up(net * (1 + waste), 0.1), unit: 'm2', net, netUnit: 'm2', price: priceOf(product, { area: 1 }) };
        }
        const area = a * b / 1e6;
        const quantity = net ? up(net * (1 + waste) / area, 1) : up(added.pcs, 1);
        return { stock: [a, b], quantity, unit: 'pcs', net, netUnit: 'm2', price: priceOf(product, { area }) || priceOf(product, { pcs: 1 }) };
    }
    return { stock: [], quantity: up(added.pcs, 1), unit: 'pcs', net: added.pcs, netUnit: 'pcs', price: priceOf(product, { pcs: 1 }) };
}
