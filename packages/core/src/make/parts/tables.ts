/**
 *  make/parts/tables.ts — what parts are reckoned with, read once per make database: its
 *  products, operations, materials' densities, recipes and the waste per form.
 */

import type { MakeDb } from '../db';
import { Catalog } from '../catalog/Catalog';
import { toProduct, type Product, type ProductQuantities } from '../catalog/products';
import { readRecipes, quantityOfUnit, overRecipe, formKey, type QuantityKey, type RecipeStep } from './recipes';

const text = (v: unknown): string => String(v ?? '').trim();
const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/** A recipe as a part follows it, and where it came from ('recipes/SLS') */
export interface PartRecipe
{
    steps: Array<RecipeStep>;
    source: string;
}

const known = new WeakMap<MakeDb, MakeTables>();

export class MakeTables
{
    readonly db: MakeDb;
    readonly products: Map<string, Product>;
    readonly operations: Map<string, Record<string, unknown>>;
    private readonly _densities: Map<string, number>;
    private readonly _recipes: Map<string, Array<RecipeStep>>;
    private readonly _waste: Map<string, number>;
    private _catalog: Catalog | null = null;
    /** What reading the recipes table found wrong */
    readonly problems: Array<string>;

    /** The tables of a make database, read once */
    static of(db: MakeDb): MakeTables
    {
        const found = known.get(db);
        if (found) { return found; }
        const tables = new MakeTables(db);
        known.set(db, tables);
        return tables;
    }

    private constructor(db: MakeDb)
    {
        this.db = db;
        this.products = new Map(db.table('products').map(row => { const p = toProduct(row as any); return [p.id, p]; }));
        this.operations = new Map(db.table('operations').map(row => [text(row['name']), row as Record<string, unknown>]));
        this._densities = new Map(db.table('materials').map(row => [text(row['material_id']), num(row['density (kg/m3)'])]));
        const hasRecipes = db.tables().includes('recipes');
        const read = hasRecipes ? readRecipes(db.table('recipes') as Array<Record<string, unknown>>, op => text(this.operations.get(op)?.['phase']))
            : { recipes: new Map<string, Array<RecipeStep>>(), problems: [] };
        this._recipes = read.recipes;
        this.problems = read.problems;
        const waste = db.setting<unknown>('outputs.waste') ?? db.setting<unknown>('settings.waste');
        this._waste = new Map((Array.isArray(waste) ? waste : [])
            .filter((row: Array<unknown>) => row?.[0])
            .map((row: Array<unknown>) => [text(row[0]).toLowerCase(), num(row[1])] as [string, number]));
    }

    catalog(): Catalog
    {
        return this._catalog ??= new Catalog(this.db);
    }

    /** A number setting of the make database, or `fallback` */
    setting(name: string, fallback: number): number
    {
        const v = Number(this.db.setting<unknown>(name));
        return Number.isFinite(v) ? v : fallback;
    }

    /** Waste as a fraction for a form ('beam'), 0 when the database has none */
    waste(form: string): number
    {
        return this._waste.get(text(form).toLowerCase()) ?? 0;
    }

    /** The recipe of a product: the rows of its form, with those of its groups over them (the most
     *  general group first) and its own over those (see recipes.ts). A part told to follow another
     *  product (`{ recipe }`) takes that one's. Null when the table has none for it. */
    recipe(product: Product, follow = ''): PartRecipe | null
    {
        const like = follow && follow !== product.id ? this.products.get(follow) : undefined;
        const of = like ?? product;
        const layers = [of.form ? formKey(of.form) : '', ...[...of.groups].reverse(), of.id]
            .filter(Boolean)
            .map(key => ({ key, steps: this._recipes.get(key) }))
            .filter(l => l.steps);
        if (!layers.length) { return null; }
        const steps = layers.reduce<Array<RecipeStep>>((acc, l) => overRecipe(acc, l.steps!), []).filter(s => s.factor !== 0);
        return { steps, source: `recipes/${layers.map(l => l.key.replace(/^form:/, '')).join('+')}` };
    }

    /** The phase of an operation ('installation'), or '' */
    phase(operation: string): string
    {
        return text(this.operations.get(operation)?.['phase']);
    }

    /** The quantity an operation's work unit is counted in ('pcs' → pcs, 'm' → length) */
    unitOf(operation: string): QuantityKey | null
    {
        return quantityOfUnit(this.operations.get(operation)?.['work unit']);
    }

    /** Seconds per unit of work, as the make database's norm */
    seconds(operation: string): number
    {
        return num(this.operations.get(operation)?.['time (seconds)']);
    }

    /** kg of a quantity of a product: its volume x density (the product's, else its material's),
     *  else its mass per piece of its basic unit */
    weightOf(product: Product, q: ProductQuantities): number
    {
        const row = product.row;
        const density = num(row['density (kg/m3)']) || num(this._densities.get(text(row['material'])));
        if (num(q.volume) > 0 && density > 0) { return num(q.volume) * density; }
        const mass = num(row['mass (kg)']);
        if (!mass) { return 0; }
        if (num(q.pcs) > 0 && product.measure === 'piece') { return num(q.pcs) * mass; }
        const [a, b] = product.stock;
        if (product.measure === 'linear' && num(q.length) > 0 && Number.isFinite(a!)) { return num(q.length) * 1000 / a! * mass; }
        if (product.measure === 'sheet' && num(q.area) > 0 && Number.isFinite(a! * b!)) { return num(q.area) * 1e6 / (a! * b!) * mass; }
        return num(q.pcs) * mass;
    }

    /** kg of a volume (m3) of a material, by its density; 0 when it has none */
    materialWeight(material: string, volume: number): number
    {
        return num(this._densities.get(material)) * volume;
    }
}
