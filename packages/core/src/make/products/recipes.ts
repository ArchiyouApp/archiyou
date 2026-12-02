/**
 *  products/recipes.ts
 *
 *  What the sheet says about the work on a product, read from its components tab.
 *
 *  A block of that tab is one representative component (a wall of 8.1 m2). It has a row per
 *  product (phase 'material'), and under each product the operations on it. Three columns say how:
 *
 *      product             on an operation: the product it belongs to; empty for the work on
 *                          the element as a whole (category 'element')
 *      per, factor         the operation is factor x that quantity of the product:
 *                          crosscut = 2 x pcs, rip = 1 x cut_length
 *
 *  So the recipes stay where partners can read and change them, and a product's labour follows
 *  from its quantities. The same rows give the block's costs, for a component priced as a whole.
 */

/** A quantity of a line, in the units of the sheet: pieces, m, m2, m3, m sawn. */
export type QuantityKey = 'pcs' | 'length' | 'area' | 'volume' | 'cut_length';

/** The cost columns: material, and the work by its phase. */
export type CostCategory = 'material' | 'onsite' | 'preparation' | 'assembly' | 'installation' | 'finishing';

const COST_COLUMNS: Record<CostCategory, string> = {
    material: 'material cost',
    onsite: 'onsite cost',
    preparation: 'preparation cost',
    assembly: 'assembly cost',
    installation: 'installation cost',
    finishing: 'finishing cost',
};

const UNIT_QUANTITY: Record<string, QuantityKey> = { pcs: 'pcs', m: 'length', m2: 'area', m3: 'volume' };

/** One operation of a product's recipe: factor x the product's quantity `per`. */
export interface RecipeStep
{
    operation: string;
    /** The cost category it counts in. */
    phase: string;
    per: QuantityKey;
    factor: number;
}

export interface ComponentSpecProduct
{
    id: string;
    form: string;
    /** What part of the component it is (the column category): structural_timber, insulation, fasteners, ... */
    category?: string;
    /** Its quantities in the representative component. */
    quantities: Record<QuantityKey, number>;
    steps: Array<RecipeStep>;
}

/** Work on the element as a whole: `amount` of `quantity` for the representative size. In the
 *  table layout it says how: `factor` per element, or per m2 of it (`per` 'area'). */
export interface ElementWork
{
    operation: string;
    quantity: QuantityKey;
    amount: number;
    per?: 'element' | 'area';
    factor?: number;
}

/** What a component's first row says about it. */
export interface ComponentSpecInfo
{
    /** The section of the offer it is in: shell, openings, interior, ... */
    building_part: string;
    /** Its component group: the components of one group are alternatives for one row of an offer */
    group: string;
    /** Its name in the offer */
    name: string;
    /** The component it is a variant of, or ''. */
    variantOf: string;
    /** m2K/W, or null when the sheet has none. */
    rc: number | null;
    /** Where it came from: 'archiyou/timberwall@0.31', or by hand. */
    source: string;
}

/** One representative component of the sheet. */
export interface ComponentSpec
{
    id: string;
    /** m2 or pcs */
    unit: string;
    /** The representative size, in `unit`. */
    size: number;
    /** The representative volume (m3). */
    volume: number;
    info: ComponentSpecInfo;
    products: Array<ComponentSpecProduct>;
    element: Array<ElementWork>;
    /** The costs of the representative component, excluding margins. */
    costs: Record<CostCategory, number>;
    /** Its hours of work by phase, as the sheet's `labor time (hours)` (time x labour factor). */
    hours: Record<CostCategory, number>;
    /** The CO2 of the representative component, kg: A1-A3, A4-C4, D. */
    gwp: [number, number, number];
    /** The layout it was read from: a block of rows under its id ('block'), or a table with the
     *  id on every row ('table'). */
    layout: 'block' | 'table';
    /** Set when its prices come from a published component record (readComponentRecords()):
     *  its products as the record lists them, and the make database version it was made with. */
    record?: { products: string, makeDb: string };
}

const text = (value: unknown): string => String(value ?? '').trim();

const number = (value: unknown): number =>
{
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
};

/** The quantity an operation's unit of work is counted in. */
export function quantityOfUnit(unit: unknown): QuantityKey | null
{
    return UNIT_QUANTITY[text(unit)] ?? null;
}

const QUANTITY_KEYS: ReadonlySet<string> = new Set<QuantityKey>(['pcs', 'length', 'area', 'volume', 'cut_length']);

