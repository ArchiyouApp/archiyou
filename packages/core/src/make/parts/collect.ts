/**
 *  make/parts/collect.ts — the parts of a live model: every shape with a product (shape.product()),
 *  what the scripts added without a shape (make.add()), and the screws make.fasten() drew.
 *
 *  What a script adds goes with its shapes: each shape it gave a product carries a share of it,
 *  so a model that uses a component twice gets its additions twice, and a part of it its part.
 */

import { measurePart, type PartMeasure } from '../../modeler/parts';
import { englishId, englishQuantities, renamedNote, toEnglish } from '../db/english';
import type { VocabularyKind } from '../db/vocabulary';
import type { Product } from '../catalog/products';
import { partQuantities } from '../catalog/products';
import type { MakeExtras } from '../Make';
import type { MakeTables } from './tables';
import { PART_PERS, type LiveRow, type PartIssue, type PartPer, type PartQuantities } from './types';
import { noQuantities } from './order';

export interface CollectContext
{
    tables: MakeTables;
    /** Where problems go: make.check(), and a stop when make.strict() */
    issue: (issue: PartIssue) => void;
    /** The running script's own additions: taken when none of the shapes carries them */
    own: MakeExtras | null;
    /** Include hidden shapes. Default false: a hidden shape is not part of what is built. */
    hidden?: boolean;
}

export interface Collected
{
    rows: Array<LiveRow>;
    /** Shapes without a product: not reckoned with */
    loose: Array<any>;
}

const text = (v: unknown): string => String(v ?? '').trim();

const nameOf = (shape: any): string => (typeof shape?.name === 'function' ? shape.name() : shape?._name) || 'shape';

/** Every shape of the sources, collections in collections flattened, once each, in order; with
 *  the collection group each was found in. A collection with groups keeps its shapes that are in
 *  none, too. */
function shapesOf(sources: Array<any>, hidden: boolean): Array<{ shape: any, group: string }>
{
    const seen = new Set<any>();
    const found: Array<{ shape: any, group: string }> = [];
    const visit = (s: any, group: string): void =>
    {
        if (s == null) { return; }
        if (Array.isArray(s)) { s.forEach(x => visit(x, group)); return; }
        if (typeof s.toArray === 'function' && (s.isShapeCollection?.() === true || typeof s.forEachGroup === 'function'))
        {
            const names: Array<string> = typeof s.groupNames === 'function' ? (s.groupNames() ?? []) : [];
            const groups = names.map(n => ({ n, shapes: new Set<any>(s.getGroup?.(n)?.toArray?.() ?? []) }));
            s.toArray().forEach((shape: any) => visit(shape, groups.find(g => g.shapes.has(shape))?.n ?? group));
            return;
        }
        if (typeof s.children === 'function' && typeof s.hasShape === 'function')
        {
            // a scene node: its shapes, depth first
            if (s.hasShape()) { visit(s.shape(), group); }
            s.children().forEach((c: any) => visit(c, group));
            return;
        }
        if (seen.has(s)) { return; }
        seen.add(s);
        if (!hidden && s?.style?.visible === false) { return; }
        found.push({ shape: s, group });
    };
    sources.forEach(s => visit(s, ''));
    return found;
}

/** The layers a shape is in, outermost first; the scene's root left out */
export function layersOf(shape: any): Array<string>
{
    const node = shape?._node ?? (typeof shape?.node === 'function' ? shape.node() : null);
    const names: Array<string> = [];
    let n = node?.parent?.();
    while (n && n.parent?.())
    {
        names.unshift(text(n.name));
        n = n.parent();
    }
    return names.filter(Boolean);
}

const per = (value: unknown, where: string, issue: CollectContext['issue']): PartPer =>
{
    if (value === undefined || value === null || value === '') { return 'unit'; }
    if ((PART_PERS as ReadonlyArray<string>).includes(String(value))) { return value as PartPer; }
    issue({ level: 'error', where, name: String(value), message: `per '${value}' is none of ${PART_PERS.join(', ')}: taken as 'unit'` });
    return 'unit';
};

/** A part given as a row (make.parts([...])): a product or an operation and its quantities,
 *  in the make database's units, and what make.add() takes besides */
export interface PartEntry
{
    product?: string;
    operation?: string;
    pcs?: number;
    length?: number;
    area?: number;
    volume?: number;
    cut_length?: number;
    label?: string;
    per?: string;
    waste?: number;
    recipe?: string;
    component?: string;
}

/** Is it a part given as a row: an object with a product or an operation */
export const isPartEntry = (v: any): v is PartEntry =>
    v != null && typeof v === 'object' && !Array.isArray(v) && v.constructor === Object && (typeof v.product === 'string' || typeof v.operation === 'string');

const ENTRY_OPTIONS = ['label', 'per', 'waste', 'recipe', 'component'];

