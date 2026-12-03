/**
 *  make/pricing/settings.ts — what prices are reckoned with besides the products and the work:
 *  the hourly rate, the labour factor, margins, surcharges, VAT and waste.
 *
 *  The defaults are the make database's (its locality: NL); a run sets its own with
 *  make.settings({ ... }), and a pricing laid over it (a builder's) its own again.
 */

import type { MakeDb } from '../db';

/** The settings prices are reckoned with. Percentages are in % (10 is 10 %), waste as a fraction. */
export interface MakeSettings
{
    /** The currency all prices are in: 'EUR' */
    currency: string;
    /** Where the defaults hold: 'NL' */
    locality: string;
    /** What an hour of work costs, excl. VAT, in `currency` */
    rate: number;
    /** Paid hours per hour of an operation's norm time: the time to fetch, set up, check, clean up */
    labor_factor: number;
    /** On the costs of material and of labour, and on both (general), in % */
    margins: { material: number, labor: number, general: number };
    /** On the subtotal of the project (margins included), each in %: added up, not compounded */
    surcharges: { overhead: number, profit: number, project: number, risk: number, site: number };
    /** VAT in %, on the total */
    vat: number;
    /** Material waste per form, as a fraction: `{ beam: 0.1, board: 0.1, batt: 0.05 }` */
    waste: Record<string, number>;
}

/** A part of the settings, to set: `{ rate: 45, margins: { labor: 15 } }` */
export type SettingsInput = Partial<Omit<MakeSettings, 'margins' | 'surcharges' | 'waste'>> & {
    margins?: Partial<MakeSettings['margins']>;
    surcharges?: Partial<MakeSettings['surcharges']>;
    waste?: Record<string, number>;
};

/** What a make database without settings is reckoned with: the Dutch market of 2026 */
export const SETTINGS_DEFAULTS: MakeSettings = {
    currency: 'EUR',
    locality: 'NL',
    rate: 40,
    labor_factor: 1.5,
    margins: { material: 10, labor: 10, general: 0 },
    surcharges: { overhead: 5, profit: 8, project: 2, risk: 3, site: 2 },
    vat: 21,
    waste: {},
};

const GROUPS = ['margins', 'surcharges', 'waste'] as const;
const TEXTS = ['currency', 'locality'] as const;

/** Where each setting came from, by its path ('rate', 'margins.labor', 'waste.beam') */
export type SettingSources = Record<string, string>;

const number = (v: unknown): number | undefined =>
{
    if (v === '' || v === null || v === undefined) { return undefined; }
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
};

/** The settings of a make database, over the defaults: its settings.* and outputs.* named ranges */
export function settingsOfDb(db: MakeDb): { settings: MakeSettings, sources: SettingSources }
{
    const sources: SettingSources = {};
    const first = (path: string, names: Array<string>): number | undefined =>
    {
        const found = names.map(n => number(db.setting(n))).find(v => v !== undefined);
        if (found !== undefined) { sources[path] = `make db ${db.version}`; }
        return found;
    };
    const text = (path: string, name: string): string | undefined =>
    {
        const v = String(db.setting(name) ?? '').trim();
        if (v) { sources[path] = `make db ${db.version}`; }
        return v || undefined;
    };
    const d = SETTINGS_DEFAULTS;
    const wasteRows = db.setting<unknown>('outputs.waste') ?? db.setting<unknown>('settings.waste');
    const waste = Object.fromEntries((Array.isArray(wasteRows) ? wasteRows : [])
        .filter((row: Array<unknown>) => row?.[0] && number(row[1]) !== undefined)
        .map((row: Array<unknown>) => [String(row[0]).trim().toLowerCase(), number(row[1])!]));
    Object.keys(waste).forEach(form => { sources[`waste.${form}`] = `make db ${db.version}`; });
    const settings: MakeSettings = {
        currency: text('currency', 'settings.currency') ?? d.currency,
        locality: text('locality', 'settings.locality') ?? d.locality,
        rate: first('rate', ['settings.rate_labor']) ?? d.rate,
        labor_factor: first('labor_factor', ['settings.labor_factor']) ?? d.labor_factor,
        margins: {
            material: first('margins.material', ['outputs.margins.material', 'settings.margin_material']) ?? d.margins.material,
            labor: first('margins.labor', ['outputs.margins.labor', 'settings.margin_labor']) ?? d.margins.labor,
            general: first('margins.general', ['outputs.margins.general', 'settings.margin_general']) ?? d.margins.general,
        },
        surcharges: {
            overhead: first('surcharges.overhead', ['outputs.surcharges.overhead', 'settings.overhead_perc']) ?? d.surcharges.overhead,
            profit: first('surcharges.profit', ['outputs.surcharges.profit', 'settings.profit_perc']) ?? d.surcharges.profit,
            project: first('surcharges.project', ['outputs.surcharges.project', 'settings.project_perc']) ?? d.surcharges.project,
            risk: first('surcharges.risk', ['outputs.surcharges.risk', 'settings.risk_perc']) ?? d.surcharges.risk,
            site: first('surcharges.site', ['outputs.surcharges.site', 'settings.site_perc']) ?? d.surcharges.site,
        },
        vat: first('vat', ['outputs.surcharges.vat', 'settings.vat']) ?? d.vat,
        waste,
    };
    // the rest are the defaults
    settingPaths(settings).filter(p => !sources[p]).forEach(p => { sources[p] = 'default'; });
    return { settings, sources };
}