/**
 *  The recipes table (`tables.recipes`, since 2026-12): what is always done to a product of a
 *  group, wherever it is used: `product_group, operation, phase, per, factor` ('SLS', 'crosscut',
 *  'preparation', 'pcs', 2). A row may name a product id instead of a group, for one product.
 *  What depends on where a product is used (tape along seams, the reveals of a window) is not
 *  here: the component says it (its own rows, or its script with make.add()).
 *
 *  By group or product id; `phaseOf` gives the phase of an operation when a row has none.
 *  A row with an unknown `per` or without an operation is left out and said in `problems`.
 */
export function readRecipes(rows: Array<Record<string, unknown>>, phaseOf: (operation: string) => string = () => ''):
    { recipes: Map<string, Array<RecipeStep>>, problems: Array<string> }
{
    const recipes = new Map<string, Array<RecipeStep>>();
    const problems: Array<string> = [];
    rows.forEach((row, i) =>
    {
        const key = text(row['product_group']);
        const operation = text(row['operation']);
        if (!key && !operation) { return; }
        const per = text(row['per']);
        if (!key || !operation || !QUANTITY_KEYS.has(per))
        {
            problems.push(`recipes row ${i + 2}: needs a product_group, an operation and a per (pcs, length, area, volume or cut_length)`);
            return;
        }
        const step: RecipeStep = { operation, phase: text(row['phase']) || phaseOf(operation), per: per as QuantityKey, factor: number(row['factor']) };
        recipes.set(key, [...(recipes.get(key) ?? []), step]);
    });
    return { recipes, problems };
}

/** A component's own steps for a product laid over the recipe of its group: the same operation
 *  (and per) takes the component's factor, others are added. */
export function overRecipe(recipe: Array<RecipeStep>, own: Array<RecipeStep>): Array<RecipeStep>
{
    const key = (s: RecipeStep) => `${s.operation}|${s.per}`;
    const mine = new Set(own.map(key));
    return [...recipe.filter(s => !mine.has(key(s))), ...own];
}

/** The column of the Rc in either layout */
const rcOf = (row: Record<string, unknown>): number | null =>
{
    const v = row['Rc (m2K/W)'] ?? row['R (m2K/W)'];
    return v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v);
};

/**
 *  The components of the components table, by id. Null when these rows are not such a table
 *  (a builder's components tab has the same name and another layout). Two layouts:
 *   - blocks: the id on a component's first row only, its rows below it, then its totals
 *   - a table: the id on every row; its first row (with its name) says what the component is,
 *     then per product a row (phase material) with the operations on it below it, and the work on
 *     the element as a whole. An operation is per all rows of its product in the component.
 */
