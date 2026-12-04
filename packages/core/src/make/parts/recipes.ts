/**
 *  make/parts/recipes.ts — what the make database says about the work on a product and its price.
 *
 *  The recipes table (`tables.recipes`): what is always done to a product of a group, wherever it
 *  is used. Its rows say how much: an operation is `factor` x a quantity of the product (`per`):
 *  crosscut = 2 x pcs, rip = 1 x cut_length. What depends on how a product is used (tape along
 *  seams, the reveals of a window) is not here: the component script that uses it adds it
 *  (make.add()).
 */

/** A quantity of a part, in the units of the make database: pieces, m, m2, m3, m sawn. */
export type QuantityKey = 'pcs' | 'length' | 'area' | 'volume' | 'cut_length';

const UNIT_QUANTITY: Record<string, QuantityKey> = { pcs: 'pcs', m: 'length', m2: 'area', m3: 'volume' };

/** One operation of a product's recipe: factor x the product's quantity `per`. */
export interface RecipeStep
{
    operation: string;
    /** The phase it counts in: onsite, preparation, assembly, installation, finishing. */
    phase: string;
    per: QuantityKey;
    factor: number;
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
 *  The recipes table: `product_group, operation, phase, per, factor` ('SLS', 'crosscut',
 *  'preparation', 'pcs', 2). A row may name a product id or a form ('beam') instead of a group.
 *
 *  By group, product id or form; `phaseOf` gives the phase of an operation when a row has none.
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

/** The material of a quantity of a product before waste, as the make database prices a product
 *  row: by area when it has one, else by length, else per piece of its basic unit, else by volume. */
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
