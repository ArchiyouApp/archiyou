/**
 *  style.ts
 *      Helpers for TableStyle, shared by the calc Table and the views that show its data.
 */

import type { CellStyle, TableStyle } from './types';

/** The style of a body cell: its column's look (without the width) with the cell's own on top */
export function cellStyleOf(style:TableStyle|null|undefined, rowIndex:number, column:string):CellStyle
{
    const { width, ...col } = style?.columns?.[column] ?? {};
    return { ...col, ...(style?.cells?.[rowIndex]?.[column] ?? {}) };
}

/** CSS declarations for a cell style. Colours are checked, as they come from the script or a sheet. */
export function styleDeclarations(style:CellStyle & { width?:number }, numeric:boolean):Array<string>
{
    const color = (c?:string) => (c && /^#[0-9a-f]{3,8}$/i.test(c)) ? c : undefined;
    const fill = color(style.fill);
    // text on a fill without its own colour: pick dark or light so it stays readable in dark mode too
    const text = color(style.color) ?? (fill ? contrastText(fill) : undefined);
    const align = style.align ?? (numeric ? 'right' : undefined);
    return [
        fill ? `background: ${fill}` : '',
        text ? `color: ${text}` : '',
        style.bold === true ? 'font-weight: 600' : style.bold === false ? 'font-weight: 400' : '',
        style.italic ? 'font-style: italic' : '',
        (align && ['left', 'center', 'right'].includes(align)) ? `text-align: ${align}` : '',
        (typeof style.width === 'number' && style.width > 0) ? `min-width: ${Math.round(style.width)}px` : '',
    ].filter(Boolean);
}

/** Black or white text, whichever reads better on a '#rrggbb' fill */
export function contrastText(fill:string):string
{
    const hex = fill.length <= 5 ? [...fill.slice(1, 4)].map(c => c + c).join('') : fill.slice(1, 7);
    const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) > 0.55 ? '#1a1a1a' : '#ffffff';
}

/** The locale if the runtime knows it, else undefined (the viewer's own) */
export function validLocale(locale?:string):string|undefined
{
    if(!locale){ return undefined; }
    try
    {
        return Intl.NumberFormat.supportedLocalesOf([locale]).length ? locale : undefined;
    }
    catch
    {
        return undefined;
    }
}

/** Gives each distinct cell look a class name and collects the CSS for them, so cells need no
 *  inline styles (the data panel, a table's HTML page) */
export class StyleClasses
{
    private _byKey = new Map<string, string>();
    private _rules:Array<string> = [];

    /** The class for a style ('' for none); widths in px */
    get(style:(CellStyle & { width?:number })|undefined, numeric = false):string
    {
        const decls = styleDeclarations(style ?? {}, numeric);
        if(decls.length === 0){ return ''; }
        const key = decls.join(';');
        if(!this._byKey.has(key))
        {
            const name = `s${this._byKey.size}`;
            this._byKey.set(key, name);
            // doubled class to win over the default th/td/tfoot rules
            this._rules.push(`.${name}.${name} { ${key} }`);
        }
        return this._byKey.get(key)!;
    }

    css():string
    {
        return this._rules.join('\n');
    }
}
