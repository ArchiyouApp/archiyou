/**
 *  make/parts/PartManager.ts — the parts of a model or a component, and what they come to.
 *
 *  A part is a row: a shape with its product, material and quantities, or something a script
 *  added without a shape (make.add()). The make database says the rest: which work a product
 *  takes (its recipe), how long that takes, what a material weighs.
 *
 *      house = make.parts()                       // every shape of the scene, and what was added
 *      walls = make.parts(southWall, northWall)   // parts of parts: grouped by their names
 *
 *      house.parts()  house.materials()  house.products()  house.operations()   // tables
 *      house.weight() house.volume() house.hours() house.gwp() house.rc()      // numbers
 *      house.where({ material: 'woodfiber' }).volume()
 *      house.by('group').products()               // per group: walls/southWall, roof, ...
 *      house.cuts()   house.order()               // what to saw and to buy
 *      house.list()                               // the part list: lettered, the letters on the parts
 *      house.check()                              // what it could not reckon with, and why
 *
 *  A part manager is named after the variable it is assigned to (`southWall = make.parts(...)`),
 *  as shapes are. Combined into another (`walls = make.parts(southWall, northWall)`), its parts
 *  are in the group of its name: a stud of the south wall is in 'walls/southWall' of the house.
 *  Shapes are in the groups of their layers and collection groups.
 *
 *  Each view is a table of the run, shown in the data panel and printed with `.print()`:
 *  'southWall products'. Asking again replaces it.
 */

import type { Table } from '../../calc/Table';
import { clean } from '../../calc/formula';
import { cutPlan, orderOf, noQuantities, DEFAULT_KERF, type OrderLine } from './order';
import { collectRows, type CollectContext, type PartEntry } from './collect';
import type { MakeTables } from './tables';
import { isSundry, productLabel, productShort, type Product } from '../catalog/products';
import type { MakeExtras } from '../Make';
import type { LiveRow, PartDimension, PartIssue, PartQuantities, PartRow, PartsData } from './types';
import type { Pricing } from '../pricing/Pricing';
import { OutputTranslator } from '../../i18n/output';
import { materialPrice } from './recipes';
import { shapeMeasures, type ComponentData, type ComponentMeasures, type ComponentUnit } from './component';
import { labelForIndex, measurePart } from '../../modeler/parts';
import { collapseSingles, sizesText, COLLAPSE_LIMIT, type ListPart } from './collapse';

export interface PartsContext
{
    tables: MakeTables;
    /** The run's modules (calc for tables, materials for CO2 and Rc), or null */
    modules: (() => any) | null;
    issue: (issue: PartIssue) => void;
    /** The run's pricing: the make database and make.settings() */
    pricing: () => Pricing;
    /** The words tables show, in the user's language; absent: as written */
    translator?: () => OutputTranslator;
}

export interface PartsOptions
{
    /** Include hidden shapes. Default false: a hidden shape is not part of what is built. */
    hidden?: boolean;
    /** The width of a saw cut (mm), for cuts() and order(). Default 4. */
    kerf?: number;
}

/** What a component's parts are for: what it is and the element they make */
export interface PartsComponent
{
    component: string;
    preset: string | null;
    label: string;
    variantOf: string;
    unit: ComponentUnit;
    /** The element its parts make, in m, m2, m3 */
    measures: ComponentMeasures;
    /** Where the parts came from: published with a version, or made by running the component */
    source: 'published' | 'run';
}

/** How much of a component parts make, in its unit: 62 m2 of wall, 3 pcs of a door */
export interface PartsQuantity
{
    value: number;
    unit: ComponentUnit;
}

/** The whole a component is scaled to, beyond the measure it is scaled by (scaleToArea(),
 *  scaleToLength(), scaleToVolume()): its sides, so parts that grow with one side (studs with the
 *  length of a wall, their own length with its height) grow right. Totals of the whole: the length
 *  of all walls together, their height. */
export interface ComponentSides
{
    length?: number;
    height?: number;
    thickness?: number;
}

const UNIT_KEY: Record<ComponentUnit, keyof ComponentMeasures> = { pcs: 'pcs', m: 'length', m2: 'area', m3: 'volume' };
const SIDE_KEYS = ['length', 'height', 'thickness'];

/** What a filter of where() can say per column: the value, one of several, a pattern or a test */
export type PartMatch = string | number | RegExp | Array<string> | ((value: any, row: PartRow) => boolean);

/** An operation a part takes: from its product's recipe, or added as work */
export interface PartWork
{
    operation: string;
    phase: string;
    /** Units of work, in the operation's work unit */
    amount: number;
    /** Paid hours: the norm time x the labour factor */
    hours: number;
    /** Where it came from: the recipe ('recipes/SLS'), or 'added' */
    source: string;
    /** Who gave its norm time: 'catalog', or an override of the pricing */
    timeSource: string;
}

/** What parts cost, by a pricing (see PartManager.cost()). Money in the settings' currency. */
export interface PartCosts
{
    currency: string;
    /** Material with its waste, excl. margins */
    material: number;
    /** Labour, excl. margins */
    labor: number;
    /** Paid hours */
    hours: number;
    /** Material and labour by phase, excl. margins */
    phases: Record<string, number>;
    /** What the margins add */
    margins: number;
    /** Material and labour with their margins: what the line prices add up to */
    subtotal: number;
    /** Each a % of the subtotal */
    surcharges: Record<string, number>;
    excl_vat: number;
    vat: number;
    total: number;
}

/** A line of prices(): a product, or an operation */
interface PriceLine
{
    keys: Record<string, string>;
    kind: 'product' | 'operation';
    id: string;
    phase: string;
    quantity: number;
    unit: string;
    hours: number;
    /** excl. margins */
    cost: number;
    /** incl. margins */
    price: number;
    sources: Set<string>;
}

const PHASES = ['onsite', 'preparation', 'assembly', 'installation', 'finishing'];

/** How offer() lays out the offer */
export interface OfferOptions
{
    /** The labour per phase of its work instead of one column. Default false */
    phases?: boolean;
    /** The prices: default the run's, the make database and make.settings() */
    pricing?: Pricing;
    /** An area (m2), the floor area of a house: the price per m2 under the total */
    area?: number;
}

/** A pricing (make.pricing()), not the options of offer() */
function isPricing(value: unknown): value is Pricing
{
    return !!value && typeof (value as any).settings === 'function';
}
const QUANTITY_KEYS = ['pcs', 'length', 'area', 'volume', 'cut_length'] as const;
const text = (v: unknown): string => String(v ?? '').trim();
const r = (v: number, d = 2): number => Math.round(v * 10 ** d) / 10 ** d;
const sum = (values: Array<number>): number => values.reduce((a, b) => a + b, 0);

/** A name as words: 'southWall' → 'South wall', 'timber_frame_wall' → 'Timber frame wall' */
export function words(name: string): string
{
    const spaced = text(name).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase();
    return spaced ? spaced[0]!.toUpperCase() + spaced.slice(1) : '';
}

export class PartManager
{
    /** How the Runner and make.parts() know one */
    readonly isPartManager = true;

    private readonly _ctx: PartsContext;
    private readonly _options: PartsOptions;
    private _name: string | null = null;
    /** Its own rows (from shapes, or read back); null when it is made of others */
    private readonly _own: Array<LiveRow> | null;
    private readonly _childList: Array<PartManager>;
    /** Parts that are one of several alternatives (make.alternatives()): the chosen one is its parts */
    private _alternatives: { labels: Array<string>, managers: Array<PartManager>, chosen: number } | null = null;
    /** A view of another: where() and by() */
    private readonly _parent: PartManager | null;
    private readonly _filter: ((row: LiveRow) => boolean) | null;
    private readonly _by: { dims: Array<PartDimension>, depth: number } | null;
    private _tags: Record<string, string> = {};
    private readonly _issues: Array<PartIssue>;
    private readonly _loose: Array<any>;
    /** Of a component's parts: what it is and the element they make */
    private _component: PartsComponent | null = null;
    /** Scaled from a component's element (scaleToArea(), times(), shape.component()): no real lengths to saw */
    private _scaled: string | null = null;
    /** Scaled: the whole it was scaled to, in the component's unit */
    private _quantity: PartsQuantity | null = null;

    private constructor(ctx: PartsContext, options: PartsOptions, own: Array<LiveRow> | null, children: Array<PartManager>,
        parent: PartManager | null = null, filter: PartManager['_filter'] = null, by: PartManager['_by'] = null,
        issues: Array<PartIssue> = [], loose: Array<any> = [])
    {
        this._ctx = ctx;
        this._options = options;
        this._own = own;
        this._childList = children;
        this._parent = parent;
        this._filter = filter;
        this._by = by;
        this._issues = issues;
        this._loose = loose;
    }

    /** The part managers it is made of; of alternatives the chosen one */
    private get _children(): Array<PartManager>
    {
        return this._alternatives ? [this._alternatives.managers[this._alternatives.chosen]!] : this._childList;
    }

    /** Parts that are one of several alternatives, by label: the chosen one (default the first) is
     *  its parts (make.alternatives()) */
    static fromAlternatives(ctx: PartsContext, alternatives: Array<[string, PartManager]>, chosen: number, options: PartsOptions = {}): PartManager
    {
        const pm = new PartManager(ctx, options, null, []);
        pm._alternatives = { labels: alternatives.map(([label]) => label), managers: alternatives.map(([, m]) => m), chosen };
        return pm;
    }

    /** The parts of shapes, collections and scene nodes, with what their scripts added */
    static fromShapes(ctx: PartsContext, sources: Array<any>, own: MakeExtras | null, options: PartsOptions = {}): PartManager
    {
        const issues: Array<PartIssue> = [];
        const report = (issue: PartIssue) => { issues.push(issue); ctx.issue(issue); };
        const collectContext: CollectContext = { tables: ctx.tables, issue: report, own, hidden: options.hidden };
        const { rows, loose } = collectRows(sources, collectContext);
        return new PartManager(ctx, options, rows, [], null, null, null, issues, loose);
    }

