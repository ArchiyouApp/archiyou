/**
 *  docs/tableLayout.ts — how wide the columns of a table on a page are, and how high its rows.
 *
 *  All measures are in ems: as a factor of the size of the table's text. A table made smaller has
 *  the same cells in more room, so they are measured once (measureCell()) and laid out per size
 *  (growColumns()).
 *
 *  A cell is one or two blocks of text under each other (a part and, smaller, its product). A block
 *  is cut in pieces that stay whole: after its commas, between its words, or none. Its lines are
 *  its pieces, as many on a line as fit.
 */

import { FONT_CODES, FONT_WIDTHS, FONT_WIDTHS_BOLD } from './fontWidths.generated'

/** The height of a line, as a factor of its text */
export const LINE_HEIGHT = 1.3
/** A character the font does not have comes from another one: wide enough for most */
const OTHER_WIDTH = 0.65
/** Room for the font of a browser, which draws bold a little wider than the PDF */
const MARGIN = 1.03
/** A description (cut between its words) never asks for a column so narrow it takes more lines than this */
const MAX_WORD_LINES = 3
/** How many ways to widen the columns are worked out per step: the ones that promise most */
const MOVES_TRIED = 24
const MAX_STEPS = 200
const EPS = 1e-6

//// TEXT ////

const widthsOf = (widths: ReadonlyArray<number>) => new Map(FONT_CODES.map((code, i) => [code, widths[i]! * MARGIN / 1000] as [number, number]))
const REGULAR = widthsOf(FONT_WIDTHS)
const BOLD = widthsOf(FONT_WIDTHS_BOLD)

/** How wide a text is in the document font, as a factor of its size */
export function textWidth(text: string, bold: boolean = false): number
{
    const widths = bold ? BOLD : REGULAR
    return Array.from(text).reduce((sum, c) => sum + (widths.get(c.codePointAt(0)!) ?? OTHER_WIDTH), 0)
}

/** Where a text may go on on the next line: after its commas, between its words, or nowhere */
export type Wrap = boolean | 'words'

/** A text in a cell, in the pieces that stay whole */
export interface Block
{
    pieces: Array<string>
    /** How wide each piece is, and a space between two (ems of the table's text) */
    widths: Array<number>
    space: number
    /** Its size, as a factor of the table's text */
    size: number
    /** Its pieces are words: see MAX_WORD_LINES */
    words: boolean
}

export function block(text: string, o: { size?: number, bold?: boolean, wrap?: Wrap } = {}): Block
{
    const size = o.size ?? 1
    const pieces = !o.wrap ? [text] : (o.wrap === 'words') ? text.split(/\s+/) : text.split(/(?<=,)\s*/)
    return { pieces, widths: pieces.map(p => textWidth(p, o.bold) * size), space: textWidth(' ', o.bold) * size, size, words: o.wrap === 'words' }
}

/** The pieces on each line of a block in a width: [2, 1] is two on the first, one on the second */
function piecesPerLine(b: Block, width: number): Array<number>
{
    return b.widths.reduce((acc, w, i) =>
    {
        const fits = i > 0 && acc.used + b.space + w <= width + EPS
        if (fits) { acc.lines[acc.lines.length - 1]!++ }
        else { acc.lines.push(1) }
        return { lines: acc.lines, used: fits ? acc.used + b.space + w : w }
    }, { lines: [] as Array<number>, used: 0 }).lines
}

/** The lines of a block in a width */
export function linesOf(b: Block, width: number): Array<string>
{
    return piecesPerLine(b, width).reduce((acc, n) => ({ at: acc.at + n, lines: [...acc.lines, b.pieces.slice(acc.at, acc.at + n).join(' ')] }),
        { at: 0, lines: [] as Array<string> }).lines
}

//// CELLS ////

/** From this width on a cell is this high */
export interface Level { width: number, height: number }

/** The height of `lines` per block */
const heightOf = (blocks: Array<Block>, lines: Array<number>) => blocks.reduce((sum, b, i) => sum + lines[i]! * b.size * LINE_HEIGHT, 0)

export const blocksHeight = (blocks: Array<Block>, width: number): number => heightOf(blocks, blocks.map(b => piecesPerLine(b, width).length))

