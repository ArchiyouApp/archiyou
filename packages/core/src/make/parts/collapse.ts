/**
 *  collapse.ts — a part list without a line for every odd piece.
 *
 *  Some parts come in many sizes: the insulation between studs at uneven distances, the studs
 *  under a gable (each one longer). A line per size makes a long list that says little. So where
 *  a part (one name and product, in one group) comes in more than `limit` sizes, all of it becomes
 *  one line: one letter for all of its pieces, their sizes listed (a size of more pieces with its
 *  count), the pieces counted.
 */

/** A part of a part list: the pieces of one product in one size */
export interface ListPart
{
    keys: Record<string, string>;
    product: string;
    size: Array<number>;
    names: Array<string>;
    shapes: Array<any>;
    /** The sizes of the pieces a collapsed line stands for: one a piece */
    sizes?: Array<Array<number>>;
}

/** How many sizes a part may come in before it goes on one line. Default 4 */
export const COLLAPSE_LIMIT = 4;

/**
 *  The parts, where one (a name and product, in a group) comes in more than `limit` sizes on one
 *  line, at the place of the first of them.
 *  @param nameOf the name a part goes by (as the list writes it)
 *  @param limit false: none collapsed
 */
export function collapseSingles<P extends ListPart>(parts: Array<P>, nameOf: (part: P) => string, limit: number | false = COLLAPSE_LIMIT): Array<P>
{
    if (limit === false || !(limit >= 0)) { return parts; }
    const key = (p: P) => `${Object.values(p.keys).join('|')}|${p.product}|${nameOf(p)}`;
    const groups = parts.reduce((acc, p) => acc.set(key(p), [...(acc.get(key(p)) ?? []), p]), new Map<string, Array<P>>());
    const collapsing = new Map([...groups].filter(([_k, ps]) => ps.length > limit));
    if (!collapsing.size) { return parts; }

    return parts.flatMap(p =>
    {
        const group = collapsing.get(key(p));
        if (!group) { return [p]; }
        if (group[0] !== p) { return []; }
        // a size of each piece, so a size of more pieces is counted
        const sizes = group.flatMap(g => g.shapes.map(() => g.size)).sort((a, b) => a.join('x').localeCompare(b.join('x'), undefined, { numeric: true }));
        return [{ ...p, names: group.flatMap(g => g.names), shapes: group.flatMap(g => g.shapes), sizes }];
    });
}

/** The sizes of a collapsed line: '2× 300×3000×230, 400×3000×230', each once, with its count when
 *  more pieces have it; with `max`, the first `max` of them and '…' (a document wraps the whole
 *  list: see the size column's style) */
export function sizesText(sizes: Array<Array<number>>, max = Infinity): string
{
    const counts = sizes.map(s => s.join('×')).reduce((acc, s) => acc.set(s, (acc.get(s) ?? 0) + 1), new Map<string, number>());
    const unique = [...counts].map(([s, n]) => (n > 1) ? `${n}× ${s}` : s);
    return unique.slice(0, max).join(', ') + (unique.length > max ? ', …' : '');
}