    /** Parts given as rows: products and work with their quantities (make.parts([...])) */
    static fromEntries(ctx: PartsContext, entries: Array<PartEntry>, options: PartsOptions = {}): PartManager
    {
        const issues: Array<PartIssue> = [];
        const report = (issue: PartIssue) => { issues.push(issue); ctx.issue(issue); };
        const { rows } = collectRows([], { tables: ctx.tables, issue: report, own: null }, entries);
        return new PartManager(ctx, options, rows, [], null, null, null, issues);
    }

    /** Parts of parts: each in the group of its name */
    static combine(ctx: PartsContext, managers: Array<PartManager>, options: PartsOptions = {}): PartManager
    {
        return new PartManager(ctx, options, null, managers);
    }

    /** Parts as toJSON() gave them: a published component's */
    static fromJSON(ctx: PartsContext, data: PartsData, options: PartsOptions = {}): PartManager
    {
        if (data?.format !== 1 || !Array.isArray(data.rows)) { throw new Error('PartManager.fromJSON(): not parts of format 1'); }
        const issues: Array<PartIssue> = data.makeDb && data.makeDb !== ctx.tables.db.version
            ? [{ level: 'warning', where: 'parts', name: data.name ?? '', message: `these parts were made with make database ${data.makeDb}; they are reckoned with ${ctx.tables.db.version}` }]
            : [];
        const pm = new PartManager(ctx, options, data.rows.map(row => ({ ...row, group: [...row.group], tags: { ...row.tags } })), [], null, null, null, issues);
        pm._name = data.name;
        return pm;
    }

    /** A component's parts, as it published them for a preset (make.componentData()) */
    static fromComponent(ctx: PartsContext, data: ComponentData, source: PartsComponent['source'], options: PartsOptions = {}): PartManager
    {
        const pm = PartManager.fromJSON(ctx, { ...data.parts, name: null }, options);
        pm._component = { component: data.component ?? '', preset: data.preset, label: data.label, variantOf: data.variantOf, unit: data.unit, measures: data.measures, source };
        return pm;
    }

    //// COMPONENTS ////

    /** What these are the parts of, when they are a component's: its id, preset, label, unit and
     *  the element they make (its measures in m, m2, m3); null for the parts of a model */
    info(): PartsComponent | null
    {
        return this._component ? { ...this._component, measures: { ...this._component.measures } } : (this._parent?.info() ?? null);
    }

    /**
     *  How much of the component these parts make, in its unit: 62 m2 after scaleToArea(62), 3 pcs
     *  after times(3), one element as the component was made. Parts combined (make.parts(a, b))
     *  add theirs up when they have one unit. Null when it is not known: the parts of a model,
     *  parts given as rows, or combined parts of different units.
     *
     *      walls = $component('timberwall').parts().scaleToArea(98.5)
     *      walls.quantity()        // { value: 98.5, unit: 'm2' }
     */
    quantity(): PartsQuantity | null
    {
        if (this._quantity) { return { ...this._quantity }; }
        if (this._component)
        {
            const m = this._component.measures;
            return { value: this._component.unit === 'pcs' ? (m.pcs || 1) : m[UNIT_KEY[this._component.unit]], unit: this._component.unit };
        }
        if (this._parent) { return this._parent.quantity(); }
        if (this._own || !this._children.length) { return null; }
        const all = this._children.map(child => child.quantity());
        if (all.some(q => !q) || new Set(all.map(q => q!.unit)).size !== 1) { return null; }
        return { value: sum(all.map(q => q!.value)), unit: all[0]!.unit };
    }

    /**
     *  @internal The component scaled to shapes, for make.parts() of a shape that stands for a
     *  component (shape.component()): each shape as scaleToArea() (scaleToLength(), scaleToVolume()
     *  for a component in m, m3) with the shape's own measures and sides, so a shape and the
     *  numbers of its size give the same parts. A component counted in pieces is one per shape.
     */
    _fitShapes(shapes: any): PartManager
    {
        const info = this._needComponent('component');
        const list = toList(shapes);
        const key = UNIT_KEY[info.unit];
        const targets = list.map(shape =>
        {
            const m = shapeMeasures(shape);
            if (!m) { throw new Error(`${this._where('component')}: '${nameOfShape(shape)}' is no solid to fit the component to`); }
            if (key === 'pcs') { return { measures: m as Partial<ComponentMeasures>, elements: 1 }; }
            const sides = Object.fromEntries((['length', 'height', 'thickness'] as const).filter(k => k !== key).map(k => [k, m[k]]));
            return this._wholeOf(key as 'area' | 'length' | 'volume', m[key], sides, 'component');
        });
        if (!targets.length) { throw new Error(`${this._where('component')}: give the shapes the component stands for`); }
        return this._scale(targets, `scaled to ${list.length} shape(s)`);
    }

    /**
     *  The component scaled to an area (m2): its parts in proportion, as so many elements of the size
     *  it was made at, side by side. Work done once per element (handling, installing a wall as a
     *  whole) grows with them too. Give the sides of the whole when they differ from the
     *  component's, so studs grow with the length and their own length with the height:
     *
     *      roof = $component('ur_roof').parts().scaleToArea(62)
     *      walls = $component('timberwall').parts().scaleToArea(98.5, { length: 36.4, height: 2.7 })
     *
     *  For elements of their own sizes, mark the shapes they are as the component
     *  (shape.component($component(...))) and make.parts() brings its parts, scaled to each; for
     *  whole elements as they were made, times().
     */
    scaleToArea(area: number, sides: ComponentSides = {}): PartManager
    {
        return this._scaleTo('area', area, sides, 'scaleToArea');
    }

    /** The component scaled to a length (m), in proportion: see scaleToArea() */
    scaleToLength(length: number, sides: Omit<ComponentSides, 'length'> = {}): PartManager
    {
        return this._scaleTo('length', length, sides, 'scaleToLength');
    }

    /** The component scaled to a volume (m3), in proportion: see scaleToArea() */
    scaleToVolume(volume: number, sides: ComponentSides = {}): PartManager
    {
        return this._scaleTo('volume', volume, sides, 'scaleToVolume');
    }

    /** The whole of `value` (in m, m2, m3), its sides filled in from the component's: a strip of
     *  elements of the component's height and thickness, side by side along its length */
    private _scaleTo(key: 'area' | 'length' | 'volume', value: number, sides: ComponentSides, method: string): PartManager
    {
        const units: Record<string, string> = { area: 'm2', length: 'm', volume: 'm3' };
        return this._scale([this._wholeOf(key, value, sides, method)], `scaled to ${round(value)} ${units[key]}`);
    }

    /** What _scaleTo() scales to: the measures of the whole and how many elements it is */
    private _wholeOf(key: 'area' | 'length' | 'volume', value: number, sides: ComponentSides, method: string): { measures: ComponentMeasures, elements: number }
    {
        const info = this._needComponent(method);
        const ref = info.measures;
        if (!(typeof value === 'number' && Number.isFinite(value) && value > 0)) { throw new Error(`${this._where(method)}: give a size above 0, not ${value}`); }
        if (!(ref[key] > 0)) { throw new Error(`${this._where(method)}: ${info.component} has no ${key} of its own to scale from (its element: ${JSON.stringify(ref)})`); }
        const unknown = Object.keys(sides ?? {}).filter(k => !SIDE_KEYS.includes(k) || k === key);
        if (unknown.length) { throw new Error(`${this._where(method)}: '${unknown.join("', '")}' is no side to give here; give ${SIDE_KEYS.filter(k => k !== key).join(', ')}`); }
        const given = (k: keyof ComponentSides): number | undefined => (Number(sides?.[k]) > 0 ? Number(sides[k]) : undefined);
        const thickness = given('thickness') ?? ref.thickness;
        const area = key === 'area' ? value : key === 'volume' && thickness > 0 ? value / thickness : undefined;
        let length = key === 'length' ? value : given('length');
        let height = given('height');
        if (area !== undefined && length === undefined) { height = height ?? ref.height; length = height > 0 ? area / height : ref.length * value / ref[key]; }
        else if (area !== undefined && height === undefined) { height = area / length!; }
        height = height ?? ref.height;
        length = length ?? ref.length;
        const measures: ComponentMeasures = {
            length, height, thickness,
            area: key === 'area' ? value : length * height,
            volume: key === 'volume' ? value : (key === 'area' ? value : length * height) * thickness,
            pcs: 0,
        };
        // as many elements as fit along the length; without one, in proportion to what is scaled
        const elements = ref.length > 0 ? measures.length / ref.length : value / ref[key];
        measures.pcs = elements * (ref.pcs || 1);
        return { measures, elements };
    }

    /** `n` elements of the component as it was made: its parts n times */
    times(n: number): PartManager
    {
        const info = this._needComponent('times');
        if (!Number.isInteger(n) || n < 1) { throw new Error(`${this._where('times')}: give how many whole elements, 1 or more, not ${n}`); }
        return this._scale(Array.from({ length: n }, () => ({ measures: { ...info.measures }, elements: 1 })), `${n} x`);
    }

