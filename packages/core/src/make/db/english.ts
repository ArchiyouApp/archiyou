/**
 *  make/db/english.ts — the make database in English, also when it was made in Dutch.
 *
 *  The sheet MAKE_DATABASE went from Dutch to English in 2026-12: tabs, headings, values such as
 *  phases and units, named ranges and every id. The core reckons in English only. What still
 *  comes in Dutch is read through the vocabulary (vocabulary.ts, made from the sheet's tab
 *  `translation`):
 *   - a snapshot made of the Dutch sheet (2026-12-01.1 and before): toEnglishSnapshot() rewrites
 *     its table names, headings, the values of the columns that hold names or ids, and its
 *     settings, so it reckons to the cent as the English one;
 *   - an id or key a script still writes in Dutch: english() says what it is now, and the caller
 *     warns once that it was renamed.
 *  A value the vocabulary does not know (a product added after the translation) passes as it is.
 */

import { DUTCH, type VocabularyKind } from './vocabulary';
import type { MakeDbRow, MakeDbSnapshot } from './snapshot';

type Kind = VocabularyKind;

/** The English for a Dutch name of a kind; undefined when the vocabulary does not have it */
export function english(kind: Kind, dutch: string): string | undefined
{
    return (DUTCH[kind] as Record<string, string>)[dutch];
}

/** The English for a name that may be Dutch: the name itself when it is not */
export function toEnglish(kind: Kind, name: string): string
{
    return english(kind, name) ?? name;
}

/** The table names in English: the tab's English name, else the name as it is */
export const tableName = (name: string): string => toEnglish('tab', name);

/** Which kind of name each column holds, by English table and heading: the cells to translate.
 *  A list is a comma separated list of that kind ('SLS, SLS-ALLE'); several kinds are tried in
 *  order (a component row's work unit is a form for a product, a unit for an operation). */
const COLUMN_KINDS: Record<string, Record<string, Array<Kind> | { list: Kind }>> = {
    materials: { material_id: ['material'], application: ['application'], 'price unit': ['unit'] },
    products: {
        product_group: { list: 'product_group' }, product_id: ['product'], application: ['application'], material: ['material'],
        form: ['form'], 'base unit': ['unit'], 'price unit': ['unit'],
    },
    operations: { name: ['operation'], phase: ['phase'], 'work unit': ['unit'] },
    components: {
        component: ['component'], 'variant of': ['component'], 'building part': ['building_part'], 'component group': ['component_group'],
        'size unit': ['unit'], category: ['category'], phase: ['phase'], product: { list: 'product' }, operation: ['operation'],
        'form / work unit': ['form', 'unit'], 'price unit': ['unit'], per: ['quantity'], 'Rc role': ['rc_role'],
    },
};

const cellToEnglish = (value: unknown, how: Array<Kind> | { list: Kind }): unknown =>
{
    if (typeof value !== 'string' || value.trim() === '') { return value; }
    if (!Array.isArray(how))
    {
        return value.split(',').map(v => v.trim()).map(v => toEnglish(how.list, v)).join(', ');
    }
    const v = value.trim();
    const found = how.map(k => english(k, v)).find(e => e !== undefined);
    return found ?? value;
};

/** A table's rows with English headings and the names in its cells in English. `table` is the
 *  English table name; a table the vocabulary has no headings for is returned as it is. */
export function rowsToEnglish(table: string, rows: Array<MakeDbRow>): Array<MakeDbRow>
{
    const headings = (DUTCH as Record<string, Record<string, string>>)[`heading:${table}`];
    if (!headings) { return rows; }
    const kinds = COLUMN_KINDS[table] ?? {};
    return rows.map(row => Object.fromEntries(Object.entries(row).map(([heading, value]) =>
    {
        const h = headings[heading] ?? heading;
        return [h, kinds[h] ? cellToEnglish(value, kinds[h]!) : value];
    })));
}

/** A setting's name in English: a named range of the vocabulary, outputs.<component>.<output>,
 *  operations.<operation>; else as it is */
export function settingName(name: string): string
{
    const exact = english('range', name);
    if (exact) { return exact; }
    const output = /^outputs\.([^.]+)\.([^.]+)$/.exec(name);
    if (output && (english('component', output[1]!) || english('component_output', output[2]!)))
    {
        return `outputs.${toEnglish('component', output[1]!)}.${toEnglish('component_output', output[2]!)}`;
    }
    const operation = /^operations\.(.+)$/.exec(name);
    if (operation) { return `operations.${toEnglish('operation', operation[1]!)}`; }
    return name;
}

/** A setting's value with the names in it in English, by its English name */
function settingValue(name: string, value: unknown): unknown
{
    const rowsOf = (kind: Kind) => Array.isArray(value)
        ? value.map(r => Array.isArray(r) && typeof r[0] === 'string' ? [toEnglish(kind, r[0]), ...r.slice(1)] : r)
        : value;
    if (name === 'outputs.waste' || name === 'settings.waste') { return rowsOf('form'); }
    if (name === 'materials.id') { return rowsOf('material'); }
    const field = /^outputs\.[^.]+\.([^.]+)$/.exec(name)?.[1];
    if (typeof value !== 'string') { return value; }
    if (field === 'products') { return value.split(',').map(v => toEnglish('product', v.trim())).join(', '); }
    if (field === 'group') { return toEnglish('component_group', value.trim()); }
    if (field === 'building_part') { return toEnglish('building_part', value.trim()); }
    return value;
}