export function collectRows(sources: Array<any>, ctx: CollectContext, entries: Array<PartEntry> = []): Collected
{
    const { tables, issue } = ctx;
    const db = tables.db;
    const rows: Array<LiveRow> = [];
    const loose: Array<any> = [];
    const renamed = new Set<string>();
    const once = (key: string, where: string, message: string) =>
    {
        if (renamed.has(key)) { return; }
        renamed.add(key);
        issue({ level: 'warning', where, name: key, message });
    };
    const knows = (id: string, kinds: Array<VocabularyKind>) =>
        kinds.some(k => (k === 'product' && tables.products.has(id)) || (k === 'operation' && tables.operations.has(id)));
    // an id a script wrote, as the make database has it: a Dutch one of before 2026-12 as its English
    // one. A component is any id a script gives (they are no longer kept in the make database): a
    // Dutch one the vocabulary knows ('hsbwand') is still taken as its English one
    const english = (id: string, kinds: Array<VocabularyKind>, where: string): string =>
    {
        const found = kinds.includes('component')
            ? { id: toEnglish('component', id), renamed: toEnglish('component', id) !== id }
            : englishId(id, kinds, en => knows(en, kinds));
        if (found.renamed) { once(id, where, renamedNote(id, found.id)); }
        return found.id;
    };

    const shares = new Map<MakeExtras, number>();
    const found = shapesOf(sources, ctx.hidden === true);
    found.forEach(({ shape, group }) =>
    {
        const extras = shape?._product?.extras as MakeExtras | undefined;
        if (extras?.shapes) { shares.set(extras, (shares.get(extras) ?? 0) + 1 / extras.shapes); }
        if (shape?._fastening) { return; }    // screws of make.fasten(): counted by their heads, below
        const measured = measurePart(shape);
        if (!measured) { return; }            // not a solid: no part
        const made = shape?._product;
        if (made?.kind !== 'make') { loose.push(shape); return; }
        if (made.partOf) { return; }          // reckoned as part of something else (shape.partOf())
        const where = nameOf(shape);
        if (made.db && made.db !== db.version)
        {
            issue({ level: 'warning', where, name: '', message: `its product was found in make database ${made.db}; make.parts() reckons with ${db.version}` });
        }
        const layers = layersOf(shape);
        const path = [...layers, ...(group && group !== 'main' && !layers.includes(group) ? [group] : [])];
        const label = text(made.label) || (group && group !== 'main' ? group : '');
        if (made.componentOf)
        {
            // a shape that stands for a component: its parts, fitted to the shape
            const fitted = made.componentOf.parts().fit(shape);
            rows.push(...fitted.rows().map((row: LiveRow) => ({ ...row, group: [...path, ...row.group], layer: layers.join('/'), name: `${where}/${row.name}` })));
            return;
        }
        const base = {
            name: where, group: path, layer: layers.join('/'), component: made.block ? english(made.block, ['component'], where) : '',
            kind: 'part' as const, operation: '', per: per(made.per, `${where}.product()`, issue), waste: made.waste ?? null,
            recipe: made.recipe ? english(made.recipe, ['product'], where) : '', label, tags: {}, shape,
        };
        if (made.component)
        {
            // a mass that stands for a component as a whole: priced by its parts, which a later
            // step gets from the component's published parts
            const component = english(made.component, ['component'], where);
            issue({ level: 'warning', where: `${where}.component('${component}')`, name: component,
                message: 'make.parts() does not price a shape as a whole component; give its parts products, or take the component\'s parts with $component(...).parts()' });
            rows.push({ ...base, component, size: sizeOf(measured), volume: measured.volume / 1e9, material: text(shape?._material), product: '', form: 'component',
                quantities: { ...noQuantities(), pcs: 1, volume: measured.volume / 1e9 } });
            return;
        }
        let product: Product | undefined;
        let measure: PartMeasure = made.measure ?? measured;
        if (made.pending)
        {
            // named in a run without the make database: found now, as shape.product() would have
            const { name, resolution: r } = tables.catalog().resolveFirst(made.pending, made.measure ?? measured, made.tolerance, made.fit !== false);
            r.issues.forEach(i => issue({ level: i.level, where: `${where}.product(${made.said ?? `'${name}'`})`, name, message: i.message }));
            product = r.product ?? undefined;
            measure = r.measure ?? measure;
        }
        else
        {
            product = tables.products.get(made.product);
            if (!product) { issue({ level: 'error', where, name: made.product, message: `'${made.product}' is not in make database ${db.version}` }); }
        }
        if (!product) { return; }
        rows.push({ ...base, size: sizeOf(measure), volume: measure.volume / 1e9, material: text(product.row['material']) || text(shape?._material),
            product: product.id, form: product.form, quantities: partQuantities(product, measure, 1) });
    });

    // the problems of the components the shapes come from: their own make.check()
    shares.forEach((_, extras) =>
    {
        if (extras === ctx.own) { return; }
        (extras.issues ?? []).forEach(i => issue({ level: i.level, where: `in a component: ${i.where}`, name: i.name ?? '', message: i.message }));
    });
    // the run's own, when none of its shapes carries it (it gave no shape a product)
    const own = ctx.own;
    if (own && own.adds.length && !shares.has(own) && own.shapes === 0) { shares.set(own, 1); }
    shares.forEach((share, extras) =>
    {
        extras.adds.forEach(a => added(a.id, a.quantities, a.options, share));
        if (extras.completes?.length)
        {
            once(`complete:${extras.completes[0]!.component}`, `make.complete('${extras.completes[0]!.component}')`,
                'make.parts() does not complete a component from the make database\'s components tab: let the script add what the model does not show (make.add())');
        }
    });

    function added(id: string, quantities: Record<string, number>, options: Record<string, any>, share: number): void
    {
        const where = `make.add('${id}')`;
        const { quantities: q, renamed: dutch } = englishQuantities((quantities ?? {}) as Record<string, unknown>);
        dutch.forEach(([d, en]) => once(`quantity:${d}`, where, `the quantity ${renamedNote(d, en)}`));
        const en = english(id, ['product', 'operation'], where);
        const product = tables.products.get(en);
        const isOperation = !product && tables.operations.has(en);
        if (!product && !isOperation)
        {
            issue({ level: 'error', where, name: en, message: `'${en}' is no product or operation of make database ${db.version}` });
            return;
        }
        const unknown = Object.keys(q).filter(k => !(k in noQuantities()));
        if (unknown.length) { issue({ level: 'error', where, name: en, message: `unknown quantities ${unknown.join(', ')}; use pcs, length, area, volume, cut_length` }); }
        const scaled = Object.fromEntries(Object.entries(noQuantities()).map(([k]) => [k, (Number((q as Record<string, unknown>)[k]) || 0) * share])) as PartQuantities;
        rows.push({
            name: en, group: [], layer: '', component: options.component ? english(options.component, ['component'], where) : '',
            kind: 'added', size: null, volume: product ? scaled.volume : 0, material: product ? text(product.row['material']) : '',
            product: product ? en : '', operation: isOperation ? en : '',
            form: product ? product.form : text(tables.operations.get(en)?.['work unit']),
            quantities: scaled, per: per(options.per, where, issue), waste: options.waste ?? null,
            recipe: options.recipe ? english(options.recipe, ['product'], where) : '', label: text(options.label), tags: {},
        });
    }

    fastenings(sources, ctx, (id, count, component, labels) => added(id, { pcs: count }, { label: labels, ...(component ? { component } : {}) }, 1));

    // the parts given as rows
    entries.forEach(entry =>
    {
        const id = String(entry.product ?? entry.operation ?? '');
        const options = Object.fromEntries(Object.entries(entry).filter(([k]) => ENTRY_OPTIONS.includes(k)));
        const quantities = Object.fromEntries(Object.entries(entry).filter(([k]) => !ENTRY_OPTIONS.includes(k) && k !== 'product' && k !== 'operation')) as Record<string, number>;
        added(id, quantities, options, 1);
    });

    if (loose.length)
    {
        const names = [...new Set(loose.map(nameOf))];
        issue({ level: 'warning', where: 'make.parts()', name: '', message: `${loose.length} shape(s) have no product and are not reckoned with: ${names.slice(0, 8).join(', ')}${names.length > 8 ? ', ...' : ''}` });
    }
    return { rows, loose };
}