    /** The parts scaled for each target (an element of its measures, or `elements` of them) */
    private _scale(targets: Array<{ measures: Partial<ComponentMeasures>, elements: number }>, how: string): PartManager
    {
        const info = this._needComponent('scale');
        const ref = info.measures;
        const unitKey = UNIT_KEY[info.unit];
        const notes = new Set<string>();
        const rows = this.rows().flatMap(row => targets.map(t =>
        {
            const ratio = (key: keyof ComponentMeasures): number | undefined =>
                (t.measures[key] !== undefined && ref[key] > 0) ? Number(t.measures[key]) / ref[key] : undefined;
            const byUnit = ratio(unitKey) ?? (info.unit === 'pcs' ? t.elements : 1);
            const by = (key: keyof ComponentMeasures): number =>
            {
                const v = ratio(key);
                if (v === undefined) { notes.add(key); return byUnit; }
                return v;
            };
            const count = row.per === 'element' ? t.elements : row.per === 'unit' ? byUnit : by(row.per as keyof ComponentMeasures);
            // a beam's own length grows with the side of the element it runs along
            const linear = this._ctx.tables.products.get(row.product)?.measure === 'linear';
            const along = row.along as keyof ComponentMeasures | '' | undefined;
            // (elements lie side by side along the length: one element's length is the length over their number)
            const size = linear && along && along !== row.per && ['length', 'height', 'element'].includes(row.per)
                ? (ratio(along) ?? 1) / (row.per === 'element' && along === 'length' ? t.elements : 1) : 1;
            const q = row.quantities;
            const { shape: _shape, ...rest } = row as LiveRow;
            return {
                ...rest,
                volume: row.volume * count * size,
                quantities: { pcs: q.pcs * count, length: q.length * count * size, area: q.area * count, volume: q.volume * count * size, cut_length: q.cut_length * count },
            } as LiveRow;
        }));
        const issues: Array<PartIssue> = [...notes].map(key => ({ level: 'warning' as const, where: this._where('amount'), name: key,
            message: `parts that grow with the ${key} of the element were scaled by its ${unitKey} instead: give the ${key} too for them` }));
        issues.forEach(i => this._ctx.issue(i));
        const pm = new PartManager(this._ctx, this._options, rows, [], null, null, null, issues);
        pm._component = { ...info };
        pm._scaled = how;
        // the whole: the measure it was scaled by of each target, or of the elements it is
        pm._quantity = { unit: info.unit, value: sum(targets.map(t => info.unit === 'pcs' ? t.elements
            : t.measures[unitKey] !== undefined ? Number(t.measures[unitKey]) : ref[unitKey] * t.elements)) };
        return pm;
    }

    private _needComponent(method: string): PartsComponent
    {
        const info = this.info();
        if (!info) { throw new Error(`${this._where(method)}: these are no component's parts: take them with $component('...').parts()`); }
        return info;
    }

    private _where(method: string): string
    {
        const info = this._component ?? this._parent?.info();
        return `${info?.component || this._name || 'parts'}.${method}()`;
    }

    //// NAME ////

    /**
     *  Its name: the variable it was first assigned to, unless one was given. A combined part
     *  manager puts its parts in the group of this name.
     *
     *      wall = make.parts(frame).name('South wall')
     */
    name(): string | null;
    name(name: string): this;
    name(name?: string): string | null | this
    {
        if (name === undefined) { return this._name; }
        this._name = text(name) || null;
        return this;
    }

    /** Its name as words, for tables and offers: 'southWall' → 'South wall' */
    label(): string
    {
        return words(this._name ?? this._parent?.label() ?? 'parts');
    }

    //// ROWS ////

    /** The parts, each a row (see PartRow) */
    rows(): Array<LiveRow>
    {
        const own = this._own
            ?? (this._parent ? this._parent.rows()
                : this._alternatives ? this._children[0]!.rows()
                : this._children.flatMap(child =>
                {
                    const prefix = child._name ?? child._onlyComponent();
                    return child.rows().map(row => (prefix ? { ...row, group: [prefix, ...row.group] } : row));
                }));
        const tagged = Object.keys(this._tags).length ? own.map(row => ({ ...row, tags: { ...row.tags, ...this._tags } })) : own;
        return this._filter ? tagged.filter(this._filter) : tagged;
    }

    /**
     *  Only the parts that match: per column a value, one of several values, a pattern or a test.
     *  A group or layer matches itself and what is in it.
     *
     *      house.where({ material: 'woodfiber' })
     *      house.where({ group: 'walls' })            // walls/southWall, walls/northWall, ...
     *      house.where({ form: ['board', 'batt'] })
     *      house.where(row => row.volume > 0.01)
     */
    where(filter: Record<string, PartMatch> | ((row: PartRow) => boolean)): PartManager
    {
        const test = typeof filter === 'function' ? filter
            : (row: LiveRow) => Object.entries(filter).every(([dim, want]) => matches(row, dim, want));
        return new PartManager(this._ctx, this._options, null, [], this, test as (row: LiveRow) => boolean, this._by);
    }

    /** Only the parts of a component: `house.component('timber_frame_wall_esb')` */
    component(id: string): PartManager
    {
        return this.where({ component: id });
    }

    /** Only the parts in a layer and the layers in it: `house.layer('walls')` */
    layer(path: string): PartManager
    {
        return this.where({ layer: path });
    }

    /** Give its parts a dimension of their own, to filter and group by: `stage2.tag('phase', 'stage 2')` */
    tag(dimension: string, value: string): this
    {
        this._tags = { ...this._tags, [text(dimension)]: text(value) };
        return this;
    }

    //// ALTERNATIVES ////

    /**
     *  The alternatives these parts are one of (make.alternatives()): their labels and the
     *  chosen one, whose parts these are; null when they are no alternatives.
     *
     *      foundation.alternatives()      // { labels: ['Ground screws', 'Concrete slab'], chosen: 'Ground screws' }
     */
    alternatives(): { labels: Array<string>, chosen: string } | null
    {
        const own = this._alternatives;
        if (own) { return { labels: [...own.labels], chosen: own.labels[own.chosen]! }; }
        return this._parent ? this._parent.alternatives() : null;
    }

    /**
     *  Choose another of the alternatives (make.alternatives()), by label or number (from 0):
     *  from then on these are its parts, in every view, cost() and offer().
     *
     *      foundation.choose('Concrete slab')
     */
    choose(alternative: string | number): this
    {
        const own = this._alternatives;
        if (!own) { throw new Error(`parts.choose(): ${this._name ? `'${this._name}' is` : 'these parts are'} no alternatives. Make them with make.alternatives({ label: parts, ... })`); }
        const index = typeof alternative === 'number' ? alternative : own.labels.indexOf(text(alternative));
        if (!(Number.isInteger(index) && index >= 0 && index < own.managers.length))
        {
            throw new Error(`parts.choose(): no alternative ${JSON.stringify(alternative)}. There are: ${own.labels.join(', ')}`);
        }
        own.chosen = index;
        return this;
    }

    /** The alternatives inside a group (its path, from the parts this view is of), each once */
    private _alternativesIn(path: string): Array<PartManager>
    {
        const inside = (node: PartManager): Array<PartManager> => node._alternatives ? [node] : node._childList.flatMap(inside);
        const node = this._groupParts(path);
        return node ? inside(node) : [];
    }

    /**
     *  The views per group of a dimension, with a subtotal per group: group (the names it was
     *  combined from, its layers), layer, component, material, product, operation, form, name, or
     *  a tag. A group path is cut at `depth` (default 1: 'walls', not 'walls/southWall').
     *
     *      house.by('group').products()
     *      house.by('group', { depth: 2 }).operations()
     */
    by(dimension: PartDimension, options: { depth?: number } = {}): PartManager
    {
        return new PartManager(this._ctx, this._options, null, [], this, null, { dims: [dimension], depth: Math.max(1, options.depth ?? 1) });
    }

    //// VIEWS ////

    /** The parts, a row each: where they are, what they are, their size and quantities */
    parts(): Table
    {
        const rows = this._grouped(this.rows(), row => this._keys(row)).map(row => ({
            ...this._keys(row),
            group: row.group.join('/'), name: row.name, product: row.product || row.operation, material: row.material, form: row.form,
            size: row.size ? [row.size.thickness, row.size.width, row.size.length].map(v => Math.round(v)).join(' x ') : '',
            pcs: r(row.quantities.pcs, 3), m: r(row.quantities.length, 3), m2: r(row.quantities.area, 3), m3: r(row.quantities.volume, 4),
            per: row.per, component: row.component,
        }));
        return this._shown(this._table('parts', rows, [...this._keyColumns(), 'group', 'name', 'product', 'material', 'form', 'size', 'pcs', 'm', 'm2', 'm3', 'per', 'component']));
    }

