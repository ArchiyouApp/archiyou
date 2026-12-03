/**
 *  make/pricing/Pricing.ts — what parts cost: the catalog's prices and norm times, the run's
 *  settings, and what is laid over them (a builder's own rate, times and prices).
 *
 *      pricing = make.pricing()                         // the make database + make.settings()
 *          .with({ label: 'vera', settings: { rate: 52 }, operations: { install_wall: { time: 1800 } } })
 *          .with({ products: { 'sls-38x235': { price: 4.10 } } })
 *      house.prices(pricing)                            // every number says where it came from
 *
 *  An override is a part of the make database: its settings, and rows of its operations and
 *  products by id with the columns it changes, as the database names them ('time (seconds)',
 *  'price', 'price per m2'). `time` is short for 'time (seconds)'. What is laid over last wins.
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
    /** By operation id (or rows with `operation` or `name`): `{ time: 1800 }` (seconds) */
    operations?: OverrideRows;
    /** By product id (or rows with `product` or `product_id`): `{ price: 4.10 }`, `{ 'price per m2': 8 }` */
    products?: OverrideRows;
}

interface Layer
{
    label: string;
    operations: Map<string, Record<string, unknown>>;
    products: Map<string, Record<string, unknown>>;
}

const text = (v: unknown): string => String(v ?? '').trim();

/** An override's rows by id; `keys` are the columns that can hold the id */
function byId(rows: OverrideRows | undefined, keys: Array<string>, what: string): Map<string, Record<string, unknown>>
{
    if (!rows) { return new Map(); }
    if (Array.isArray(rows))
    {
        return new Map(rows.map((row, i) =>
        {
            const id = keys.map(k => text(row[k])).find(Boolean);
            if (!id) { throw new Error(`make.pricing().with(): ${what} row ${i + 1} has no ${keys.join(' or ')}`); }
            const rest = Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k) && !['owner', 'key'].includes(k)));
            return [id, rest];
        }));
    }
    return new Map(Object.entries(rows).map(([id, row]) => [text(id), { ...row }]));
}

/** Reads a table of a dataset of records: its rows of every record, with their `owner` and `key` */
export type RecordsReader = (dataset: string, table: string) => Array<Record<string, unknown>>;

export class Pricing
{
    private readonly _tables: MakeTables;
    private readonly _settings: MakeSettings;
    private readonly _sources: SettingSources;
    private readonly _layers: Array<Layer>;
    private readonly _records: RecordsReader | null;

    constructor(tables: MakeTables, settings: MakeSettings, sources: SettingSources, layers: Array<Layer> = [], records: RecordsReader | null = null)
    {
        this._tables = tables;
        this._settings = settings;
        this._sources = sources;
        this._layers = layers;
        this._records = records;
    }

    /**
     *  This pricing with an override laid over it: a new one, this one stays as it is.
     *
     *      make.pricing().with({ label: 'vera', settings: { rate: 52, margins: { labor: 15 } } })
     *      make.pricing().with({ operations: [{ operation: 'install_wall', time: 1800 }] })
     *
     *  @param override - settings, operations and products (see PricingOverride); or a table of
     *    settings rows `{ setting, value }` is read as settings
     */
    with(override: PricingOverride | Table | string, options: { label?: string, owner?: string } = {}): Pricing
    {
        if (typeof override === 'string') { return this._withRecord(override, options); }
        const o: PricingOverride = typeof (override as any)?.toData === 'function' ? { settings: settingRows((override as Table).toData() as Array<Record<string, unknown>>) } : (override as PricingOverride) ?? {};
        const known = ['label', 'settings', 'operations', 'products'];
        const unknown = Object.keys(o).filter(k => !known.includes(k));
        if (unknown.length) { throw new Error(`make.pricing().with(): '${unknown.join("', '")}' is not something a pricing has: ${known.join(', ')}`); }
        const label = text(options.label ?? o.label) || `override ${this._layers.length + 1}`;
        const { settings, sources } = applySettings(this._settings, this._sources, o.settings, label, 'make.pricing().with()');
        const operations = byId(o.operations, ['operation', 'name'], 'an operations');
        const products = byId(o.products, ['product', 'product_id'], 'a products');
        [...operations.keys()].filter(id => !this._tables.operations.has(id))
            .forEach(id => { throw new Error(`make.pricing().with(): '${id}' is no operation of make database ${this._tables.db.version}`); });
        [...products.keys()].filter(id => !this._tables.products.has(id))
            .forEach(id => { throw new Error(`make.pricing().with(): '${id}' is no product of make database ${this._tables.db.version}`); });
        operations.forEach(row =>
        {
            if ('time' in row) { row['time (seconds)'] = row['time']; delete row['time']; }
        });
        return new Pricing(this._tables, settings, sources, [...this._layers, { label, operations, products }], this._records);
    }

    /**
     *  A builder's record laid over this pricing: their tables `settings` (rows `setting`, `value`),
     *  `operations` (`operation`, `time` in seconds) and `products` (`product` and the columns they
     *  change), as they published them with a configurator (a fulfillment of the type Record).
     *
     *      make.pricing().with('archiyou/builders', { owner: 'vera' })
     */
    private _withRecord(dataset: string, options: { label?: string, owner?: string }): Pricing
    {
        if (!this._records) { throw new Error(`make.pricing().with('${dataset}'): records are only read inside a run`); }
        const read = (table: string) => this._records!(dataset, table);
        const [settings, operations, products] = ['settings', 'operations', 'products'].map(read) as [Array<Record<string, unknown>>, Array<Record<string, unknown>>, Array<Record<string, unknown>>];
        const owners = [...new Set([...settings, ...operations, ...products].map(r => text(r['owner']).toLowerCase()).filter(Boolean))];
        const owner = text(options.owner).toLowerCase() || (owners.length === 1 ? owners[0]! : '');
        if (!owner) { throw new Error(`make.pricing().with('${dataset}'): ${owners.length ? `whose? It has records of ${owners.join(', ')}: { owner: '${owners[0]}' }` : 'it has no records you may read'}`); }
        if (!owners.includes(owner)) { throw new Error(`make.pricing().with('${dataset}'): ${owner} published nothing in it${owners.length ? `; it has records of ${owners.join(', ')}` : ''}`); }
        const own = (rows: Array<Record<string, unknown>>) => rows.filter(r => text(r['owner']).toLowerCase() === owner);
        return this.with({ label: options.label ?? owner, settings: settingRows(own(settings)), operations: own(operations), products: own(products) });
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

    /** An operation's norm time (seconds), and who said it */
    seconds(operation: string): { seconds: number, source: string }
    {
        return this._layers.reduce((acc, layer) =>
        {
            const v = Number(layer.operations.get(operation)?.['time (seconds)']);
            return Number.isFinite(v) && layer.operations.get(operation)?.['time (seconds)'] !== undefined ? { seconds: v, source: layer.label } : acc;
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
        if (!path) { return acc; }
        const [group, sub] = path.split('.');
        if (sub) { acc[group!] = { ...(acc[group!] ?? {}), [sub]: row['value'] }; }
        else { acc[group!] = row['value']; }
        return acc;
    }, {}) as SettingsInput;
}