const sizeOf = (m: PartMeasure) => ({ kind: m.kind, thickness: m.thickness, width: m.width, length: m.length });

/** The screws make.fasten() drew: one per head, by product and component */
function fastenings(sources: Array<any>, ctx: CollectContext, add: (id: string, count: number, component: string | undefined, labels: string) => void): void
{
    const counts = new Map<string, { id: string, component?: string, count: number, labels: Set<string> }>();
    const seen = new Set<any>();
    const walk = (s: any): void =>
    {
        if (s == null || seen.has(s)) { return; }
        seen.add(s);
        if (Array.isArray(s)) { s.forEach(walk); return; }
        const f = s._fastening;
        if (f?.head && f.product && (ctx.hidden === true || s?.style?.visible !== false))
        {
            const key = `${f.product}|${f.component ?? ''}`;
            const entry = counts.get(key) ?? { id: f.product, component: f.component ?? undefined, count: 0, labels: new Set<string>() };
            entry.count++;
            entry.labels.add(f.label ?? 'fastening');
            counts.set(key, entry);
        }
        if (typeof s.toArray === 'function' && s.isShapeCollection?.()) { s.toArray().forEach(walk); }
        else if (typeof s.children === 'function' && typeof s.hasShape === 'function')
        {
            if (s.hasShape()) { walk(s.shape()); }
            s.children().forEach(walk);
        }
    };
    sources.forEach(walk);
    counts.forEach(({ id, component, count, labels }) => add(id, count, component, [...labels].join(', ')));
}