    /**
     *  The part list: one row per distinct part, lettered A, B, C, ..., with the letters on the
     *  parts themselves. Shapes of the same product and size are one part; shapes without a
     *  product are listed too. What was added as a product (screws, tape: make.add(),
     *  make.fasten()) follows without a letter; work is not listed.
     *
     *      frame = make.parts(wall, sheathing, lining)
     *      frame.list()                                   // table 'frame list', the letters on the parts
     *      docs.create('plan')...table('frame list')      // the list on a page; drawings show the letters
     *
     *  A letter is a label on one of the part's pieces: a filled circle with the letter, which
     *  the viewer shows and a drawing of the shapes carries over (elevation(), iso()). One per
     *  part, spread over the model so they do not crowd; `each: true` labels every piece.
     *  Asking again replaces the letters.
     *
     *  @param options - `labels: false` makes only the table; `each`: a letter on every piece;
     *    `numbers`: 1, 2, 3 instead of A, B, C
     */
    list(options: PartListOptions = {}): Table
    {
        const pieces = this._pieces();
        const scheme = options.numbers ? 'numeric' : 'alpha';
        // many sizes of one piece each (insulation between studs, studs under a gable): one line
        const parts = collapseSingles(this._grouped([...pieces.reduce((acc, piece) =>
        {
            const key = `${Object.values(piece.keys).join('|')}|${piece.product}|${piece.size.join('x')}`;
            const part = acc.get(key) ?? { keys: piece.keys, product: piece.product, size: piece.size, names: [] as Array<string>, shapes: [] as Array<any> };
            part.names.push(piece.name);
            part.shapes.push(piece.shape);
            return acc.set(key, part);
        }, new Map<string, ListPart>()).values()], p => p.keys), p => partName(p.names), options.collapse ?? COLLAPSE_LIMIT)
            .map((p, i) => ({ ...p, letter: labelForIndex(i, scheme) }));

        if (options.labels !== false) { labelParts(parts, options.each === true); }

        const t = this._t();
        const description = (id: string) => { const product = this._ctx.tables.products.get(id); return product ? productLabel(product, this._productType) : id; };
        const rows = [
            ...parts.map(p => ({
                ...p.keys, label: p.letter, part: t.text(partName(p.names)), product: p.product ? description(p.product) : '',
                size: p.sizes ? sizesText(p.sizes) : p.size.join(' × '), qty: p.shapes.length,
            })),
            ...this._addedProducts().map(a => ({
                ...a.keys, label: '', part: (a.label ? t.text(words(a.label)) : '') || description(a.product), product: a.label ? description(a.product) : '',
                size: '', qty: a.qty,
            })),
        ];
        const pieceCount = parts.reduce((n, p) => n + p.shapes.length, 0);
        const table = this._table('list', rows, [...this._keyColumns(), 'label', 'part', 'product', 'size', 'qty']);
        return this._shown(table.style({
            columns: {
                label: { badge: true, label: '' }, part: { under: 'product', bold: true, wrap: true }, // its names on more lines when one line a row (compact)
                // small, and a collapsed line with all its sizes on as many lines as they need
                size: { label: 'Size', small: true, wrap: true }, qty: { label: 'Qty', align: 'right' },
                // in a column of its own (compact), the product's description breaks between its words
                product: { wrap: 'words' },
            },
            caption: `${parts.length} ${t.word(parts.length === 1 ? 'part' : 'parts')}, ${pieceCount} ${t.word(pieceCount === 1 ? 'piece' : 'pieces')}`,
        }));
    }

    /** The pieces of a part list: the shapes with a size, and (unfiltered) the shapes without a product */
    private _pieces(): Array<{ keys: Record<string, string>, shape: any, product: string, size: Array<number>, name: string }>
    {
        const sized = (t: number, w: number, l: number) => [t, w, l].map(v => Math.round(v));
        const withProduct = this.rows().filter(row => row.kind === 'part' && row.size && row.shape)
            .map(row => ({ keys: this._keys(row), shape: row.shape, product: row.product, size: sized(row.size!.thickness, row.size!.width, row.size!.length),
                // a shape without a name of its own is called after where it is ('frame')
                name: /^shape(\[\d+\])?$/i.test(row.name) ? (row.group[row.group.length - 1] ?? row.name) : row.name }));
        const loose = (this._filter ? [] : this.loose()).flatMap(shape =>
        {
            const m = measurePart(shape);
            return m ? [{ keys: {} as Record<string, string>, shape, product: '', size: sized(m.thickness, m.width, m.length), name: nameOfShape(shape) }] : [];
        });
        return [...withProduct, ...loose];
    }

    /** What was added as a product (make.add(), the screws of make.fasten()), per product and label */
    private _addedProducts(): Array<{ keys: Record<string, string>, product: string, label: string, qty: string }>
    {
        const lines = this.rows().filter(row => row.kind === 'added' && row.product && !row.operation).reduce((acc, row) =>
        {
            const keys = this._keys(row);
            const key = `${Object.values(keys).join('|')}|${row.product}|${row.label}`;
            const line = acc.get(key) ?? { keys, product: row.product, label: row.label, q: noQuantities() };
            QUANTITY_KEYS.forEach(k => { line.q[k] += row.quantities[k]; });
            return acc.set(key, line);
        }, new Map<string, { keys: Record<string, string>, product: string, label: string, q: PartQuantities }>());
        return this._grouped([...lines.values()], l => l.keys).map(l => ({
            keys: l.keys, product: l.product, label: l.label,
            qty: l.q.pcs > 0 ? `${r(l.q.pcs, 1)} pcs` : l.q.length > 0 ? `${r(l.q.length, 1)} m` : l.q.area > 0 ? `${r(l.q.area, 2)} m2` : `${r(l.q.volume, 3)} m3`,
        }));
    }

    /** Per material: how many parts, their volume and weight */
    materials(): Table
    {
        const lines = this._aggregate(row => row.material, (row, line: { parts: number, volume: number, weight: number }) =>
        {
            line.parts += row.kind === 'part' ? 1 : 0;
            line.volume += row.volume;
            line.weight += this._weightOf(row);
        }, () => ({ parts: 0, volume: 0, weight: 0 }), row => !!row.material);
        const rows = lines.map(l => ({ ...l.keys, material: l.id, parts: l.value.parts, 'm3': r(l.value.volume, 4), 'weight (kg)': r(l.value.weight, 1) }));
        return this._shown(this._table('materials', rows, [...this._keyColumns(), 'material', 'parts', 'm3', 'weight (kg)'], ['m3', 'weight (kg)']));
    }

    /** Per product: its quantities, net, the waste on them and the weight */
    products(): Table
    {
        const lines = this._aggregate(row => row.product, (row, line: { q: PartQuantities, weight: number, labels: Set<string> }) =>
        {
            QUANTITY_KEYS.forEach(k => { line.q[k] += row.quantities[k]; });
            line.weight += this._weightOf(row);
            const label = row.label || row.group[row.group.length - 1] || '';
            if (label) { line.labels.add(label); }
        }, () => ({ q: noQuantities(), weight: 0, labels: new Set<string>() }), row => !!row.product);
        const rows = lines.map(l =>
        {
            const product = this._ctx.tables.products.get(l.id);
            const waste = this._wasteOf(l.rows[0]!, product, this._ctx.pricing());
            return {
                ...l.keys, product: l.id, description: product ? productLabel(product, this._productType) : '', form: product?.form ?? '',
                pcs: r(l.value.q.pcs, 3), m: r(l.value.q.length, 3), m2: r(l.value.q.area, 3), m3: r(l.value.q.volume, 4), 'cut m': r(l.value.q.cut_length, 3),
                waste: r(waste, 3), 'weight (kg)': r(l.value.weight, 1), for: [...l.value.labels].join(', '),
            };
        });
        return this._shown(this._table('products', rows, [...this._keyColumns(), 'product', 'description', 'form', 'pcs', 'm', 'm2', 'm3', 'cut m', 'waste', 'weight (kg)', 'for'], ['m3', 'weight (kg)']));
    }

    /** Per operation: the work the products' recipes give and the work that was added, its amount
     *  in its work unit and the hours it takes (the norm x the labour factor) */
    operations(): Table
    {
        const pricing = this._ctx.pricing();
        const work = this.rows().flatMap(row => this._work(row, pricing).map(w => ({ row, w })));
        const keyed = new Map<string, { keys: Record<string, string>, operation: string, phase: string, amount: number, hours: number, sources: Set<string> }>();
        work.forEach(({ row, w }) =>
        {
            const keys = this._keys(row);
            const id = `${Object.values(keys).join('|')}|${w.operation}`;
            const line = keyed.get(id) ?? { keys, operation: w.operation, phase: w.phase, amount: 0, hours: 0, sources: new Set<string>() };
            line.amount += w.amount;
            line.hours += w.hours;
            line.sources.add(w.source);
            keyed.set(id, line);
        });
        const order = (phase: string) => { const i = PHASES.indexOf(phase); return i < 0 ? PHASES.length : i; };
        const sorted = [...keyed.values()].map((l, i) => ({ l, i })).sort((a, b) => order(a.l.phase) - order(b.l.phase) || a.i - b.i).map(({ l }) => l);
        const rows = this._grouped(sorted, l => l.keys)
            .map(l => ({
                ...l.keys, operation: l.operation, phase: this._t().word(l.phase), unit: text(this._ctx.tables.operations.get(l.operation)?.['work unit']),
                amount: r(l.amount, 3), hours: r(l.hours, 2), from: [...l.sources].join(', '),
            }));
        return this._shown(this._table('operations', rows, [...this._keyColumns(), 'operation', 'phase', 'unit', 'amount', 'hours', 'from'], ['hours']));
    }

    //// NUMBERS ////

    /** kg, net: the parts as modelled, without waste */
    weight(): number
    {
        return sum(this.rows().map(row => this._weightOf(row)));
    }

    /** m3, net: the parts as modelled and the volume of what was added */
    volume(): number
    {
        return sum(this.rows().map(row => row.volume));
    }

    /** Paid hours of work: every operation's norm time x the labour factor (of `pricing`, default the run's) */
    hours(pricing?: Pricing): number
    {
        const p = pricing ?? this._ctx.pricing();
        return sum(this.rows().flatMap(row => this._work(row, p).map(w => w.hours)));
    }

    /** kg CO2e of making the materials (A1-A3), by their weight and the materials' LCA */
    gwp(): number
    {
        const materials = this._ctx.modules?.()?.materials;
        if (!materials) { throw new Error('parts.gwp(): needs the run\'s materials'); }
        return sum(this.rows().map(row =>
        {
            const material = row.material ? materials.get(row.material) : null;
            const perKg = material ? materials.carbonIntensityOf(material, 'embodied') : undefined;
            return perKg === undefined ? 0 : this._weightOf(row) * perKg;
        }));
    }

    /** The thermal resistance (m2K/W) of the parts as a build-up, ISO 6946 (see materials.rc()):
     *  of the shapes, so of live parts only */
    rc(): number
    {
        const materials = this._ctx.modules?.()?.materials;
        const shapes = this.rows().map(row => row.shape).filter(Boolean);
        if (!materials) { throw new Error('parts.rc(): needs the run\'s materials'); }
        if (!shapes.length) { throw new Error('parts.rc(): needs the shapes of the parts: these have none (published parts carry their Rc in their summary)'); }
        return materials.rc(shapes).rc;
    }

