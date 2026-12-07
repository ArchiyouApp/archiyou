/**
 *  make/pricing/Pricing.ts — what parts cost: the catalog's prices and norm times, the run's
 *  settings, and what is laid over them (a builder's own rate, speed, times and prices).
 *
 *      make.pricing()                                   // the make database + make.settings()
 *      make.pricing($records('archiyou/builders/vera')) // with Vera's published prices over it
 *      make.pricing({ label: 'what if', settings: { rate: 52 }, phases: { assembly: 1.2 } })
 *      house.prices(pricing)                            // every number says where it came from
 *
 *  A layer is a part of the make database: its settings, a time factor per phase, and rows of
 *  its operations and products by id with the columns it changes, as the database names them
 *  ('time (seconds)', 'price', 'price per m2'). `time` is short for 'time (seconds)'. Layers are
 *  laid over each other in order: the last one wins.
 *
 *  A layer is a plain object, or a record (a row of $records(), or the Table of one): its tables
 *  settings, phases, operations and products, published with a configurator. A record is what
 *  someone published once: what the make database no longer has in it is skipped with a
 *  warning. In a plain object it is a mistake, and throws.
 *
 *  The reckoning, as the offer template did it:
 *   - material: the product's price for the quantity (by area, length, piece or volume) with its waste
 *   - labour: per operation, the norm time x the labour factor x the rate
 *   - margins on material and labour (and general on both): the line prices
 *   - surcharges, each a % of the subtotal (overhead, profit, project, risk, site), added up
 *   - VAT on the total
 */

import type { Table } from '../../calc/Table';
import type { MakeTables } from '../parts/tables';
import { applySettings, type MakeSettings, type SettingSources, type SettingsInput } from './settings';

/** Rows by id: `{ install_wall: { time: 1800 } }`, or a list `[{ operation: 'install_wall', time: 1800 }]` */
export type OverrideRows = Record<string, Record<string, unknown>> | Array<Record<string, unknown>>;

/** What a pricing lays over the make database */
export interface PricingOverride
{
    /** Who or what it is: shown as the source of what it changes ('vera') */
    label?: string;
    settings?: SettingsInput;
    /** Time against the norm per phase, as a factor: `{ assembly: 1.2 }` takes a fifth longer
     *  (or rows `[{ phase: 'assembly', factor: 1.2 }]`). Times of single operations go over it. */
    phases?: Record<string, number> | Array<Record<string, unknown>>;
    /** By operation id (or rows with `operation` or `name`): `{ time: 1800 }` (seconds) */
    operations?: OverrideRows;
    /** By product id (or rows with `product` or `product_id`): `{ price: 4.10 }`, `{ 'price per m2': 8 }` */
    products?: OverrideRows;
}

/** What make.pricing() takes as a layer: an override, a record ($records() row), or a Table of one record */
export type PricingLayer = PricingOverride | Record<string, unknown> | Table;

interface Layer
{
    label: string;
    phases: Map<string, number>;
    operations: Map<string, Record<string, unknown>>;
    products: Map<string, Record<string, unknown>>;
}

const text = (v: unknown): string => String(v ?? '').trim();

/** An override's rows by id; `keys` are the columns that can hold the id. A row without one
 *  throws, or is skipped when `lenient` (a record's blank row). */
function byId(rows: OverrideRows | undefined, keys: Array<string>, what: string, lenient: boolean): Map<string, Record<string, unknown>>
{
    if (!rows) { return new Map(); }
    if (Array.isArray(rows))
    {
        return new Map(rows.flatMap((row, i) =>
        {
            const id = keys.map(k => text(row[k])).find(Boolean);
            if (!id)
            {
                if (lenient) { return []; }
                throw new Error(`make.pricing(): ${what} row ${i + 1} has no ${keys.join(' or ')}`);
            }
            const rest = Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k) && !['owner', 'key'].includes(k)));
            return [[id, rest] as [string, Record<string, unknown>]];
        }));
    }
    return new Map(Object.entries(rows).map(([id, row]) => [text(id), { ...row }]));
}