export function readComponents(rows: Array<Record<string, unknown>>): Map<string, ComponentSpec> | null
{
    const first = rows[0];
    if (!first || !['operation', 'phase', 'product', 'per', 'factor'].every(column => column in first))
    {
        return null;
    }

    const blocks = new Map<string, ComponentSpec>();
    let block: ComponentSpec | null = null;
    const tableSteps = new Map<ComponentSpec, Map<string, Array<RecipeStep>>>();

    rows.forEach(row =>
    {
        const id = text(row['component']);
        if (id && id !== block?.id)
        {
            const known = blocks.get(id);
            if (known) { block = known; }
            else
            {
                const size = number(row['representative size']);
                const [width, height, depth] = ['width', 'height', 'depth'].map(side => number(row[`representative ${side} (mm)`]));
                block = {
                    id, size,
                    unit: text(row['size unit']),
                    volume: width! * height! * depth! / 1e9,
                    info: { building_part: text(row['building part']), group: text(row['component group']), name: text(row['name (in the offer)']),
                        variantOf: text(row['variant of']), rc: rcOf(row), source: text(row['source']) },
                    products: [],
                    element: [],
                    costs: { material: 0, onsite: 0, preparation: 0, assembly: 0, installation: 0, finishing: 0 },
                    hours: { material: 0, onsite: 0, preparation: 0, assembly: 0, installation: 0, finishing: 0 },
                    gwp: [0, 0, 0],
                    layout: 'block',
                };
                blocks.set(id, block);
            }
        }
        else if (id && block && !text(row['name (in the offer)'])) { block.layout = 'table'; }
        // the rows under a block's total have no phase, nor has a component's first row in a table
        const phase = text(row['phase']);
        if (!block || !phase) { return; }
        const current: ComponentSpec = block;

        (Object.keys(COST_COLUMNS) as Array<CostCategory>).forEach(category =>
        {
            current.costs[category] += number(row[COST_COLUMNS[category]]);
        });
        if (phase !== 'material' && phase in COST_COLUMNS) { current.hours[phase as CostCategory] += number(row['labor time (hours)']); }
        ['GWP A1-A3 (kg)', 'GWP A4-C4 (kg)', 'GWP D (kg)'].forEach((column, i) => { current.gwp[i] += number(row[column]); });

        // a material row is a product of the block; any other row with a product is work on it
        const operation = text(row['operation']);
        const product = text(row['product']);
        if (phase === 'material')
        {
            if (product)
            {
                current.products.push({
                    id: product,
                    form: text(row['form / work unit']).toLowerCase(),
                    category: text(row['category']),
                    quantities: {
                        pcs: number(row['pieces (total)']),
                        length: number(row['length (total m)']),
                        area: number(row['area (total m2)']),
                        volume: number(row['volume (total m3)']),
                        cut_length: number(row['cut length (total m)']),
                    },
                    steps: [],
                });
            }
            return;
        }

        if (!operation) { return; }
        if (!product)
        {
            const quantity = quantityOfUnit(row['form / work unit']);
            const per = text(row['per']);
            if (quantity)
            {
                current.element.push({ operation, quantity, amount: number(row['quantity in price unit']),
                    ...(per === 'element' || per === 'area' ? { per, factor: number(row['factor']) } : {}) });
            }
            return;
        }
        const per = text(row['per']) as QuantityKey;
        if (!per) { return; }
        const step = { operation, phase, per, factor: number(row['factor']) };
        if (text(row['component']))
        {
            // the table: per all rows of the product in the component, whichever comes first
            const steps = tableSteps.get(current) ?? new Map<string, Array<RecipeStep>>();
            tableSteps.set(current, steps);
            steps.set(product, [...(steps.get(product) ?? []), step]);
            return;
        }
        // the product row above it: a block can have the same product twice
        const owner = [...current.products].reverse().find(p => p.id === product);
        if (owner) { owner.steps.push(step); }
    });
    // in a table a product's operations go with each of its rows, so combineRows() weighs them back
    tableSteps.forEach((steps, b) => b.products.forEach(p => { p.steps.push(...(steps.get(p.id) ?? [])); }));
    return blocks;
}

/** The recipe of one product that a block has on several rows (framing and blocking of the same
 *  beam): each step weighed by the quantity it works on, so together they cost what the rows do. */
export function combineRows(rows: Array<ComponentSpecProduct>): Array<RecipeStep>
{
    if (rows.length === 1) { return rows[0]!.steps; }
    const steps = new Map<string, RecipeStep>();
    rows.forEach(row => row.steps.forEach(step =>
    {
        const key = `${step.operation}|${step.per}`;
        const total = rows.reduce((sum, r) => sum + r.quantities[step.per], 0);
        const share = total > 0 ? step.factor * row.quantities[step.per] / total : 0;
        const known = steps.get(key);
        steps.set(key, { ...step, factor: (known?.factor ?? 0) + share });
    }));
    return [...steps.values()];
}

/** One recipe for several products: the steps most of them have, each with its median factor. */
export function mergeRecipes(recipes: Array<Array<RecipeStep>>): Array<RecipeStep>
{
    if (recipes.length === 1) { return recipes[0]!; }
    const steps = new Map<string, Array<RecipeStep>>();
    recipes.flat().forEach(step =>
    {
        const key = `${step.operation}|${step.per}`;
        steps.set(key, [...(steps.get(key) ?? []), step]);
    });
    return [...steps.values()]
        .filter(found => found.length * 2 >= recipes.length)
        .map(found =>
        {
            const factors = found.map(s => s.factor).sort((a, b) => a - b);
            const middle = factors.length / 2;
            const median = Number.isInteger(middle) ? (factors[middle - 1]! + factors[middle]!) / 2 : factors[Math.floor(middle)]!;
            return { ...found[0]!, factor: median };
        });
}

/** The material of a line before waste, as the sheet prices a product row: by area when it has
 *  one, else by length, else per piece of its basic unit, else by volume. */
export function materialPrice(row: Record<string, unknown>, q: Record<QuantityKey, number>): number
{
    if (q.area) { return q.area * number(row['price per m2']); }
    if (q.length)
    {
        const stock = number(row['length']) / 1000;
        const perMetre = text(row['price unit']) === 'm' ? number(row['price'])
            : stock > 0 ? number(row['price per base unit']) / stock : 0;
        return q.length * perMetre;
    }
    if (q.pcs) { return q.pcs * number(row['price per base unit']); }
    return q.volume * number(row['price per m3']);
}