    //// PRICES ////

    /**
     *  What the parts cost, a line per product (its material) and per operation (its labour):
     *  the quantity, the hours, the cost excl. margins, the price incl. margins, and where the
     *  numbers came from. By `pricing`, default the run's: the make database and make.settings().
     *
     *      house.prices()
     *      house.by('group').prices(make.pricing({ label: 'what if', settings: { rate: 52 } }))
     */
    prices(pricing?: Pricing): Table
    {
        const p = pricing ?? this._ctx.pricing();
        const currency = p.settings().currency;
        const rows = this._grouped(this._priceLines(p), l => l.keys).map(l => ({
            ...l.keys, kind: this._t().word(l.kind), id: l.id, phase: this._t().word(l.phase), quantity: r(l.quantity, 3), unit: l.unit, hours: r(l.hours, 2),
            [`cost (${currency})`]: r(l.cost), [`price (${currency})`]: r(l.price), source: [...l.sources].join(', '),
        }));
        const columns = [...this._keyColumns(), 'kind', 'id', 'phase', 'quantity', 'unit', 'hours', `cost (${currency})`, `price (${currency})`, 'source'];
        return this._shown(this._table('prices', rows, columns, ['hours', `cost (${currency})`, `price (${currency})`]));
    }

    /**
     *  What the parts cost in total, by `pricing` (default the run's): material and labour, the
     *  margins on them, the surcharges on that subtotal, VAT on the whole.
     *
     *      house.cost().total                       // incl. VAT
     *      house.cost(make.pricing($records('archiyou/builders/vera'))).excl_vat
     */
    cost(pricing?: Pricing): PartCosts
    {
        const p = pricing ?? this._ctx.pricing();
        return costsOf(this._priceLines(p), p);
    }

    /**
     *  The parts as an offer: a line per group (by()) with what it is, how much, its material, its
     *  labour and its price incl. margins; under it the subtotal, each surcharge, the total excl.
     *  VAT, VAT, the total and, given an `area`, the price per m2. Without by() one line for all. With `phases` the labour is split by the phase of
     *  its work in the make database: onsite, preparation, assembly, installation, finishing.
     *  A line's group is its name in words ('wetRooms' → 'Wet rooms'); its description what it is
     *  made of, each product by its short name and size (the products tab's `short`):
     *  'SLS 38x235, Wood fiber board 16, Wood fiber batt 240, Plasterboard 12.5', without the
     *  fasteners and tape. Its quantity and unit: a component's what it was scaled to (98.5 m2 of
     *  wall, see quantity()); other parts the sum of their products when these have one unit
     *  (windows in m2, doors in pcs); else none. An offer is for the client: no hours and no price
     *  per unit (prices() and operations() have them).
     *
     *      house.by('group').offer()                // walls, roof, floors, ...
     *      house.by('group').offer({ phases: true })
     *      house.by('group').offer(make.pricing($records('archiyou/builders/vera')), { phases: true })
     *      house.by('group').offer({ phases: true, area: floorAreaNet })   // and the price per m2
     *
     *  Its numbers are worked out by formulas, so the offer can be played with where it ends up
     *  (its page, the workbook): a line's material and labour are its quantity times their amount
     *  per unit (hidden columns 'material per unit', ...), so a quantity changed changes them; the
     *  surcharges, VAT and the area are fields in their rows. The margins are in the prices, not
     *  on its page. With `phases` each phase is on or off by the value phases.<phase> (1 or 0):
     *  off, its cells read 'DIY' and it is not in the price. An option sets them by choice:
     *
     *      offer.option('phases', { label: 'Build scenario', choices: {
     *          'Full service': { onsite: 1, preparation: 1, assembly: 1, installation: 1, finishing: 1 },
     *          'Kit': { onsite: 1, preparation: 1, assembly: 1, installation: 0, finishing: 0 },
     *      }, chosen: 'Kit' })
     *
     *  The labour is the hours at the pricing's rate: the hours are no column, so a formula cannot
     *  reach them.
     *
     *  @param options.phases - The labour per phase instead of one column (default false)
     *  @param options.area - An area (m2), the floor area: the price per m2 under the total
     *  @param options.pricing - The prices, default the run's: the make database and make.settings()
     */
    offer(pricing?: Pricing | OfferOptions, options: OfferOptions = {}): Table
    {
        const given = isPricing(pricing) ? { ...options, pricing } : { ...(pricing ?? {}), ...options };
        const unknown = Object.keys(given).filter(k => !['phases', 'pricing', 'area'].includes(k));
        if (unknown.length > 0) { throw new Error(`offer(): '${unknown[0]}' is no option. There are: phases, pricing, area`); }
        if (given.area !== undefined && !(typeof given.area === 'number' && given.area > 0))
        {
            throw new Error(`offer(): the area is a number of m2 above 0, the floor area the price per m2 is of, not ${JSON.stringify(given.area)}`);
        }
        const p = given.pricing ?? this._ctx.pricing();
        const s = p.settings();
        const t = this._t();
        const lines = this._priceLines(p);
        const groups = new Map<string, { keys: Record<string, string>, lines: Array<PriceLine> }>();
        lines.forEach(l =>
        {
            const key = Object.values(l.keys).join('|');
            groups.set(key, { keys: l.keys, lines: [...(groups.get(key)?.lines ?? []), l] });
        });
        const price = `price (${s.currency})`;
        const P = `col(${JSON.stringify(price)})`;
        type Line = { lines: Array<PriceLine>, c: PartCosts, q: PartsQuantity | { value: number, unit: string } | null };
        const lineOf = (keys: Record<string, string>, lines: Array<PriceLine>): Line => ({ lines, c: costsOf(lines, p), q: this._lineQuantity(keys, lines) });
        const costs = [...groups.values()].map(g => ({ g, line: lineOf(g.keys, g.lines) }));
        // a line with alternatives inside it (make.alternatives()): the line of each, its parts chosen in turn
        const sameKeys = (a: Record<string, string>, b: Record<string, string>) => Object.keys(b).every(k => a[k] === b[k]);
        const variants = costs.map(({ g }) =>
        {
            const dims = this._by?.dims ?? [];
            if (dims.length !== 1 || dims[0] !== 'group' || g.keys.group === undefined || g.keys.group === '(none)') { return null; }
            const nodes = this._alternativesIn(g.keys.group);
            if (nodes.length > 1)
            {
                this._ctx.issue({ level: 'warning', where: 'offer()', name: g.keys.group,
                    message: `${nodes.length} sets of alternatives in one line ('${g.keys.group}'): only the chosen ones are shown. Group deeper, by('group', { depth: 2 }), to give each a line of its own` });
            }
            if (nodes.length !== 1) { return null; }
            const own = nodes[0]!._alternatives!;
            const keep = own.chosen;
            try
            {
                return { labels: own.labels, chosen: keep, lines: own.labels.map((_, i) =>
                {
                    own.chosen = i;
                    return lineOf(g.keys, this._priceLines(p).filter(l => sameKeys(l.keys, g.keys)));
                }) };
            }
            finally { own.chosen = keep; }
        });
        // with phases: every phase in building order, also one with no work here (the same columns
        // for every offer); a phase the make database has besides these after them
        const phases = !given.phases ? [] : [...PHASES, ...new Set([...costs.map(({ line }) => line), ...variants.flatMap(v => v?.lines ?? [])]
            .flatMap(({ c }) => Object.keys(c.phases)).filter(k => k !== 'material' && !PHASES.includes(k)))];
        const laborColumns = given.phases ? phases : ['labor'];
        // a line's material and labour per unit of its quantity (hidden columns): the shown amounts
        // are the quantity times these, so a quantity changed where the offer ends up changes them.
        // A line without one quantity has its amounts there as a whole
        const perUnit = (column: string) => `${column} per unit`;
        const amountColumns = ['material', ...laborColumns];
        const rowOf = (keys: Record<string, string>, { lines, c, q }: Line) =>
        {
            const quantity = q ? r(q.value, 2) : '';
            const amounts: Record<string, number> = { material: c.material, ...(given.phases ? {} : { labor: c.labor }),
                ...Object.fromEntries(phases.map(phase => [phase, c.phases[phase] ?? 0])) };
            return {
                ...keys, ...(keys.group !== undefined ? { group: this._groupName(keys.group) } : {}),
                description: this._madeOf(lines), quantity, unit: q ? t.word(q.unit) : '',
                ...Object.fromEntries(amountColumns.map(column => [column, clean(amounts[column] ?? 0)])),
                ...Object.fromEntries(amountColumns.map(column => [perUnit(column), clean(typeof quantity === 'number' && quantity > 0 ? (amounts[column] ?? 0) / quantity : (amounts[column] ?? 0))])),
            };
        };
        const rows = costs.map(({ g, line }) => rowOf(g.keys, line));
        const columns = [...this._keyColumns(), 'description', 'quantity', 'unit', ...amountColumns, price, ...amountColumns.map(perUnit)];
        const table = this._table('offer', rows, columns);
        // the alternatives of a line: one row with a choice, its parts' line chosen
        variants.forEach((v, i) =>
        {
            if (!v) { return; }
            const inTable = table.toDataRows()[i]!;
            const altRows = v.lines.map((line, j) => j === v.chosen ? inTable
                : Object.fromEntries(columns.map(c => [c, (rowOf(costs[i]!.g.keys, line) as Record<string, unknown>)[c] ?? ''])) as Record<string, any>);
            table._setAlternatives(i, altRows, { labels: v.labels.map(label => t.text(label)), chosen: v.chosen, column: columns[this._keyColumns().length - 1] ?? columns[0], compare: price });
        });
        const money = { format: '#,##0.00', align: 'right' as const };
        const q = (column: string) => `col(${JSON.stringify(column)})`;
        // with phases each is on or off by phases.<phase> (1 or 0; all on, see option()): off, the
        // client does that work, its cell reads 'DIY' and it is not in the price
        const DIY = JSON.stringify(t.word('DIY'));
        const amount = (column: string) => `if(quantity === "", ${q(perUnit(column))}, quantity * ${q(perUnit(column))})`;
        const labor = laborColumns.map(column => given.phases ? `if(phases.${column}, ${q(column)}, 0)` : q(column)).join(' + ');
        table.vars({ margins: s.margins, surcharges: s.surcharges, vat: s.vat, ...(given.area ? { area: given.area } : {}),
            ...(given.phases ? { phases: Object.fromEntries(laborColumns.map(phase => [phase, 1])) } : {}) });
        table.formula('material', `=${amount('material')}`);
        laborColumns.forEach(column => table.formula(column, given.phases ? `=if(phases.${column}, ${amount(column)}, ${DIY})` : `=${amount(column)}`));
        table.formula(price, `=material * (1 + margins.material / 100) * (1 + margins.general / 100) + (${labor}) * (1 + margins.labor / 100) * (1 + margins.general / 100)`)
            .style({ ...(table.style() ?? {}), columns: { ...(table.style()?.columns ?? {}), description: { wrap: true }, quantity: { format: '#,##0.0#', align: 'right' },
                material: money, ...Object.fromEntries(laborColumns.map(column => [column, money])), [price]: money,
                ...Object.fromEntries(amountColumns.map(column => [perUnit(column), { ...money, hidden: true }])) },
                // the values the client changes are in the offer (the surcharges, VAT, the area); the
                // margins are in the prices, not on its page; the phases are set by an option
                texts: { values: t.word('Values') },
                vars: {
                    'margins.material': { label: `${t.word('Margin on material')} (%)`, hidden: true },
                    'margins.labor': { label: `${t.word('Margin on labour')} (%)`, hidden: true },
                    'margins.general': { label: `${t.word('General margin')} (%)`, hidden: true },
                    ...Object.fromEntries(Object.keys(s.surcharges).map(k => [`surcharges.${k}`, { label: `${t.word(words(k))} (%)` }])),
                    vat: { label: `${t.word('VAT')} (%)` },
                    ...(given.area ? { area: { label: `${t.word('Floor area')} (m2)` } } : {}),
                    ...Object.fromEntries((given.phases ? laborColumns : []).map(phase => [`phases.${phase}`, { label: t.word(phase), hidden: true }])),
                } });
        const surcharges = Object.keys(s.surcharges).map(k => `surcharges.${k}`).join(' + ');
        const exclVat = `${P} * (1 + (${surcharges || 0}) / 100)`;
        const percent = (path: string) => ({ quantity: { var: path, format: '0.##' }, unit: '%' });
        table.footer({ description: t.word('Subtotal'), material: 'sum', ...Object.fromEntries(laborColumns.map(column => [column, 'sum'])), [price]: 'sum' });
        Object.entries(s.surcharges).filter(([, v]) => v > 0).forEach(([k]) =>
            table.footer({ description: t.word(words(k)), ...percent(`surcharges.${k}`), [price]: `=${P} * surcharges.${k} / 100` }, { line: false, bold: false }));
        table.footer({ description: t.word('Total excl. VAT'), [price]: `=${exclVat}` });
        table.footer({ description: t.word('VAT'), ...percent('vat'), [price]: `=${exclVat} * vat / 100` }, { line: false, bold: false });
        table.footer({ description: t.word('Total incl. VAT'), [price]: `=${exclVat} * (1 + vat / 100)` });
        if (given.area)
        {
            table.footer({ description: t.word('Price per m2'), quantity: { var: 'area', format: '#,##0.##' }, unit: 'm2', [price]: `=${exclVat} * (1 + vat / 100) / area` },
                { line: false, bold: false });
        }
        return this._shown(table);
    }