/** Settings with English names and the names in their values in English */
export function settingsToEnglish(settings: Record<string, unknown>): Record<string, unknown>
{
    return Object.fromEntries(Object.entries(settings).map(([name, value]) =>
    {
        const en = settingName(name);
        return [en, settingValue(en, value)];
    }));
}

//// WHAT A SCRIPT STILL WRITES IN DUTCH ////

/** Said with every Dutch name a script still uses */
export const RENAMED_SINCE = 'MAKE_DATABASE is English since 2026-12';

/** The warning for a Dutch name a script used: "'hsbwand' is now 'timber_frame_wall' (...)" */
export const renamedNote = (dutch: string, now: string): string => `'${dutch}' is now '${now}' (${RENAMED_SINCE})`;

/**
 *  An id a script wrote, as the English database knows it: the id itself when `known` has it,
 *  else the English of the first kind whose vocabulary has it and `known` has that. `renamed` is
 *  set when it was Dutch, for the caller to warn once. An id nobody knows comes back as it is.
 */
export function englishId(id: string, kinds: Array<Kind>, known: (id: string) => boolean): { id: string, renamed: boolean }
{
    if (typeof id !== 'string' || known(id)) { return { id, renamed: false }; }
    const found = kinds.map(k => english(k, id) ?? english(k, id.trim())).find(en => en !== undefined && en !== id && known(en));
    return found ? { id: found, renamed: true } : { id, renamed: false };
}

/** The quantity keys a script wrote, in English: st, lengte, oppervlak, zaaglengte were renamed
 *  to pcs, length, area, cut_length. `renamed` lists the Dutch keys, for the caller to warn. A key
 *  given both ways adds up. */
export function englishQuantities<Q extends Record<string, unknown>>(quantities: Q): { quantities: Q, renamed: Array<[string, string]> }
{
    const entries = Object.entries(quantities ?? {});
    const renamed = entries
        .map(([k]) => [k, english('quantity', k)] as [string, string | undefined])
        .filter((r): r is [string, string] => r[1] !== undefined && r[1] !== r[0]);
    if (!renamed.length) { return { quantities, renamed }; }
    const out = entries.reduce<Record<string, unknown>>((acc, [k, v]) =>
    {
        const en = english('quantity', k) ?? k;
        acc[en] = en in acc && typeof acc[en] === 'number' && typeof v === 'number' ? (acc[en] as number) + v : v;
        return acc;
    }, {});
    return { quantities: out as Q, renamed };
}

/** A sheet's outputs as a workbook computes them, nested by the parts of their names
 *  ({ marges: { materiaal: 10 }, verlies: [...] }), in English: as settingsToEnglish() */
export function outputsToEnglish(outputs: Record<string, unknown>): Record<string, unknown>
{
    const isNode = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
    const flat = (node: Record<string, unknown>, path: string): Array<[string, unknown]> =>
        Object.entries(node).flatMap(([k, v]) => (isNode(v) ? flat(v, `${path}.${k}`) : [[`${path}.${k}`, v] as [string, unknown]]));
    const english = settingsToEnglish(Object.fromEntries(flat(outputs ?? {}, 'outputs')));
    return Object.entries(english).reduce<Record<string, any>>((out, [name, value]) =>
    {
        const path = name.split('.').slice(1);
        const last = path.pop()!;
        const node = path.reduce((o, key) => (o[key] = isNode(o[key]) ? o[key] : {}), out);
        node[last] = value;
        return out;
    }, {});
}

/** Whether a snapshot was made of the sheet in Dutch: it has the Dutch tables */
export function isDutchSnapshot(snapshot: Pick<MakeDbSnapshot, 'tables'>): boolean
{
    return Object.keys(snapshot.tables ?? {}).some(name => english('tab', name) !== undefined);
}

/** A snapshot in English: a Dutch one rewritten through the vocabulary, an English one as it is.
 *  Nothing else changes: the numbers, the free text (names, descriptions) and the version. */
export function toEnglishSnapshot(snapshot: MakeDbSnapshot): MakeDbSnapshot
{
    if (!snapshot || typeof snapshot !== 'object' || !snapshot.tables || !isDutchSnapshot(snapshot)) { return snapshot; }
    const tables = Object.fromEntries(Object.entries(snapshot.tables).map(([name, rows]) =>
    {
        const en = tableName(name);
        return [en, Array.isArray(rows) ? rowsToEnglish(en, rows) : rows];
    })) as MakeDbSnapshot['tables'];
    return {
        ...snapshot,
        source: { ...snapshot.source, tabs: snapshot.source?.tabs?.map(tableName), skipped: snapshot.source?.skipped?.map(tableName) },
        tables,
        settings: settingsToEnglish(snapshot.settings ?? {}),
    };
}
