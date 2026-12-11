/**
 * numbers.ts — a value as a reader of a language writes it: 1123120 is "1.123.120" in Dutch,
 * "1,123,120" in English, "1 123 120" in French and "11,23,120" in Hindi. For the metrics a
 * script shows: the configurator's bar and the editor's metric cards.
 *
 * A number gets the locale's grouping and decimal sign, and at most two decimals (a value
 * under 1 keeps three significant digits instead: 0.01234 → "0,0123"). A string is only
 * touched when it is a bare whole number ("1123120"); anything else is someone's own writing
 * and stays as it is: "A4", "12-14", "007", and also "1.500" (1.5, or a Dutch 1500?) and
 * "12.50" (written with two decimals on purpose). Nothing here throws: an unknown or
 * malformed locale writes the way the runtime does.
 */

/** Decimals a number of 1 or more keeps */
const MAX_FRACTION_DIGITS = 2;
/** Significant digits a number under 1 keeps: 0.0012345 is not "0" */
const SMALL_SIGNIFICANT_DIGITS = 3;
/** Longer digit strings are codes (an id, an article number), not amounts; a double would round them */
const MAX_PLAIN_DIGITS = 15;
/** A whole number, without a leading zero that makes it a code ("007") */
const PLAIN_NUMBER = /^-?(0|[1-9]\d*)$/;

const formatters = new Map<string, Intl.NumberFormat>();

/** A metric's value as text in `locale` (default: the runtime's). Lists are written one value
 *  after the other, each formatted; null and undefined are empty. */
export function formatMetricValue(value:unknown, locale?:string|null):string
{
    if(value === null || value === undefined){ return ''; }
    if(Array.isArray(value)){ return value.map(v => formatMetricValue(v, locale)).join(', '); }
    if(typeof value === 'number'){ return formatLocaleNumber(value, locale); }
    if(typeof value === 'string')
    {
        const n = plainNumber(value);
        return (n === null) ? value : formatLocaleNumber(n, locale);
    }
    return String(value);
}

/** A number in `locale`: its grouping and decimal sign, at most two decimals (three significant
 *  digits under 1). NaN and Infinity as JavaScript writes them. */
export function formatLocaleNumber(value:number, locale?:string|null):string
{
    if(!Number.isFinite(value)){ return String(value); }
    const v = (value === 0) ? 0 : value; // -0 is no "-0"
    return formatter(knownLocale(locale), v !== 0 && Math.abs(v) < 1).format(v);
}

/** The number a string is when it is a bare whole number, else null */
function plainNumber(text:string):number|null
{
    const t = text.trim();
    if(!PLAIN_NUMBER.test(t) || t.replace(/^-/, '').length > MAX_PLAIN_DIGITS){ return null; }
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
}

/** The locale when the runtime has it, else undefined (the runtime's own) */
function knownLocale(locale?:string|null):string|undefined
{
    if(!locale){ return undefined; }
    try
    {
        return Intl.NumberFormat.supportedLocalesOf([locale]).length ? locale : undefined;
    }
    catch
    {
        return undefined; // not a language tag at all
    }
}

function formatter(locale:string|undefined, small:boolean):Intl.NumberFormat
{
    const key = `${locale ?? ''}|${small}`;
    const cached = formatters.get(key);
    if(cached){ return cached; }
    const made = new Intl.NumberFormat(locale, small
        ? { maximumSignificantDigits: SMALL_SIGNIFICANT_DIGITS }
        : { maximumFractionDigits: MAX_FRACTION_DIGITS });
    formatters.set(key, made);
    return made;
}