/** Phase factors from `{ assembly: 1.2 }` or rows `{ phase, factor }`; a blank or 1 changes nothing */
function phaseFactors(phases: PricingOverride['phases']): Map<string, number>
{
    const entries = Array.isArray(phases)
        ? phases.map(row => [text(row['phase']).toLowerCase(), row['factor']] as [string, unknown])
        : Object.entries(phases ?? {}).map(([phase, factor]) => [text(phase).toLowerCase(), factor] as [string, unknown]);
    return new Map(entries.filter(([phase, factor]) => phase && factor !== '' && factor !== null && factor !== undefined)
        .map(([phase, factor]) => [phase, Number(factor)]));
}

/** A row of $records(): a record, with its owner and its tables */
function isRecordRow(layer: unknown): layer is { owner: string, key?: string, tables: Record<string, Array<Record<string, unknown>>> }
{
    return !!layer && typeof layer === 'object' && typeof (layer as any).owner === 'string' && !!(layer as any).tables && typeof (layer as any).tables === 'object';
}

export class Pricing
{
    private readonly _tables: MakeTables;
    private readonly _settings: MakeSettings;
    private readonly _sources: SettingSources;
    private readonly _layers: Array<Layer>;

    constructor(tables: MakeTables, settings: MakeSettings, sources: SettingSources, layers: Array<Layer> = [])
    {
        this._tables = tables;
        this._settings = settings;
        this._sources = sources;
        this._layers = layers;
    }

    /**
     *  @internal: this pricing with a layer laid over it (see make.pricing()): a new one, this one
     *  stays as it is. `warn` hears what a record holds that the make database does not.
     */
    _with(layer: PricingLayer, warn: (message: string) => void = () => {}): Pricing
    {
        if (typeof (layer as any)?.toData === 'function')
        {
            const rows = (layer as Table).toData() as Array<Record<string, unknown>>;
            if (rows.length !== 1 || !isRecordRow(rows[0]))
            {
                throw new Error(`make.pricing(): a table is read as one record of $records(), and this one has ${rows.length === 1 ? 'a row that is no record' : `${rows.length} rows`}: `
                    + `narrow it to one, $records('<author>/<dataset>/<owner>'), or give a row`);
            }
            return this._with(rows[0]!, warn);
        }
        if (isRecordRow(layer))
        {
            const t = layer.tables;
            const label = [layer.owner, text(layer.key)].filter(Boolean).join(' ');
            const said = (message: string) => warn(`${label}'s record: ${message}`);
            // each setting on its own: one the make database no longer has is left out
            const settings = (t['settings'] ?? []).filter(row =>
            {
                const one = settingRows([row]);
                if (!Object.keys(one).length) { return false; }
                try { applySettings(this._settings, this._sources, one, label, 'make.pricing()'); return true; }
                catch (e) { said(`${(e as Error).message.replace(/^make\.pricing\(\): /, '')}: left out`); return false; }
            });
            return this._lay({ label, settings: settingRows(settings), phases: t['phases'], operations: t['operations'], products: t['products'] }, true, said);
        }
        if (typeof layer !== 'object' || layer === null) { throw new Error(`make.pricing(): give a record of $records() or an object { settings, phases, operations, products }, not ${String(layer)}`); }
        return this._lay(layer as PricingOverride, false, warn);
    }