const PHASES: ReadonlyArray<CostCategory> = ['material', 'onsite', 'preparation', 'assembly', 'installation', 'finishing'];

/** A published component: what one unit of it costs and takes, as a row of the record dataset
 *  `components` (the components pipeline of ur_house_sketch makes it from component scripts). */
export interface ComponentRecord
{
    id: string;
    unit: string;
    /** The size of the run it was made from, in `unit`. */
    size: number;
    /** m3 per unit, for a mass priced by its volume; 0 when the record has none. */
    volume: number;
    info: Partial<ComponentSpecInfo>;
    /** Per unit, excluding margins. */
    costs: Record<CostCategory, number>;
    hours: Record<CostCategory, number>;
    gwp: [number, number, number];
    products: string;
    makeDb: string;
}

/**
 *  The rows of a component record dataset, by component: columns `component, unit, size`, the
 *  costs per unit by phase (`material, onsite, preparation, assembly, installation, finishing`,
 *  excluding margins), the hours per unit (`hours onsite`, ...), and optionally `volume` (m3 per
 *  unit), `name, group, building_part, rc, gwp a1-a3, gwp a4-c4, gwp d, products, source, make db`.
 *  A row without a component, unit or size is left out and said in `problems`.
 */
export function readComponentRecords(rows: Array<Record<string, unknown>>): { records: Map<string, ComponentRecord>, problems: Array<string> }
{
    const problems: Array<string> = [];
    const records = new Map<string, ComponentRecord>();
    rows.forEach((row, i) =>
    {
        const id = text(row['component']);
        const unit = text(row['unit']);
        const size = number(row['size']);
        if (!id || !unit || !(size > 0))
        {
            problems.push(`component record row ${i + 1}${id ? ` (${id})` : ''}: needs a component, a unit and a size`);
            return;
        }
        if (records.has(id)) { problems.push(`component record '${id}' is there twice: the first counts`); return; }
        const rc = rcOf({ 'Rc (m2K/W)': row['rc'] });
        records.set(id, {
            id, unit, size,
            volume: number(row['volume']),
            info: Object.fromEntries(Object.entries({
                name: text(row['name']), group: text(row['group']), building_part: text(row['building_part']),
                source: text(row['source']), rc: rc ?? undefined,
            }).filter(([, v]) => v !== '' && v !== undefined)) as Partial<ComponentSpecInfo>,
            costs: Object.fromEntries(PHASES.map(p => [p, number(row[p])])) as Record<CostCategory, number>,
            hours: Object.fromEntries(PHASES.map(p => [p, p === 'material' ? 0 : number(row[`hours ${p}`])])) as Record<CostCategory, number>,
            gwp: [number(row['gwp a1-a3']), number(row['gwp a4-c4']), number(row['gwp d'])],
            products: text(row['products']),
            makeDb: text(row['make db']),
        });
    });
    return { records, problems };
}

/**
 *  The components with the published records laid over them: a record gives a component its
 *  costs, hours, CO2 and names, scaled to the component's representative size; what the record
 *  does not have (its products and the work on the element, which complete() and the order list
 *  read) stays the components tab's. A record of a component the tab does not have is one of its
 *  own, sized as the record. A record whose unit differs from the tab's is left out (`problems`).
 */
export function overRecords(blocks: Map<string, ComponentSpec>, records: Map<string, ComponentRecord>): { blocks: Map<string, ComponentSpec>, problems: Array<string> }
{
    const problems: Array<string> = [];
    const out = new Map(blocks);
    records.forEach(r =>
    {
        const tab = blocks.get(r.id);
        if (tab && tab.unit !== r.unit)
        {
            problems.push(`component record '${r.id}' is in ${r.unit}, the make database has it in ${tab.unit}: the record is left out`);
            return;
        }
        const size = tab?.size ?? r.size;
        const scaled = <T extends Record<string, number>>(values: T): T =>
            Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v * size])) as T;
        out.set(r.id, {
            id: r.id,
            unit: r.unit,
            size,
            volume: tab?.volume ?? r.volume * size,
            info: {
                building_part: '', group: '', name: r.id, variantOf: '', rc: null, source: '',
                ...(tab?.info ?? {}),
                ...r.info,
            },
            products: tab?.products ?? [],
            element: tab?.element ?? [],
            costs: scaled(r.costs),
            hours: scaled(r.hours),
            gwp: r.gwp.map(v => v * size) as [number, number, number],
            layout: tab?.layout ?? 'table',
            record: { products: r.products, makeDb: r.makeDb },
        });
    });
    return { blocks: out, problems };
}
