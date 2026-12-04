/**
 *  make/parts/recipes.ts — what the make database says about the work on a product and its price.
 *
 *  The recipes table (`tables.recipes`): what is always done to a product, wherever it is used. A
 *  row says it for a form (every beam: `form` beam, `product_group` empty), for a product group
 *  (SLS) or for one product (its id in `product_group`), and how much: an operation is `factor` x
 *  a quantity of the product (`per`): crosscut = 2 x pcs, rip = 1 x cut_length.
 *
 *  The rows of a product's form are its base; those of its groups go over them, the most general
 *  group first, then those of the product itself: the same operation (and per) takes the factor
 *  of the more specific row, another is added, and a factor of 0 takes it out. So a beam is
 *  fetched, cut and positioned, and a spruce beam (SPRUCE) is mitred instead of crosscut.
 *
 *  What depends on how a product is used (tape along seams, the reveals of a window) is not here:
 *  the component script that uses it adds it (make.add()).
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

/** The key of a form's rows in what readRecipes() gives: 'form:beam' */
export const formKey = (form: string): string => `form:${text(form).toLowerCase()}`;

/**
 *  The recipes table: `form, product_group, operation, phase, per, factor` ('', 'SLS', 'crosscut',
 *  'preparation', 'pcs', 2). `product_group` is a group or a product id; a row with only a `form`
 *  is that form's (keyed formKey(form)).
 *
 *  `phaseOf` gives the phase of an operation when a row has none. A row with an unknown `per`, or
 *  without an operation, or without a form or group, is left out and said in `problems`.
 */
export function readRecipes(rows: Array<Record<string, unknown>>, phaseOf: (operation: string) => string = () => ''):
    { recipes: Map<string, Array<RecipeStep>>, problems: Array<string> }
{
    const recipes = new Map<string, Array<RecipeStep>>();
    const problems: Array<string> = [];
    rows.forEach((row, i) =>
    {
        const group = text(row['product_group']);
        const form = text(row['form']);
        const key = group || (form ? formKey(form) : '');
        const operation = text(row['operation']);
        if (!key && !operation) { return; }
        const per = text(row['per']);
        if (!key || !operation || !QUANTITY_KEYS.has(per))
        {
            problems.push(`recipes row ${i + 2}: needs a form or a product_group, an operation and a per (pcs, length, area, volume or cut_length)`);
            return;
        }
        const step: RecipeStep = { operation, phase: text(row['phase']) || phaseOf(operation), per: per as QuantityKey, factor: number(row['factor']) };
        recipes.set(key, [...(recipes.get(key) ?? []), step]);
    });
    return { recipes, problems };
}

/** Steps laid over others: the same operation and per takes the factor of `own`, others are added */
export function overRecipe(recipe: Array<RecipeStep>, own: Array<RecipeStep>): Array<RecipeStep>
{
    const key = (s: RecipeStep) => `${s.operation}|${s.per}`;
    const mine = new Map(own.map(s => [key(s), s]));
    return [...recipe.map(s => mine.get(key(s)) ?? s), ...own.filter(s => !recipe.some(r => key(r) === key(s)))];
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
