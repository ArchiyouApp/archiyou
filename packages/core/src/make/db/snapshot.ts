/**
 *  make/db/snapshot.ts — the make database as a file: a snapshot of the product sheet.
 *
 *  The sheet (MAKE_DATABASE) is where people keep the materials, products, operations,
 *  components and settings. A sync (the CLI: `archiyou makedb`) takes the whole sheet as computed:
 *  every tab as a table, every other named range as a value (but the builders' tabs, which get a
 *  layer of their own); checks it against the schema below and writes it as one JSON file with a
 *  version. The core reckons with such a file, never with the live sheet: it needs no
 *  formulas and no Google access, and every result can say which numbers it used.
 *
 *      {
 *        "format": 1,
 *        "version": "2026-11-24.1",
 *        "date": "2026-11-24T14:05:00.000Z",
 *        "source": { "sheet": "1o0_…", "title": "MAKE_DATABASE", "tabs": [...], "skipped": ["builders", "builder_prices", "translation"] },
 *        "tables": { "materials": [{…}], "products": [{…}], "operations": [{…}], "components": [{…}], "settings": [{…}] },
 *        "settings": { "settings.rate_labor": 40, "outputs.margins.material": 10, "outputs.waste": [["beam", 0.1], …], "outputs.timber_frame_wall.costm2": 157.8, … }
 *      }
 *
 *  A table is its rows as records by the sheet's header, as the sheet has them: the core's
 *  readers (materials, products, recipes) take them as they took the sheet's tables. A tab with a
 *  named range tables.<name> is that range, by that name; any other tab is the whole tab, from its
 *  first row with data as the header, by the tab's name (a column without a heading by its letter).
 *  The four tables the core reckons with (MAKE_DB_TABLES) are checked; the others come as they are.
 *  Settings are the sheet's other named ranges by name: a value for a cell, rows for a range.
 *
 *  The sheet was Dutch until 2026-12 (materialen, producten, …): a snapshot made of it then is
 *  read as the English one it translates to (english.ts), so its numbers stay usable.
 */

import { toEnglishSnapshot } from './english';

export const MAKE_DB_FORMAT = 1;

/** The tables the core reckons with, by the name of their named range in the sheet (tables.<name>).
 *  A snapshot has the sheet's other tabs too, by their own names. */
export type MakeDbTableName = 'materials' | 'products' | 'operations' | 'components' | 'recipes';

export type MakeDbRow = Record<string, unknown>;

export interface MakeDbSource
{
    /** The sheet's id */
    sheet: string;
    /** Its title, when the sync could read it */
    title?: string;
    /** The tabs it was read from */
    tabs?: Array<string>;
    /** Tabs left out on purpose (the builders' own prices) */
    skipped?: Array<string>;
}

export interface MakeDbSnapshot
{
    format: number;
    /** Date and number of the day: '2026-11-24.1'. What a script pins, what a result names. */
    version: string;
    /** When the sync read the sheet (ISO 8601) */
    date: string;
    source: MakeDbSource;
    /** The four the core reckons with, and the sheet's other tabs */
    tables: Record<MakeDbTableName, Array<MakeDbRow>> & Record<string, Array<MakeDbRow>>;
    /** The sheet's settings by the name of their named range: a value, or rows of values */
    settings: Record<string, unknown>;
}

/** What a table needs: the column that names a row, and the columns a reader depends on */
interface TableSchema
{
    /** The column that names a row; unique and not empty in every row that has data */
    key: string | null;
    required: Array<string>;
    /** Columns of numbers: a value there that is not a number is a problem */
    numbers?: Array<string>;
    /** A table a snapshot may be without (made before the sheet had it): checked when it is there */
    optional?: boolean;
}

export const MAKE_DB_TABLES: Record<MakeDbTableName, TableSchema> = {
    materials: {
        key: 'material_id',
        required: ['material_id', 'name', 'application', 'density (kg/m3)', 'thermal conductivity λ (W/(m·K))'],
        numbers: ['density (kg/m3)', 'thermal conductivity λ (W/(m·K))'],
    },
    products: {
        key: 'product_id',
        required: ['product_id', 'product_group', 'form', 'material'],
        numbers: ['thickness', 'width', 'height', 'length'],
    },
    operations: {
        key: 'name',
        // time is the norm; the cost per unit is the sheet's: time / 3600 x rate x labour factor
        required: ['name', 'phase', 'work unit', 'time (seconds)', 'cost (EUR per work unit)'],
        numbers: ['time (seconds)', 'cost (EUR per work unit)'],
    },
    // the components tab of the sheet until 2026-12: a component is a script now that publishes its
    // parts (make.componentData()); a snapshot that still has the tab keeps it, nothing reads it
    components: {
        key: null,
        required: ['component'],
        optional: true,
    },
    // what is always done to a product of a form, group or id (since 2026-12; see parts/recipes.ts readRecipes())
    recipes: {
        key: null,   // a form, group or product has a row per operation
        required: ['operation', 'per', 'factor'],
        numbers: ['factor'],
        optional: true,
    },
};

/** The settings a reckoning cannot do without */
export const MAKE_DB_SETTINGS = ['settings.rate_labor', 'settings.labor_factor', 'outputs.margins.material', 'outputs.margins.labor', 'outputs.margins.general'];

export interface MakeDbIssue
{
    level: 'error' | 'warning';
    /** Where: 'products', 'products:sls-38x235', 'settings.rate_labor', 'version' */
    at: string;
    message: string;
}