/** Every path of the settings: 'rate', 'margins.labor', 'waste.beam' */
export function settingPaths(settings: MakeSettings): Array<string>
{
    return Object.entries(settings).flatMap(([k, v]) =>
        (GROUPS as ReadonlyArray<string>).includes(k) ? Object.keys(v as object).map(sub => `${k}.${sub}`) : [k]);
}

/**
 *  Settings with `input` laid over them: what it says wins, the rest stays. A key that is no
 *  setting, or a number that is not one (or below zero), is an error that says what there is.
 *  @param source - what to note as the source of what it sets ('settings', a builder's name)
 */
export function applySettings(base: MakeSettings, sources: SettingSources, input: SettingsInput | undefined, source: string, where: string)
    : { settings: MakeSettings, sources: SettingSources }
{
    if (!input) { return { settings: base, sources }; }
    if (typeof input !== 'object' || Array.isArray(input)) { throw new Error(`${where}: give the settings as an object, { rate: 45, margins: { labor: 15 } }`); }
    const settings: MakeSettings = { ...base, margins: { ...base.margins }, surcharges: { ...base.surcharges }, waste: { ...base.waste } };
    const out: SettingSources = { ...sources };
    const known = Object.keys(SETTINGS_DEFAULTS);
    const check = (path: string, value: unknown): number =>
    {
        const n = number(value);
        if (n === undefined || n < 0) { throw new Error(`${where}: ${path} must be a number of 0 or more, not ${JSON.stringify(value)}`); }
        return n;
    };
    Object.entries(input).forEach(([key, value]) =>
    {
        if (value === undefined) { return; }
        if (!known.includes(key)) { throw new Error(`${where}: '${key}' is no setting. There are: ${known.join(', ')}`); }
        if ((TEXTS as ReadonlyArray<string>).includes(key))
        {
            (settings as any)[key] = String(value).trim();
            out[key] = source;
            return;
        }
        if (!(GROUPS as ReadonlyArray<string>).includes(key))
        {
            (settings as any)[key] = check(key, value);
            out[key] = source;
            return;
        }
        if (typeof value !== 'object' || value === null || Array.isArray(value)) { throw new Error(`${where}: ${key} is a group: { ${Object.keys((SETTINGS_DEFAULTS as any)[key]).join(': ..., ') || 'beam'}: ... }`); }
        const group = (settings as any)[key] as Record<string, number>;
        const keys = Object.keys((SETTINGS_DEFAULTS as any)[key]);
        Object.entries(value as Record<string, unknown>).forEach(([sub, v]) =>
        {
            const name = key === 'waste' ? sub.trim().toLowerCase() : sub;
            if (key !== 'waste' && !keys.includes(name)) { throw new Error(`${where}: '${key}.${sub}' is no setting. ${key} has: ${keys.join(', ')}`); }
            group[name] = check(`${key}.${sub}`, v);
            out[`${key}.${name}`] = source;
        });
    });
    return { settings, sources: out };
}