    /** A group path in words, in the user's language: 'walls/southWall' → 'Walls / South wall';
     *  the parts in no group by its own name */
    private _groupName(path: string): string
    {
        const t = this._t();
        return path === '(none)' ? t.text(this.label()) : path.split('/').map(name => t.text(words(name))).join(' / ');
    }

    /** How much an offer line is: the quantity() of the parts of its group (by('group')) or of
     *  all (no by()); else the sum of its products when they have one unit; else null */
    private _lineQuantity(keys: Record<string, string>, lines: Array<PriceLine>): { value: number, unit: string } | null
    {
        const dims = this._by?.dims ?? [];
        const parts = dims.length === 0 ? this : dims.length === 1 && dims[0] === 'group' && keys.group !== '(none)' ? this._groupParts(keys.group!) : null;
        const own = parts?.quantity();
        if (own) { return own; }
        const products = lines.filter(l =>
        {
            const product = l.kind === 'product' ? this._ctx.tables.products.get(l.id) : undefined;
            return l.kind === 'product' && !(product && isSundry(product));
        });
        const units = new Set(products.map(l => l.unit));
        return products.length && units.size === 1 ? { value: sum(products.map(l => l.quantity)), unit: [...units][0]! } : null;
    }

    /** The combined parts a group path is of ('walls', 'walls/southWall'), from the parts this view is of */
    private _groupParts(path: string): PartManager | null
    {
        let root: PartManager = this;
        while (root._parent) { root = root._parent; }
        return path.split('/').reduce<PartManager | null>((node, name) =>
            node?._children.find(child => (child._name ?? child._onlyComponent()) === name) ?? null, root);
    }

    /** What price lines are made of: their products by short name and size, in the order they
     *  come, each once; no fasteners or tape. A product without a short name by its label. */
    private _madeOf(lines: Array<PriceLine>): string
    {
        const t = this._t();
        const locale = t.numberLocale();
        const number = (value: number) => (locale ? value.toLocaleString(locale) : String(value));
        const names = lines.filter(l => l.kind === 'product')
            .map(l => this._ctx.tables.products.get(l.id))
            .filter((p): p is Product => !!p && !isSundry(p))
            .map(p => productShort(p, short => t.word(short, 'product_short'), number) ?? productLabel(p, this._productType));
        return [...new Set(names)].join(', ');
    }

    /** The price lines: per product (and group) its material, per operation its labour */
    private _priceLines(pricing: Pricing): Array<PriceLine>
    {
        const s = pricing.settings();
        const onMaterial = (1 + s.margins.material / 100) * (1 + s.margins.general / 100);
        const onLabor = (1 + s.margins.labor / 100) * (1 + s.margins.general / 100);
        const tables = this._ctx.tables;
        const lines = new Map<string, PriceLine>();
        const line = (keys: Record<string, string>, kind: PriceLine['kind'], id: string, phase: string, unit: string) =>
        {
            const key = `${Object.values(keys).join('|')}|${kind}|${id}`;
            if (!lines.has(key)) { lines.set(key, { keys, kind, id, phase, quantity: 0, unit, hours: 0, cost: 0, price: 0, sources: new Set() }); }
            return lines.get(key)!;
        };
        this.rows().forEach(row =>
        {
            const keys = this._keys(row);
            const product = tables.products.get(row.product);
            if (product)
            {
                const own = pricing.product(product.id)!;
                const waste = this._wasteOf(row, product, pricing);
                const q = row.quantities;
                const [quantity, unit] = q.area ? [q.area, 'm2'] : q.length ? [q.length, 'm'] : q.pcs ? [q.pcs, 'pcs'] : [q.volume, 'm3'];
                const cost = materialPrice(own.row, q) * (1 + waste);
                const l = line(keys, 'product', product.id, 'material', unit);
                l.quantity += quantity;
                l.cost += cost;
                l.price += cost * onMaterial;
                l.sources.add(own.source);
            }
            this._work(row, pricing).forEach(w =>
            {
                const cost = w.hours * s.rate;
                const l = line(keys, 'operation', w.operation, w.phase, text(tables.operations.get(w.operation)?.['work unit']));
                l.quantity += w.amount;
                l.hours += w.hours;
                l.cost += cost;
                l.price += cost * onLabor;
                l.sources.add(`time: ${w.timeSource}`);
                l.sources.add(`rate: ${pricing.sourceOf('rate')}`);
            });
        });
        return [...lines.values()];
    }

    //// MAKING ////

    /**
     *  What to saw: per length of stock of a beam, the parts cut from it, longest first, with a saw
     *  cut between two. Of the shapes, so of live parts only.
     *  @param options.byComponent - Separate lengths of stock per component
     */
    cuts(options: { byComponent?: boolean } = {}): Table
    {
        this._real('cuts');
        const kerf = this._options.kerf ?? DEFAULT_KERF;
        const groups = new Map<string, { component: string, product: Product, parts: Array<{ length: number, label: string }> }>();
        this.rows().forEach(row =>
        {
            const product = this._ctx.tables.products.get(row.product);
            if (!product || product.measure !== 'linear' || !row.size || row.kind !== 'part') { return; }
            const component = options.byComponent ? row.component : '';
            const key = `${component}|${product.id}`;
            if (!groups.has(key)) { groups.set(key, { component, product, parts: [] }); }
            groups.get(key)!.parts.push({ length: row.size.length, label: row.name });
        });
        const rows = [...groups.values()].flatMap(g =>
        {
            const [stock] = g.product.stock as [number];
            if (stock === Infinity) { return []; }
            return cutPlan(g.parts, stock, kerf).map(bar => ({
                ...(options.byComponent ? { component: g.component } : {}), product: g.product.id, description: productLabel(g.product, this._productType),
                'stock (mm)': Math.round(stock), 'parts (mm)': bar.parts.map(p => Math.round(p.length)).join(' + '), 'rest (mm)': Math.round(bar.rest),
            }));
        });
        return this._shown(this._table('cuts', rows, [...(options.byComponent ? ['component'] : []), 'product', 'description', 'stock (mm)', 'parts (mm)', 'rest (mm)']));
    }