/** The smallest width for every number of lines a block can have, the narrowest first */
function lineWidths(b: Block): Array<{ width: number, lines: number }>
{
    const longest = Math.max(...b.widths)
    if (b.pieces.length === 1) { return [{ width: longest, lines: 1 }] }
    // a line is a run of pieces, so only their widths matter
    const runs = [...new Set(b.widths.flatMap((_w, from) => b.widths.slice(from).reduce<Array<number>>((acc, w, k) =>
        [...acc, k ? acc[k - 1]! + b.space + w : w], [])))].filter(w => w >= longest - EPS).sort((a, c) => a - c)
    const counted = new Map<number, number>()
    const linesAt = (i: number): number =>
    {
        if (!counted.has(i)) { counted.set(i, piecesPerLine(b, runs[i]!).length) }
        return counted.get(i)!
    }
    /** The first run in which the block takes at most `lines` lines */
    const first = (lines: number, lo: number = 0, hi: number = runs.length - 1): number =>
    {
        if (lo >= hi) { return lo }
        const mid = (lo + hi) >> 1
        return linesAt(mid) <= lines ? first(lines, lo, mid) : first(lines, mid + 1, hi)
    }
    const most = b.words ? Math.min(linesAt(0), MAX_WORD_LINES) : linesAt(0)
    return Array.from({ length: most }, (_v, i) => most - i)
        .map(lines => first(lines)).filter((at, i, all) => i === 0 || at !== all[i - 1])
        .map(at => ({ width: runs[at]!, lines: linesAt(at) }))
}

/** A cell measured: the widths at which it gets lower, the narrowest first */
export function measureCell(blocks: Array<Block>): Array<Level>
{
    const perBlock = blocks.map(lineWidths)
    const least = Math.max(...perBlock.map(levels => levels[0]!.width))
    const widths = [...new Set([least, ...perBlock.flat().map(l => l.width).filter(w => w > least)])].sort((a, b) => a - b)
    return widths
        .map(width => ({ width, height: heightOf(blocks, perBlock.map(levels => levels.reduce((n, l) => (l.width <= width + EPS ? l.lines : n), levels[0]!.lines))) }))
        .filter((level, i, all) => i === 0 || level.height < all[i - 1]!.height - EPS)
}

const heightAt = (levels: Array<Level>, width: number): number =>
    levels.reduce((h, l) => (l.width <= width + EPS ? l.height : h), levels[0]!.height)

//// COLUMNS ////

/** Room to spare goes where it makes the table lowest. Every column starts at the width it needs;
 *  then, step by step, the row and height that save the most for the width they take: all columns
 *  that keep a row high widen together. What is left when nothing gets lower stays left.
 *
 *  @param rows the cells of each row, per column (null: it never sets the height, a badge)
 *  @param widths the room in each column for its text
 *  @param fixed the columns that cannot widen
 *  @param rowHeight the height of a row's text below which it does not get lower */
export function growColumns(rows: Array<Array<Array<Level> | null>>, widths: Array<number>, fixed: Array<boolean>, spare: number, rowHeight: number): Array<number>
{
    // rows with the same cells count once, by how many there are
    const kinds = [...rows.filter(cells => cells.some(c => c && c.length > 1)).reduce((acc, cells) =>
    {
        const key = cells.map(c => (c ?? []).map(l => `${l.width.toFixed(4)}:${l.height.toFixed(3)}`).join(',')).join('|')
        const kind = acc.get(key)
        if (kind) { kind.times++ }
        return kind ? acc : acc.set(key, { cells, times: 1 })
    }, new Map<string, { cells: Array<Array<Level> | null>, times: number }>()).values()]

    const height = (cells: Array<Array<Level> | null>, at: Array<number>) =>
        cells.reduce((h, levels, i) => (levels ? Math.max(h, heightAt(levels, at[i]!)) : h), rowHeight)
    const total = (at: Array<number>) => kinds.reduce((sum, k) => sum + k.times * height(k.cells, at), 0)

    const step = (at: Array<number>, left: number, steps: number): Array<number> =>
    {
        const moves = kinds.flatMap(({ cells, times }) =>
        {
            const now = height(cells, at)
            if (now <= rowHeight + EPS) { return [] }
            const targets = [...new Set([rowHeight, ...cells.flatMap(levels => (levels ?? []).map(l => l.height))])].filter(h => h >= rowHeight - EPS && h < now - EPS)
            return targets.flatMap(target =>
            {
                const needed = cells.map((levels, i) => (!levels || heightAt(levels, at[i]!) <= target + EPS) ? at[i]!
                    : fixed[i] ? Infinity : (levels.find(l => l.height <= target + EPS)?.width ?? Infinity))
                const cost = needed.reduce((sum, w, i) => sum + w - at[i]!, 0)
                return (cost > EPS && cost <= left + EPS) ? [{ needed, cost, promise: times * (now - target) / cost }] : []
            })
        })
        if (!moves.length || steps <= 0) { return at }
        const before = total(at)
        const best = moves.sort((a, b) => b.promise - a.promise).slice(0, MOVES_TRIED)
            .map(m => ({ ...m, gain: (before - total(m.needed)) / m.cost }))
            .reduce((a, b) => (b.gain > a.gain + EPS ? b : a))
        return step(best.needed, left - best.cost, steps - 1)
    }
    return kinds.length ? step(widths, spare, MAX_STEPS) : widths
}