const text = (v: unknown): string => String(v ?? '').trim();
const isNumber = (v: unknown): boolean => typeof v === 'number' ? Number.isFinite(v) : (text(v) !== '' && Number.isFinite(Number(v)));
const hasData = (row: MakeDbRow): boolean => Object.values(row).some(v => text(v) !== '');

/**
 *  Check a snapshot against the schema. Errors make it unusable (a table or a column a reader
 *  needs is missing, two products with one id); warnings are what a person should look at (a
 *  price that is not a number). Returns every problem found, not only the first.
 */
export function validateSnapshot(snapshot: unknown): Array<MakeDbIssue>
{
    const issues: Array<MakeDbIssue> = [];
    const error = (at: string, message: string) => issues.push({ level: 'error', at, message });
    const warn = (at: string, message: string) => issues.push({ level: 'warning', at, message });
    // a snapshot of the sheet when it was Dutch is checked as the English one it reads as
    const s = (snapshot && typeof snapshot === 'object' ? toEnglishSnapshot(snapshot as MakeDbSnapshot) : snapshot) as Partial<MakeDbSnapshot> | null;

    if (!s || typeof s !== 'object') { error('snapshot', 'not an object'); return issues; }
    if (s.format !== MAKE_DB_FORMAT) { error('format', `format ${String(s.format)}; this core reads format ${MAKE_DB_FORMAT}`); }
    if (!/^\d{4}-\d{2}-\d{2}\.\d+$/.test(text(s.version))) { error('version', `"${text(s.version)}" is not a version like 2026-11-24.1`); }
    if (Number.isNaN(Date.parse(text(s.date)))) { error('date', `"${text(s.date)}" is not a date`); }
    if (!text(s.source?.sheet)) { error('source', 'no sheet'); }

    (Object.keys(MAKE_DB_TABLES) as Array<MakeDbTableName>).forEach(name =>
    {
        const rows = s.tables?.[name];
        const schema = MAKE_DB_TABLES[name];
        if (schema.optional && rows === undefined) { return; }
        if (!Array.isArray(rows) || rows.length === 0) { error(name, 'missing or empty'); return; }
        const columns = new Set(rows.flatMap(r => Object.keys(r ?? {})));
        const missing = schema.required.filter(c => !columns.has(c));
        if (missing.length) { error(name, `no column ${missing.map(c => `"${c}"`).join(', ')}`); return; }

        const seen = new Map<string, number>();
        rows.forEach((row, i) =>
        {
            if (!hasData(row)) { return; }
            const key = schema.key ? text(row[schema.key]) : '';
            const at = key ? `${name}:${key}` : `${name}:row ${i + 1}`;
            if (schema.key)
            {
                // the sheet's own convention: a row without its key is a note (operations ends
                // with an explanation in column B), not part of the table
                if (!key) { warn(at, `no ${schema.key}: a note, not read`); return; }
                else if (seen.has(key)) { error(at, `${schema.key} "${key}" also on row ${seen.get(key)! + 1}`); }
                else { seen.set(key, i); }
            }
            (schema.numbers ?? []).forEach(c =>
            {
                if (text(row[c]) !== '' && !isNumber(row[c])) { warn(at, `${c} "${text(row[c])}" is not a number`); }
            });
        });
    });

    // the sheet's other tabs come as they are: rows of records
    Object.entries(s.tables ?? {}).filter(([name]) => !(name in MAKE_DB_TABLES)).forEach(([name, rows]) =>
    {
        if (!Array.isArray(rows) || rows.some(r => !r || typeof r !== 'object')) { error(name, 'not rows of records'); }
    });

    MAKE_DB_SETTINGS.forEach(name =>
    {
        if (!isNumber(s.settings?.[name])) { error(name, 'missing, or not a number'); }
    });
    return issues;
}

/** The next version for a day, given the versions there are: '2026-11-24.1', then '.2' */
export function nextVersion(date: Date, existing: Array<string> = []): string
{
    const day = date.toISOString().slice(0, 10);
    const numbers = existing.filter(v => v.startsWith(`${day}.`)).map(v => Number(v.slice(day.length + 1))).filter(Number.isFinite);
    return `${day}.${numbers.length ? Math.max(...numbers) + 1 : 1}`;
}

/** Order versions oldest first ('2026-11-24.2' after '2026-11-24.10' is wrong as text) */
export function compareVersions(a: string, b: string): number
{
    const [da, na] = a.split('.');
    const [db, nb] = b.split('.');
    return da === db ? Number(na) - Number(nb) : (da! < db! ? -1 : 1);
}

/**
 *  A snapshot from what a sync read: the tables as rows of cells with their header first, and
 *  the settings as named values. Blank rows go; a cell keeps its value as the sheet computed it.
 */
export function snapshotFromTables(input: {
    version: string;
    date?: Date;
    source: MakeDbSource;
    tables: Record<string, Array<Array<unknown>>>;
    settings: Record<string, unknown>;
}): MakeDbSnapshot
{
    const tables = Object.fromEntries(Object.keys(input.tables).map(name =>
    {
        const [head = [], ...rows] = input.tables[name];
        const columns = head.map(h => text(h));
        const records = rows
            .map(cells => Object.fromEntries(columns.map((c, i) => [c, cells[i] ?? ''] as [string, unknown]).filter(([c]) => c !== '')))
            .filter(hasData);
        return [name, records];
    })) as MakeDbSnapshot['tables'];
    return {
        format: MAKE_DB_FORMAT,
        version: input.version,
        date: (input.date ?? new Date()).toISOString(),
        source: input.source,
        tables,
        settings: input.settings,
    };
}
