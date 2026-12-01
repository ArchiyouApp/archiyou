/**
 *  make/db/MakeDb.ts — a snapshot of the product sheet, ready to reckon with.
 *
 *  What a script gets from make.db(): the tables and settings of one snapshot (snapshot.ts), and
 *  which one it is. Checked when it is made: a snapshot with errors is refused, with all of them
 *  in the message; its warnings stay readable on `issues`.
 *
 *      db = make.db()                  // the latest the run was given
 *      db = make.db('2026-11-24.1')    // a pinned one
 *      db.version                      // '2026-11-24.1'
 *      db.table('products')            // rows as the sheet has them
 *      db.setting('settings.rate_labor')
 */

import { settingName, tableName, toEnglishSnapshot } from './english';
import { MAKE_DB_TABLES, validateSnapshot, type MakeDbIssue, type MakeDbRow, type MakeDbSnapshot, type MakeDbTableName } from './snapshot';

export class MakeDb
{
    readonly snapshot: MakeDbSnapshot;
    /** What the check found that does not stop the snapshot from being used */
    readonly issues: Array<MakeDbIssue>;

    constructor(snapshot: MakeDbSnapshot)
    {
        const issues = validateSnapshot(snapshot);
        const errors = issues.filter(i => i.level === 'error');
        if (errors.length)
        {
            const shown = errors.slice(0, 10).map(e => `  ${e.at}: ${e.message}`).join('\n');
            throw new Error(`make.db(): the snapshot ${(snapshot as any)?.version ?? ''} is not usable:\n${shown}`
                + (errors.length > 10 ? `\n  ... and ${errors.length - 10} more` : ''));
        }
        // a snapshot of the sheet when it was Dutch reads as the English one
        this.snapshot = toEnglishSnapshot(snapshot);
        this.issues = issues;
    }

    /** A snapshot from its file's text */
    static fromJSON(json: string): MakeDb
    {
        let parsed: unknown;
        try { parsed = JSON.parse(json); }
        catch (e) { throw new Error(`make.db(): the snapshot is not JSON (${(e as Error).message})`); }
        return new MakeDb(parsed as MakeDbSnapshot);
    }

    /** From the bytes a run was handed as content */
    static fromBytes(bytes: ArrayBuffer | Uint8Array): MakeDb
    {
        return MakeDb.fromJSON(new TextDecoder().decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)));
    }

    get version(): string { return this.snapshot.version; }
    get date(): string { return this.snapshot.date; }
    get source(): MakeDbSnapshot['source'] { return this.snapshot.source; }

    /** The rows of a table, as the sheet has them: one of the four the core reckons with, without
     *  their notes (a row without the table's key, see MAKE_DB_TABLES), or another tab by its name
     *  ('settings'). A Dutch table name ('producten') is read as its English one. */
    table(name: MakeDbTableName | string): Array<MakeDbRow>
    {
        name = tableName(name);
        const rows = this.snapshot.tables[name];
        if (!rows) { throw new Error(`make.db().table('${name}'): no such table; ${this} has: ${this.tables().join(', ')}`); }
        const key = (MAKE_DB_TABLES as Record<string, { key: string | null }>)[name]?.key;
        return key ? rows.filter(r => String(r[key] ?? '').trim() !== '') : rows;
    }

    /** The names of its tables: the four the core reckons with, and the sheet's other tabs */
    tables(): Array<string>
    {
        return Object.keys(this.snapshot.tables);
    }

    /** The names of its settings: the sheet's other named ranges */
    settings(): Array<string>
    {
        return Object.keys(this.snapshot.settings);
    }

    /** A setting by the name of its named range in the sheet: 'settings.rate_labor' */
    setting<T = unknown>(name: string): T | undefined
    {
        return this.snapshot.settings[settingName(name)] as T | undefined;
    }

    /** What a result names to say which numbers it used: 'make-db 2026-12-02.1 (MAKE_DATABASE)' */
    toString(): string
    {
        return `make-db ${this.version}${this.source.title ? ` (${this.source.title})` : ''}`;
    }
}
