/**
 *  collapse.ts — a part list without a line for every odd piece.
 *
 *  Some parts come in many sizes of one each: the insulation between studs at uneven distances,
 *  the studs under a gable (each one longer). A line per size makes a long list that says little.
 *  So where a part (one name and product, in one group) comes in more than `limit` sizes, its sizes
 *  of one piece each become one line: one letter for all of them, their sizes listed, the pieces
 *  counted. Sizes of more pieces keep their own line.
 */

/** A part of a part list: the pieces of one product in one size */
export interface ListPart
{
    keys: Record<string, string>;
    product: string;
    size: Array<number>;
    names: Array<string>;
    shapes: Array<any>;
    /** The sizes of the parts a collapsed line stands for */
    sizes?: Array<Array<number>>;
}

/** How many sizes a part may come in before its single pieces go on one line. Default 4 */
export const COLLAPSE_LIMIT = 4;

/**
 *  The parts, where one (a name and product, in a group) comes in more than `limit` sizes with
 *  its single pieces on one line, at the place of the first of them.
 *  @param nameOf the name a part goes by (as the list writes it)
 *  @param limit false: none collapsed
 */
export function collapseSingles<P extends ListPart>(parts: Array<P>, nameOf: (part: P) => string, limit: number | false = COLLAPSE_LIMIT): Array<P>
{
    if (limit === false || !(limit >= 0)) { return parts; }
    const key = (p: P) => `${Object.values(p.keys).join('|')}|${p.product}|${nameOf(p)}`;
    // a group of more than `limit` sizes: its parts of one piece each go on one line (two at least)
    const sizes = parts.reduce((acc, p) => acc.set(key(p), (acc.get(key(p)) ?? 0) + 1), new Map<string, number>());
    const singles = parts.filter(p => p.shapes.length === 1).reduce((acc, p) => acc.set(key(p), [...(acc.get(key(p)) ?? []), p]), new Map<string, Array<P>>());
    const collapsing = new Map([...singles].filter(([k, ps]) => sizes.get(k)! > limit && ps.length > 1));
    if (!collapsing.size) { return parts; }

    return parts.flatMap(p =>
    {
        const group = p.shapes.length === 1 ? collapsing.get(key(p)) : undefined;
        if (!group) { return [p]; }
        if (group[0] !== p) { return []; }
        const sizes = group.map(g => g.size).sort((a, b) => a.join('x').localeCompare(b.join('x'), undefined, { numeric: true }));
        return [{ ...p, names: group.flatMap(g => g.names), shapes: group.flatMap(g => g.shapes), sizes }];
    });
}

/** The sizes of a collapsed line: '300×3000×230, 400×3000×230', each once; with `max`, the first
 *  `max` of them and '…' (a document wraps the whole list: see the size column's style) */
export function sizesText(sizes: Array<Array<number>>, max = Infinity): string
{
    const unique = [...new Set(sizes.map(s => s.join('×')))];
    return unique.slice(0, max).join(', ') + (unique.length > max ? ', …' : '');
}
