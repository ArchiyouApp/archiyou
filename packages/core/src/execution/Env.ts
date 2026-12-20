/**
 *  Env.ts
 *      The environment of a run: what a script needs to know about where its model stands and
 *      what it is part of, and that no single script owns. Where the site is, how high the
 *      building is that a frame stands in.
 *
 *      $env.set({ 'site.country': 'NL', 'building.height': 9000 });   // the house says it once
 *      frame = $component('./frame').pipeline('struct').docs();      // every component under it reads it
 *
 *      $env.get('building.height');   // in the frame: 9000
 *
 *      A param changes the model and shows in the Parameters panel. An argument of a pipeline
 *      ($pipeline().arg()) is what one calculation asks for. The environment is what many scripts
 *      ask for, given once: by the script on top, a request (`env`) or the command line (--env).
 *
 *     NOTES:
 *          - Names are words with dots, like 'building.height': the first word says what it is
 *            about. Values are plain: a number, a text or true/false.
 *          - Some names are known (ENV_KEYS): they have a meaning, a unit and often a value to
 *            assume when nobody gave one. Any other name can be set and read too.
 *          - A component gets the environment of the script that asks for it, as it is at that
 *            moment. What a component sets is for itself and the components under it.
 */

import { MM_PER_UNIT } from '../units/UnitConverter'
import type { ModelUnits } from '../modeler/types'
import type { EnvKey, EnvPrimitive, EnvValue } from './types'

/** The names with a meaning of their own. `default` is what to assume when nobody gave a value:
 *  on the large side for a house, since a larger building catches more wind and carries more */
export const ENV_KEYS: Array<EnvKey> = [
    { name: 'site.country', type: 'text', label: 'Country', description: 'Two letters, like NL: the rules and national annexes that apply' },
    { name: 'site.place', type: 'text', label: 'Place', description: 'The town or village' },
    { name: 'site.lat', type: 'number', units: '°', label: 'Latitude', min: -90, max: 90 },
    { name: 'site.lon', type: 'number', units: '°', label: 'Longitude', min: -180, max: 180 },
    { name: 'site.altitude', type: 'number', units: 'm', label: 'Altitude', description: 'Above sea level' },
    { name: 'building.use', type: 'text', label: 'Use of the building', default: 'house' },
    { name: 'building.width', type: 'number', units: 'mm', label: 'Width of the building', description: 'Across the ridge', default: 8000, min: 0 },
    { name: 'building.depth', type: 'number', units: 'mm', label: 'Depth of the building', description: 'Along the ridge', default: 12000, min: 0 },
    { name: 'building.height', type: 'number', units: 'mm', label: 'Height of the building', description: 'Ground to ridge', default: 9000, min: 0 },
    { name: 'building.storeys', type: 'number', label: 'Storeys', description: 'Floors people live on, the one under the roof included', default: 2, min: 1 },
];

const NAME = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/;

const show = (value: unknown): string => (typeof value === 'number' || value === undefined) ? String(value) : JSON.stringify(value) ?? String(value);

/** A value the environment can hold: a (finite) number, a text or true/false */
export function isEnvPrimitive(value: unknown): value is EnvPrimitive
{
    return typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
}

/** The known name, or null */
export function envKey(name: string): EnvKey | null
{
    return ENV_KEYS.find(k => k.name === name) ?? null;
}

/** What is wrong with a name, or null */
function problemWithName(name: unknown): string | null
{
    return (typeof name === 'string' && NAME.test(name))
        ? null
        : `${show(name)} is not a name of the environment. Names are words with a dot in between, like 'building.height'`;
}

/** What is wrong with a value under a name, or null */
function problemWithValue(name: string, value: unknown): string | null
{
    if (!isEnvPrimitive(value)) { return `'${name}': ${show(value)} is not a number, a text or true/false`; }
    const key = envKey(name);
    if (!key) { return null; }
    const type = (key.type === 'text') ? 'string' : key.type;
    if (typeof value !== type) { return `'${name}' (${key.label}) is a ${key.type}, got ${show(value)}`; }
    if (typeof value === 'number' && ((key.min !== undefined && value < key.min) || (key.max !== undefined && value > key.max)))
    {
        const range = (key.min !== undefined && key.max !== undefined) ? `${key.min} to ${key.max}`
            : (key.min !== undefined) ? `${key.min} or more` : `at most ${key.max}`;
        return `'${name}' (${key.label}) is ${range}, got ${value}`;
    }
    return null;
}

/** A number in other units of length: 9000 mm is 9 m. As it is when either unit is not a length */
export function convertEnvLength(value: number, from?: string, to?: string): number
{
    const perFrom = MM_PER_UNIT[from as ModelUnits];
    const perTo = MM_PER_UNIT[to as ModelUnits];
    return (from === to || perFrom === undefined || perTo === undefined) ? value : value * perFrom / perTo;
}

/** The environment of one run, as `$env` gives it.
 *
 *  @example
 *  $env.set({ 'site.country': 'NL', 'building.height': $HEIGHT });
 *  print($env.get('building.depth'));      // 12000: nobody gave it, this is what to assume
 *  print($env.given('building.depth'));    // false
 */
