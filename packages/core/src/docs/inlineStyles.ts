/**
 *  inlineStyles.ts
 *
 *  The style sheets in a drawing, written as attributes on its elements.
 *
 *  svg2pdf looks every property of every element up in all rules of all style sheets. A drawing of
 *  10,000 lines took it 14 seconds, nearly all of that in the DOM of jsdom, while those lines have a
 *  handful of classes between them. Here the rules are worked out once for every combination of tag,
 *  classes and what they are in, and the sheets taken out: then there is nothing left to look up.
 *
 *  The outcome is the same because svg2pdf takes a value from the sheet before one from an attribute.
 *  An inline `style="..."` comes before both, and stays as it is.
 */

interface Declaration
{
    property:string
    value:string
    important:boolean
}

interface StyleRule
{
    selector:string
    /** Ids, classes and tags in the selector: the one with more of the first wins */
    weight:number
    declarations:Array<Declaration>
}

/** Tags, classes, ids and what they are in. What those select follows from the names alone, which
 *  is what makes one answer good for every element with the same ones. */
const PLAIN_SELECTOR = /^[\w\s.#*>-]+$/;

/** Write the rules of the style sheets in an SVG on its elements, and take the sheets out. Leaves the
 *  SVG as it is when a selector asks for more than names (`:first-child`, `[href]`), or a sheet can
 *  not be read: svg2pdf knows those itself. */
export function inlineStyles(svg:Element):void
{
    const sheets = [...svg.querySelectorAll('style')];
    if(!sheets.length || svg.querySelector('link')){ return; }
    const read = sheets.map(sheet => parseRules(svg.ownerDocument, sheet.textContent ?? ''));
    if(read.includes(null)){ return; }
    const rules = read.flatMap(parsed => parsed!);
    if(rules.some(rule => !PLAIN_SELECTOR.test(rule.selector))){ return; }

    const byId = rules.some(rule => rule.selector.includes('#'));
    const kinds = new Map<string, number>();                    // what an element is and is in -> its number
    const kindOf = new Map<Element|null, number>();
    const styles:Array<Array<[string, string]>> = [];

    [svg, ...svg.querySelectorAll('*')].forEach(el =>
    {
        const key = [kindOf.get(el.parentElement) ?? -1, el.tagName, el.getAttribute('class') ?? '', byId ? el.id : ''].join('|');
        if(!kinds.has(key))
        {
            kinds.set(key, styles.length);
            styles.push(styleOf(el, rules));
        }
        const kind = kinds.get(key)!;
        kindOf.set(el, kind);
        styles[kind].forEach(([property, value]) => el.setAttribute(property, value));
    });
    sheets.forEach(sheet => sheet.remove());
}

/** The rules of a style sheet, one per selector, read by the DOM: it knows shorthands. Null when it
 *  does not read them: jsdom only does in a document with a window, see PDFExporter.loadDomForNode() */
function parseRules(doc:Document, css:string):Array<StyleRule>|null
{
    // in a document of its own, as svg2pdf does: a page should not see these rules pass by
    const own = doc.implementation.createHTMLDocument('');
    const el = own.createElement('style');
    el.textContent = css;
    own.body.appendChild(el);
    if(!el.sheet){ el.remove(); return null; }
    const rules = [...el.sheet.cssRules] as Array<CSSStyleRule>;
    const parsed = rules
        .filter(rule => rule.selectorText !== undefined)        // no @media or @font-face
        .flatMap(rule =>
        {
            const declarations = [...rule.style]
                .map(property => ({ property, value: rule.style.getPropertyValue(property), important: rule.style.getPropertyPriority(property) === 'important' }))
                .filter(d => d.value !== '');
            return rule.selectorText.split(',').map(s => s.trim()).map(selector => ({ selector, weight: weightOf(selector), declarations }));
        });
    el.remove();
    return parsed;
}

function weightOf(selector:string):number
{
    const count = (what:RegExp) => (selector.match(what) ?? []).length;
    return count(/#[\w-]+/g) * 1e6 + count(/\.[\w-]+/g) * 1e3 + count(/(^|[\s>])[a-zA-Z][\w-]*/g);
}

/** What the rules make of an element: per property the important one, then the more specific selector,
 *  then the last */
function styleOf(el:Element, rules:Array<StyleRule>):Array<[string, string]>
{
    const won = rules
        .filter(rule => el.matches(rule.selector))
        .flatMap(rule => rule.declarations.map(d => ({ ...d, weight: rule.weight })))
        .reduce((best, d) =>
        {
            const now = best.get(d.property);
            const loses = now && (now.important !== d.important ? now.important : now.weight > d.weight);
            return loses ? best : best.set(d.property, d);
        }, new Map<string, Declaration & { weight:number }>());
    return [...won.values()].map(d => [d.property, d.value]);
}