    /** Lays an override over this pricing; `lenient` (a record) skips what is not known */
    private _lay(o: PricingOverride, lenient: boolean, warn: (message: string) => void): Pricing
    {
        const known = ['label', 'settings', 'phases', 'operations', 'products'];
        const unknown = Object.keys(o).filter(k => !known.includes(k));
        if (unknown.length) { throw new Error(`make.pricing(): '${unknown.join("', '")}' is not something a pricing has: ${known.join(', ')}`); }
        const label = text(o.label) || `layer ${this._layers.length + 1}`;
        const { settings, sources } = applySettings(this._settings, this._sources, o.settings, label, 'make.pricing()');
        const db = this._tables.db.version;
        const phases = phaseFactors(o.phases);
        const allPhases = new Set([...this._tables.operations.keys()].map(op => this._tables.phase(op).toLowerCase()).filter(Boolean));
        const operations = byId(o.operations, ['operation', 'name'], 'an operations', lenient);
        const products = byId(o.products, ['product', 'product_id'], 'a products', lenient);
        const unknownOf = (ids: Array<string>, what: string, map: Map<string, unknown>) => ids.forEach(id =>
        {
            const message = `'${id}' is no ${what} of make database ${db}`;
            if (!lenient) { throw new Error(`make.pricing(): ${message}`); }
            warn(`${message}: left out`);
            map.delete(id);
        });
        unknownOf([...phases.keys()].filter(p => !allPhases.has(p)), `phase (${[...allPhases].join(', ')})`, phases);
        [...phases.entries()].filter(([, f]) => !(f > 0)).forEach(([phase, f]) =>
        {
            const message = `the factor for ${phase} must be a number above 0, not ${JSON.stringify(f)}`;
            if (!lenient) { throw new Error(`make.pricing(): ${message}`); }
            warn(`${message}: left out`);
            phases.delete(phase);
        });
        unknownOf([...operations.keys()].filter(id => !this._tables.operations.has(id)), 'operation', operations);
        unknownOf([...products.keys()].filter(id => !this._tables.products.has(id)), 'product', products);
        operations.forEach(row =>
        {
            if ('time' in row) { row['time (seconds)'] = row['time']; delete row['time']; }
        });
        return new Pricing(this._tables, settings, sources, [...this._layers, { label, phases, operations, products }]);
    }

    /** The settings it reckons with */
    settings(): MakeSettings
    {
        return this._settings;
    }

    /** Where a setting came from: 'default', 'make db 2026-12-01.3', 'settings' (make.settings()) or an override's label */
    sourceOf(path: string): string
    {
        return this._sources[path] ?? 'default';
    }

    /** The labels of what was laid over the make database, in order */
    labels(): Array<string>
    {
        return this._layers.map(l => l.label);
    }

    /** A product's row with what was laid over it, and who changed it ('catalog' when nobody) */
    product(id: string): { row: Record<string, unknown>, source: string } | null
    {
        const product = this._tables.products.get(id);
        if (!product) { return null; }
        return this._layers.reduce((acc, layer) =>
        {
            const own = layer.products.get(id);
            return own ? { row: { ...acc.row, ...own }, source: layer.label } : acc;
        }, { row: product.row as Record<string, unknown>, source: 'catalog' });
    }

    /** An operation's time (seconds), and who said it: the norm, a phase factor over what came
     *  before, or a layer's own time for it */
    seconds(operation: string): { seconds: number, source: string }
    {
        const phase = this._tables.phase(operation).toLowerCase();
        return this._layers.reduce((acc, layer) =>
        {
            const own = layer.operations.get(operation)?.['time (seconds)'];
            const v = Number(own);
            if (own !== undefined && own !== '' && Number.isFinite(v)) { return { seconds: v, source: layer.label }; }
            const factor = layer.phases.get(phase);
            return factor !== undefined && factor !== 1 ? { seconds: acc.seconds * factor, source: layer.label } : acc;
        }, { seconds: this._tables.seconds(operation), source: 'catalog' });
    }

    /** Waste as a fraction for a form ('beam') */
    waste(form: string): number
    {
        return this._settings.waste[text(form).toLowerCase()] ?? 0;
    }
}

/** Settings from rows `{ setting: 'margins.labor', value: 15 }` (a builder's settings table) */
function settingRows(rows: Array<Record<string, unknown>>): SettingsInput
{
    return rows.reduce<Record<string, any>>((acc, row) =>
    {
        const path = text(row['setting'] ?? row['name'] ?? row['key']);
        if (!path || row['value'] === '' || row['value'] === null || row['value'] === undefined) { return acc; }
        const [group, sub] = path.split('.');
        if (sub) { acc[group!] = { ...(acc[group!] ?? {}), [sub]: row['value'] }; }
        else { acc[group!] = row['value']; }
        return acc;
    }, {}) as SettingsInput;
}