export class Env
{
    private _values: Map<string, EnvPrimitive>
    private _read: Set<string> = new Set() // the names this run asked for
    private _readAll = false // it listed them all, or handed them to a component

    /** @param given  values by name, from the request or the script that asks for a component */
    constructor(given: Record<string, unknown> = {})
    {
        this._values = new Map();
        this.set(given ?? {});
    }

    /** The value under a name: what was given, else what to assume for a known name, else the
     *  fallback.
     *
     *  @param name      like 'building.height'
     *  @param fallback  what to give when it has no value at all
     *
     *  @example
     *  height = $env.get('building.height');           // 9000 unless someone gave another
     *  zone = $env.get('site.windArea', 'II');         // a name of your own, with a fallback
     */
    get(name: string, fallback?: EnvPrimitive): EnvPrimitive | undefined
    {
        this._read.add(name);
        return this._values.get(name) ?? envKey(name)?.default ?? fallback;
    }

    /** Whether someone gave a value under this name. False for a value that is only assumed.
     *
     *  @example
     *  if(!$env.given('building.height')){ print('The height of the building is assumed') }
     */
    given(name: string): boolean
    {
        this._read.add(name);
        return this._values.has(name);
    }

    /** Give values, for the rest of this script and the components it asks for after this.
     *  `null` takes a value away again.
     *
     *  @param values  values by name, or one name
     *  @param value   its value, with one name
     *  @returns The environment.
     *
     *  @example
     *  $env.set({ 'site.country': 'NL', 'building.depth': $DEPTH });
     *  $env.set('building.height', 9000);
     */
    set(values: Record<string, unknown> | string, value?: unknown): this
    {
        const pairs = (typeof values === 'string') ? [[values, value] as [string, unknown]] : Object.entries(values ?? {});
        const problems = pairs
            .map(([name, v]) => problemWithName(name) ?? ((v === null || v === undefined) ? null : problemWithValue(name, v)))
            .filter((p): p is string => p !== null);
        if (problems.length > 0)
        {
            throw new Error(`$env.set(): ${problems.join('; ')}`);
        }
        pairs.forEach(([name, v]) => (v === null || v === undefined) ? this._values.delete(name) : this._values.set(name, v as EnvPrimitive));
        return this;
    }

    /** One name with its value, what it means and whether it was given. Null for a name that is
     *  not known and has no value.
     *
     *  @example
     *  h = $env.entry('building.height');
     *  print(`${h.label}: ${h.value} ${h.units}${h.given ? '' : ' (assumed)'}`);
     */
    entry(name: string): EnvValue | null
    {
        this._read.add(name);
        return this.entryOf(name);
    }

    /** entry() for the runner itself: what it looks up is not what the script read
     *  @internal */
    entryOf(name: string): EnvValue | null
    {
        const key = envKey(name);
        const value = this._values.get(name) ?? key?.default;
        if (!key && value === undefined) { return null; }
        return {
            name,
            type: key?.type ?? ((typeof value === 'number') ? 'number' : (typeof value === 'boolean') ? 'boolean' : 'text'),
            label: key?.label ?? name,
            ...(key?.units !== undefined ? { units: key.units } : {}),
            ...(key?.description !== undefined ? { description: key.description } : {}),
            ...(value !== undefined ? { value } : {}),
            given: this._values.has(name),
        };
    }

    /** Every known name and every name that was given, with its value: for a table in a report
     *  that says what the calculation went by.
     *
     *  @example
     *  $env.all().filter(e => e.value !== undefined)
     *      .forEach(e => print(`${e.label}: ${e.value} ${e.units ?? ''}${e.given ? '' : ' (assumed)'}`));
     */
    all(): Array<EnvValue>
    {
        const own = [...this._values.keys()].filter(name => !envKey(name)).sort((a, b) => a.localeCompare(b));
        this._readAll = true;
        return [...ENV_KEYS.map(k => k.name), ...own].map(name => this.entryOf(name) as EnvValue);
    }

    /** What was given, by name: what a component under this script starts with
     *  @internal */
    values(): Record<string, EnvPrimitive>
    {
        return Object.fromEntries([...this._values.entries()].sort(([a], [b]) => a.localeCompare(b)));
    }

    /** values() for a component under this script: from here on any name may have been read
     *  @internal */
    handDown(): Record<string, EnvPrimitive>
    {
        this._readAll = true;
        return this.values();
    }

    /** What the run asked of it: each name with its value (null: none), and whether it may
     *  have been any name. A table worked out ahead holds only for the same values of these.
     *  @internal */
    wasRead(): { names: Record<string, EnvPrimitive | null>, all: boolean }
    {
        const names = [...this._read].sort((a, b) => a.localeCompare(b));
        return { names: Object.fromEntries(names.map(n => [n, this._values.get(n) ?? envKey(n)?.default ?? null])), all: this._readAll };
    }
}