    /**
     *  What to buy: per product, in the stock it is sold in. Beams in lengths of stock with the
     *  parts cut from them; sheets in pieces by their area with the waste; the rest per m, m2 or
     *  piece. Priced by the make database, excluding margins and VAT: the purchase.
     *  @param options.byComponent - A list per component
     */
    order(options: { byComponent?: boolean } = {}): Table
    {
        const lines = this.orderLines(options);
        const rows = lines.map(l => ({
            ...(options.byComponent ? { component: l.component } : {}), product: l.product, description: l.description,
            'stock (mm)': l.stock.map(Math.round).join(' x '), quantity: r(l.quantity), unit: l.unit, net: `${r(l.net)} ${l.netUnit}`,
            'price per unit': r(l.price), price: r(l.total),
        }));
        const table = this._table('order', rows, [...(options.byComponent ? ['component'] : []), 'product', 'description', 'stock (mm)', 'quantity', 'unit', 'net', 'price per unit', 'price']);
        const total = (values: Array<unknown>) => r(values.reduce<number>((t, v) => t + (Number(v) || 0), 0));
        if (options.byComponent) { table.footer({ product: 'subtotal', price: total }, { groupBy: 'component' }); }
        const t = this._t();
        return this._shown(table.footer({ product: t.word('Total'), description: t.word('excl. margins and VAT'), price: total }));
    }

    /** The order list as lines (see order()) */
    orderLines(options: { byComponent?: boolean } = {}): Array<OrderLine>
    {
        this._real('order');
        const kerf = this._options.kerf ?? DEFAULT_KERF;
        const needs = new Map<string, { component: string, product: Product, parts: Array<number>, added: PartQuantities, waste: number }>();
        this.rows().forEach(row =>
        {
            const product = this._ctx.tables.products.get(row.product);
            if (!product) { return; }
            const component = options.byComponent ? row.component : '';
            const key = `${component}|${product.id}`;
            if (!needs.has(key)) { needs.set(key, { component, product, parts: [], added: noQuantities(), waste: this._wasteOf(row, product, this._ctx.pricing()) }); }
            const need = needs.get(key)!;
            if (row.kind === 'part' && product.measure === 'linear' && row.size) { need.parts.push(row.size.length); }
            else { QUANTITY_KEYS.forEach(k => { need.added[k] += row.quantities[k]; }); }
        });
        const components = [...new Set([...needs.values()].map(n => n.component))];
        const measures = ['linear', 'sheet', 'piece'];
        return [...needs.values()]
            .map(n => ({ n, label: productLabel(n.product, this._productType) }))
            .sort((a, b) => components.indexOf(a.n.component) - components.indexOf(b.n.component)
                || measures.indexOf(a.n.product.measure) - measures.indexOf(b.n.product.measure)
                || a.label.localeCompare(b.label) || a.n.product.id.localeCompare(b.n.product.id))
            .map(({ n, label }) =>
            {
                const order = orderOf(n.product, n.parts, n.added, n.waste, kerf);
                const description = n.product.measure === 'piece' && n.product.dims.length ? `${label} ${n.product.dims.join('x')}` : label;
                return { component: n.component, product: n.product.id, description, ...order, total: order.quantity * order.price };
            })
            .filter(l => l.quantity > 0);
    }

    //// CHECKS ////

    /** What it could not reckon with: shapes without a product, products without a recipe, weight or price */
    check(): Array<PartIssue>
    {
        const rows = this.rows();
        const products = [...new Set(rows.filter(row => row.product).map(row => row.product))];
        const tables = this._ctx.tables;
        const noRecipe = products.filter(id => { const p = tables.products.get(id); return p && !tables.recipe(p, rows.find(row => row.product === id)?.recipe); });
        const weightless = products.filter(id => sum(rows.filter(row => row.product === id).map(row => this._weightOf(row))) === 0);
        const issues = [...this._allIssues()];
        const note = (message: string) => issues.push({ level: 'warning', where: 'make.parts()', name: '', message });
        if (noRecipe.length) { note(`no recipe, so no work of their own (fine when the script adds their work): ${noRecipe.join(', ')}`); }
        if (weightless.length) { note(`no density or mass in the make database, so no weight: ${weightless.join(', ')}`); }
        return issues;
    }

    /** Whether its parts were scaled from a component's element: then they are no real lengths to saw */
    scaled(): boolean
    {
        return !!this._scaled || this._children.some(c => c.scaled()) || !!this._parent?.scaled();
    }

    private _real(method: string): void
    {
        if (this.scaled())
        {
            throw new Error(`parts.${method}(): these parts were scaled from a component's element (scaleToArea(), times(), shape.component()), so their lengths are averages, `
                + 'not parts to saw or buy by the piece. For a real one run the component at its size: $component(...).params({ ... }).model(), and make.parts() of that');
        }
    }

    /** The shapes that have no product, so are not reckoned with */
    loose(): Array<any>
    {
        return [...this._loose, ...this._children.flatMap(c => c.loose()), ...(this._parent ? this._parent.loose() : [])];
    }

    //// PUBLISHING ////

    /** The parts as data, without their shapes: what a component publishes */
    toJSON(): PartsData
    {
        return {
            format: 1,
            name: this._name,
            makeDb: this._ctx.tables.db.version,
            rows: this.rows().map(({ shape: _shape, ...row }) => row),
        };
    }

    //// INSIDE ////

    /** The work a part takes: its product's recipe (factor x the quantity it is per), or itself
     *  when it is added work */
    _work(row: PartRow, pricing: Pricing): Array<PartWork>
    {
        const tables = this._ctx.tables;
        const factor = pricing.settings().labor_factor;
        const work = (operation: string, phase: string, amount: number, source: string): PartWork =>
        {
            const time = pricing.seconds(operation);
            return { operation, phase, amount, hours: amount * time.seconds / 3600 * factor, source, timeSource: time.source };
        };
        if (row.operation)
        {
            const key = tables.unitOf(row.operation);
            const amount = key ? row.quantities[key] + (key === 'length' ? row.quantities.cut_length : 0) : 0;
            return [work(row.operation, tables.phase(row.operation), amount, 'added')];
        }
        const product = tables.products.get(row.product);
        const recipe = product ? tables.recipe(product, row.recipe) : null;
        // a step on a quantity the part does not have (fastening per m2 of a stud) is no work
        return (recipe?.steps ?? []).filter(step => row.quantities[step.per] !== 0)
            .map(step => work(step.operation, step.phase || tables.phase(step.operation), step.factor * row.quantities[step.per], recipe!.source));
    }

    private _weightOf(row: PartRow): number
    {
        const product = this._ctx.tables.products.get(row.product);
        if (product) { return this._ctx.tables.weightOf(product, row.quantities); }
        return row.kind === 'part' && row.material ? this._ctx.tables.materialWeight(row.material, row.volume) : 0;
    }

    private _wasteOf(row: PartRow, product: Product | undefined, pricing: Pricing): number
    {
        return row.waste ?? pricing.waste(product?.form ?? row.form);
    }

    /** The component all its parts are of, else '' */
    private _onlyComponent(): string
    {
        const components = new Set(this.rows().map(row => row.component));
        return components.size === 1 ? [...components][0]! : '';
    }

    private _allIssues(): Array<PartIssue>
    {
        const own = [...this._issues, ...this._children.flatMap(c => c._allIssues()), ...(this._parent ? this._parent._allIssues() : [])];
        return own.filter((issue, i) => own.findIndex(o => o.where === issue.where && o.message === issue.message) === i);
    }

    private _keyColumns(): Array<string>
    {
        return this._by ? this._by.dims.map(String) : [];
    }

    /** The values of the dimensions it is grouped by, for a part */
    private _keys(row: PartRow): Record<string, string>
    {
        if (!this._by) { return {}; }
        const depth = this._by.depth;
        return Object.fromEntries(this._by.dims.map(dim => [dim, valueOf(row, dim, depth) || '(none)']));
    }

    /** Lines per value of `idOf` (and per group, when grouped), in the order first seen */
    private _aggregate<V>(idOf: (row: LiveRow) => string, add: (row: LiveRow, value: V) => void, start: () => V, keep: (row: LiveRow) => boolean = () => true)
        : Array<{ id: string, keys: Record<string, string>, value: V, rows: Array<LiveRow> }>
    {
        const lines = new Map<string, { id: string, keys: Record<string, string>, value: V, rows: Array<LiveRow> }>();
        this.rows().filter(keep).forEach(row =>
        {
            const keys = this._keys(row);
            const id = idOf(row);
            const key = `${Object.values(keys).join('|')}|${id}`;
            const line = lines.get(key) ?? { id, keys, value: start(), rows: [] };
            add(row, line.value);
            line.rows.push(row);
            lines.set(key, line);
        });
        return this._grouped([...lines.values()], line => line.keys);
    }

    /** Lines with the lines of a group together, groups in the order first seen */
    private _grouped<L>(lines: Array<L>, keysOf: (line: L) => Record<string, string>): Array<L>
    {
        if (!this._by) { return lines; }
        const order: Array<string> = [];
        const key = (line: L) => Object.values(keysOf(line)).join('|');
        lines.forEach(line => { if (!order.includes(key(line))) { order.push(key(line)); } });
        return lines.map((line, i) => ({ line, i })).sort((a, b) => order.indexOf(key(a.line)) - order.indexOf(key(b.line)) || a.i - b.i).map(x => x.line);
    }

    /** A view as a table of the run: '<name> <view>', replacing one asked before. With footers
     *  per group and in total for the columns that add up. */
    /** The words tables show, in the user's language (as written outside a run or without a locale) */
    private _t(): OutputTranslator
    {
        return this._ctx.translator?.() ?? OutputTranslator.none();
    }

    /** A product's type in the user's language: the `product_type` rows of the tab `translation` */
    private readonly _productType = (type: string): string => this._t().word(type, 'product_type');

    /** A table as the user reads it: its headers in their language (the column's label; the name,
     *  which formulas and scripts read, stays) and its numbers in their format. Last step of a view. */
    private _shown(table: Table): Table
    {
        const t = this._t();
        if (!t.language()) { return table; }
        const style = table.style() ?? {};
        // 'price (EUR)', 'weight (kg)': the word in their language, the unit as it is
        const header = (text: string) =>
        {
            const unit = text.match(/^(.*\S)(\s+\([^)]*\))$/);
            return unit ? `${t.word(unit[1]!)}${unit[2]}` : t.word(text);
        };
        const columns = Object.fromEntries(table.columns().map(c =>
        {
            const own = style.columns?.[c] ?? {};
            const label = own.label === '' ? '' : header(own.label ?? c);
            return [c, label === c && own.label === undefined ? own : { ...own, label }];
        }));
        return table.style({ ...style, columns, locale: t.numberLocale() ?? style.locale });
    }

    private _table(view: string, rows: Array<Record<string, unknown>>, columns: Array<string>, totals: Array<string> = []): Table
    {
        const calc = this._ctx.modules?.()?.calc;
        if (!calc) { throw new Error(`parts.${view}(): tables are only available inside a run`); }
        const by = this._by ? ` by ${this._by.dims.join(', ')}` : '';
        const name = `${this._name ?? this._parent?.name() ?? 'parts'} ${view}${by}`;
        const data = rows.map(row => columns.map(c => (row[c] ?? '') as any));
        const table = calc.table(name, data, columns, { replace: true }) as Table;
        if (!rows.length || !totals.length) { return table; }
        const add = (values: Array<unknown>) => r(values.reduce<number>((t, v) => t + (Number(v) || 0), 0), 4);
        // the label in the first column after those it is grouped by (which a subtotal fills itself)
        const labelColumn = columns[this._by ? this._by.dims.length : 0]!;
        const spec = (label: string) => ({ [labelColumn]: label, ...Object.fromEntries(totals.map(c => [c, add])) });
        if (this._by) { table.footer(spec(this._t().word('subtotal')), { groupBy: this._by.dims[0] }); }
        return table.footer(spec(this._t().word('Total')));
    }
}

/** The totals of price lines, by the pricing's margins, surcharges and VAT */
function costsOf(lines: Array<PriceLine>, pricing: Pricing): PartCosts
{
    const s = pricing.settings();
    const material = sum(lines.filter(l => l.kind === 'product').map(l => l.cost));
    const labor = sum(lines.filter(l => l.kind === 'operation').map(l => l.cost));
    const phases: Record<string, number> = { material };
    lines.filter(l => l.kind === 'operation').forEach(l => { phases[l.phase || 'other'] = (phases[l.phase || 'other'] ?? 0) + l.cost; });
    const subtotal = sum(lines.map(l => l.price));
    const surcharges = Object.fromEntries(Object.entries(s.surcharges).map(([k, v]) => [k, subtotal * v / 100]));
    const exclVat = subtotal + sum(Object.values(surcharges));
    const vat = exclVat * s.vat / 100;
    return {
        currency: s.currency, material, labor, hours: sum(lines.map(l => l.hours)), phases,
        margins: subtotal - material - labor, subtotal, surcharges, excl_vat: exclVat, vat, total: exclVat + vat,
    };
}

/** The value of a dimension of a part: a column, the group path cut at `depth`, or a tag */
function valueOf(row: PartRow, dim: string, depth = Infinity): string
{
    if (dim === 'group') { return row.group.slice(0, depth).join('/'); }
    if (dim in row && dim !== 'tags') { return text((row as any)[dim]); }
    return text(row.tags?.[dim]);
}

function matches(row: PartRow, dim: string, want: PartMatch): boolean
{
    const value = dim === 'group' ? row.group.join('/') : valueOf(row, dim);
    if (typeof want === 'function') { return want(dim in row ? (row as any)[dim] : row.tags?.[dim], row) === true; }
    if (want instanceof RegExp) { return want.test(value); }
    if (Array.isArray(want)) { return want.map(String).some(w => same(dim, value, w)); }
    return same(dim, value, String(want));
}

/** A group or layer is the same as itself and what is in it */
const same = (dim: string, value: string, want: string): boolean =>
    value === want || ((dim === 'group' || dim === 'layer') && value.startsWith(`${want}/`));

const round = (v: number): number => Math.round(v * 100) / 100;

/** Shapes, a collection or an array of them, as a list */
function toList(shapes: any): Array<any>
{
    const list = Array.isArray(shapes) ? shapes : (typeof shapes?.toArray === 'function' ? shapes.toArray() : (shapes ? [shapes] : []));
    return list.flatMap((s: any) => (s && typeof s.toArray === 'function' && s !== shapes && (s.isShapeCollection?.() === true) ? toList(s) : [s]));
}

const nameOfShape = (shape: any): string => (typeof shape?.name === 'function' ? shape.name() : shape?._name) || 'shape';

/** Is it a part manager (made by make.parts())? */
export const isPartManager = (value: unknown): value is PartManager => (value as any)?.isPartManager === true;

//// PART LISTS ////

/** What list() takes */
export interface PartListOptions
{
    /** Put the letters on the parts. Default true */
    labels?: boolean;
    /** A letter on every piece, not one per part. Default false */
    each?: boolean;
    /** 1, 2, 3 instead of A, B, C */
    numbers?: boolean;
    /** A part (a name and product) in more than this many sizes has its sizes of one piece each on
     *  one line, listed. Default 4; false: a line for each size */
    collapse?: number | false;
}

/** The look of a part's letter: a filled circle, on paper; the class lets a page restyle them */
export const PART_LABEL = { class: 'part-label', shape: 'circle', labelOnly: true, fill: '#1d1d1f', color: '#ffffff', stroke: false } as const;

/** The labels the last list() put on a shape, to replace them */
const listLabels = new WeakMap<any, Array<any>>();

/** One name for the pieces of a part: theirs when they share it ('stud[3]', 'stud2': 'Stud'), else
 *  what their names end in ('bottomplate', 'topplate': 'Plate'), else all of them */
function partName(names: Array<string>): string
{
    const bare = [...new Set(names.map(n => text(n).replace(/\[\d+\]$/, '').replace(/\d+$/, '')).filter(Boolean))];
    if (bare.length <= 1) { return words(bare[0] ?? ''); }
    // the end two names share: 'bottomplate', 'topplate' → 'plate'
    const shared = (a: string, b: string) => [...a].reverse().reduce((acc, c, i) =>
        (acc.done || b[b.length - 1 - i] !== c) ? { ...acc, done: true } : { end: c + acc.end, done: false }, { end: '', done: false }).end;
    const suffix = bare.map(n => n.toLowerCase()).reduce(shared).trim();
    return suffix.length >= 3 ? words(suffix) : bare.map(words).join(', ');
}

/** Put each part's letter on its pieces: on one of them, the one farthest from the letters
 *  placed so far (the parts with the fewest pieces first), or on every piece */
function labelParts(parts: Array<{ letter: string, shapes: Array<any> }>, each: boolean): void
{
    const shapes = parts.flatMap(p => p.shapes);
    shapes.forEach(shape =>
    {
        const old = listLabels.get(shape) ?? [];
        if (!old.length) { return; }
        const annotator = shape?._ay?.annotator;
        if (annotator) { annotator.annotations = annotator.annotations.filter((a: any) => !old.includes(a)); }
        [shape, ...old.map((a: any) => a.linkedTo)].filter(Boolean).forEach((s: any) =>
        {
            if (Array.isArray(s._annotations)) { s._annotations = s._annotations.filter((a: any) => !old.includes(a)); }
            if (Array.isArray(s.annotations)) { s.annotations = s.annotations.filter((a: any) => !old.includes(a)); }
        });
        listLabels.delete(shape);
    });

    const centre = (shape: any) => shape?.bbox?.()?.center?.();
    const placed: Array<any> = [];
    const room = (p: any) => placed.length ? Math.min(...placed.map(q => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z))) : 0;
    const label = (shape: any, letter: string) =>
    {
        const made = shape?.label?.(letter, { ...PART_LABEL });
        if (made) { listLabels.set(shape, [...(listLabels.get(shape) ?? []), made]); }
        const c = centre(shape);
        if (c) { placed.push(c); }
    };
    [...parts].sort((a, b) => a.shapes.length - b.shapes.length).forEach(part =>
    {
        const pieces = part.shapes.filter(s => centre(s));
        if (!pieces.length) { return; }
        if (each) { pieces.forEach(s => label(s, part.letter)); return; }
        // farthest from the others; of equals, the one nearest the middle of its own pieces
        const middle = pieces.map(centre).reduce((m, c) => ({ x: m.x + c.x / pieces.length, y: m.y + c.y / pieces.length, z: m.z + c.z / pieces.length }), { x: 0, y: 0, z: 0 });
        const best = pieces.reduce((b, s) =>
        {
            const [rs, rb] = [room(centre(s)), room(centre(b))];
            const near = (x: any) => Math.hypot(x.x - middle.x, x.y - middle.y, x.z - middle.z);
            return rs > rb + 1e-6 || (Math.abs(rs - rb) <= 1e-6 && near(centre(s)) < near(centre(b))) ? s : b;
        });
        label(best, part.letter);
    });
}

