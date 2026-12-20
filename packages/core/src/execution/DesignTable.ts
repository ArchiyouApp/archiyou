/**
 *  DesignTable.ts
 *      What a calculation of a script gives over a range of inputs, worked out once and read
 *      without running it: the beam a frame needs per span and height of the house, what its
 *      feet bring down.
 *
 *      A table has axes (the inputs that vary: params of the script, arguments of a pipeline,
 *      names of the environment), each with the values it was worked out for, and one result per
 *      combination of them: a row of plain values, as a table of the pipeline gave it.
 *
 *      table.lookup({ SPAN: 4882, 'building.height': 9000 })
 *          // { values: { beam: '70x270', used: 90 }, from: 'neighbour', at: { SPAN: 5000, ... } }
 *
 *     NOTES:
 *          - BETWEEN: a number between two values of its axis takes the WORST of the results
 *            around it, by the column the table names as `worst` (the larger unless it says
 *            'min'). Nothing is interpolated: a result is a design that was checked, a mix of
 *            two is not.
 *          - OUTSIDE: a number outside its axis, a text that is not on it, or a place where the
 *            calculation gave nothing: no result (null). The script itself is then the answer.
 *          - A table is as good as its grid: between two points something can be worse than at
 *            both. Where it is close, run the script.
 *          - CODE: a table says which code it was made from (made.code). After a change of the
 *            script it is of another script, and a lookup runs the script instead.
 *          - FIXED: what the runs went by besides the axes (the other params and arguments, the
 *            names of the environment they read) is kept with the table. It holds only where
 *            those are the same: see differs().
 */

/** A value of an axis or of a result: plain */
export type DesignValue = number | string | boolean | null

/** One input that varies */
export interface DesignAxis
{
    name: string // SPAN, HOUSE_HEIGHT, building.height
    kind: 'param' | 'arg' | 'env' // a param of the script, an argument of the pipeline, a name of the environment
    values: Array<number | string | boolean> // what it was worked out for; numbers ascending
    units?: string
    label?: string
    from?: string // an argument: the name of the environment it takes its value from when not given
    default?: number | string | boolean // an argument or a param: its value when nothing gives one
}

/** One combination of the axes and what it gave */
export interface DesignRow
{
    at: Array<number | string | boolean> // per axis, in their order
    values: Record<string, DesignValue> | null // null: the calculation gave nothing there
    error?: string
}

export interface DesignTableData
{
    name: string // the table of the pipeline it is from, 'bent'
    pipeline: string
    axes: Array<DesignAxis>
    rows: Array<DesignRow>
    worst?: { column: string, order?: 'max' | 'min' } // which of two results counts as the worse
    fixed?: DesignFixed // what every run went by besides the axes
    made?: { at?: string, script?: string, version?: string, code?: string } // when, and of which script; code: designCodeMark() of its code
}

/** A short mark of a script's code. A table made from other code is of another script: it does
 *  not answer for this one (see $component().lookup()). */
export function designCodeMark(code: string): string
{
    const hash = [...String(code ?? '')].reduce((h, c) => Math.imul(h ^ (c.codePointAt(0) as number), 16777619) >>> 0, 2166136261)
    return hash.toString(16).padStart(8, '0')
}

/** The inputs that did not vary: the table is of these values only */
export interface DesignFixed
{
    params: Record<string, DesignValue> // the other params of the script
    paramDefaults?: Record<string, DesignValue> // those of them that were given another value than their default: the default
    args: Record<string, { value: number | string | boolean, from?: string, default?: number | string | boolean, units?: string }> // the other arguments of the pipeline
    env: Record<string, DesignValue> // the names of the environment the runs read; null: it had no value
    envAll?: boolean // a run listed the environment or handed it to a component: any name counts
    envGiven?: Record<string, number | string | boolean> // then: what the environment was given
}

/** What a lookup gives */
export interface DesignLookup
{
    values: Record<string, DesignValue>
    from: 'exact' | 'neighbour' // at a point of the grid, or the worst around it
    at: Record<string, number | string | boolean> // the point of the grid it is from
    considered: number // how many points were around it
}

const same = (a: unknown, b: unknown): boolean => (typeof a === 'number' && typeof b === 'number') ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)) : a === b

/** What is wrong with the data of a table, or null */
export function designTableError(data: any): string | null
{
    if (!data || typeof data !== 'object') { return 'a design table is an object with axes and rows' }
    if (typeof data.name !== 'string' || !data.name) { return 'it has no name' }
    if (!Array.isArray(data.axes) || data.axes.length === 0) { return `'${data.name}' has no axes` }
    const names = data.axes.map((a: any) => a?.name)
    if (names.some((n: any) => typeof n !== 'string' || !n)) { return `'${data.name}' has an axis without a name` }
    if (new Set(names).size !== names.length) { return `'${data.name}' has two axes of the same name` }
    const empty = data.axes.find((a: any) => !Array.isArray(a.values) || a.values.length === 0)
    if (empty) { return `axis '${empty.name}' of '${data.name}' has no values` }
    const unsorted = data.axes.find((a: any) => a.values.every((v: any) => typeof v === 'number') && a.values.some((v: number, i: number) => i > 0 && v <= a.values[i - 1]))
    if (unsorted) { return `the numbers of axis '${unsorted.name}' of '${data.name}' must go up` }
    if (!Array.isArray(data.rows)) { return `'${data.name}' has no rows` }
    const odd = data.rows.find((r: any) => !Array.isArray(r?.at) || r.at.length !== data.axes.length)
    if (odd) { return `a row of '${data.name}' is not at one value per axis` }
    return null
}

/** A design table, read: see the notes above */
export class DesignTable
{
    readonly name: string
    readonly pipeline: string
    readonly axes: Array<DesignAxis>
    readonly rows: Array<DesignRow>
    readonly worst: { column: string, order: 'max' | 'min' } | null
    readonly fixed: DesignFixed | null
    readonly made: DesignTableData['made'] | null

    constructor(data: DesignTableData)
    {
        const error = designTableError(data)
        if (error) { throw new Error(`DesignTable: ${error}.`) }
        this.name = data.name
        this.pipeline = data.pipeline
        this.axes = data.axes.map(a => ({ ...a, values: [...a.values] }))
        this.rows = data.rows.map(r => ({ ...r, at: [...r.at] }))
        this.worst = data.worst ? { column: data.worst.column, order: data.worst.order ?? 'max' } : null
        this.fixed = data.fixed ?? null
        this.made = data.made ?? null
    }

    /** The names of its axes */
    inputs(): Array<string>
    {
        return this.axes.map(a => a.name)
    }

    /** The row at a point of the grid, or null */
    at(point: Array<number | string | boolean>): DesignRow | null
    {
        return this.rows.find(r => r.at.every((v, i) => same(v, point[i]))) ?? null
    }

    /**
     *  The result for these inputs: at a point of the grid that point's, between points the worst
     *  of the ones around it. Null outside the grid, where a point gave nothing, or when an
     *  input is missing (see why()).
     */
    lookup(inputs: Record<string, number | string | boolean>): DesignLookup | null
    {
        const around = this._around(inputs)
        if (typeof around === 'string') { return null }
        // every combination of the values around it, per axis
        const points = around.reduce<Array<Array<number | string | boolean>>>(
            (all, values) => all.flatMap(p => values.map(v => [...p, v])), [[]])
        const rows = points.map(p => this.at(p))
        if (rows.some(r => !r?.values)) { return null }
        // between points only a table that says what worse is can choose
        if (rows.length > 1 && !this._comparable(rows as Array<DesignRow>)) { return null }
        const found = rows as Array<DesignRow & { values: Record<string, DesignValue> }>
        const pick = found.reduce((a, b) => (this._worse(b, a) ? b : a))
        return {
            values: { ...pick.values },
            from: found.length === 1 ? 'exact' : 'neighbour',
            at: Object.fromEntries(this.axes.map((a, i) => [a.name, pick.at[i]])),
            considered: found.length,
        }
    }

    /** Why lookup() gives nothing for these inputs, or null when it gives a result */
    why(inputs: Record<string, number | string | boolean>): string | null
    {
        const around = this._around(inputs)
        if (typeof around === 'string') { return around }
        const points = around.reduce<Array<Array<number | string | boolean>>>(
            (all, values) => all.flatMap(p => values.map(v => [...p, v])), [[]])
        const gap = points.find(p => !this.at(p)?.values)
        if (!gap && points.length > 1 && !this._comparable(points.map(p => this.at(p) as DesignRow)))
        {
            const between = this.axes.filter((_, i) => around[i].length > 1).map(a => `${a.name} ${inputs[a.name]}`).join(', ')
            return this.worst
                ? `${between} is between two values of the table, and column '${this.worst.column}' is no number at each of them`
                : `${between} is between two values of the table, and it does not say which of two results is the worse (worst)`
        }
        if (!gap) { return null }
        const where = this.axes.map((a, i) => `${a.name} ${gap[i]}`).join(', ')
        const error = this.at(gap)?.error
        return `the table has no result at ${where}${error ? `: ${error}` : ''}`
    }

    /**
     *  What of the inputs that did not vary is other than the table was made with, in words; null
     *  when all is the same (or the table kept none). `of` gives the value of an input as it is
     *  now: of a param, of an argument (with how the table's run got it), of a name of the
     *  environment. Undefined from it: nobody says otherwise, so as it was.
     */
    differs(of: {
        param: (name: string) => DesignValue | undefined,
        arg: (name: string, as: DesignFixed['args'][string]) => DesignValue | undefined,
        env: (name: string) => DesignValue | undefined,
        envGiven?: () => Record<string, number | string | boolean>,
    }): string | null
    {
        const fixed = this.fixed
        if (!fixed) { return null }
        const said = (name: string, now: DesignValue | undefined, was: DesignValue) =>
            (now === undefined || same(now, was)) ? null : `${name} is ${now === null ? 'not set' : now}, and the table was made with ${was === null ? 'none' : was}`
        const names = [...new Set([...Object.keys(fixed.envGiven ?? {}), ...Object.keys(of.envGiven?.() ?? {})])].filter(n => !this.axes.some(a => a.name === n))
        return Object.entries(fixed.params).map(([name, was]) => said(name, of.param(name), was)).find(Boolean)
            ?? Object.entries(fixed.args).map(([name, was]) => said(name, of.arg(name, was), was.value)).find(Boolean)
            ?? Object.entries(fixed.env).map(([name, was]) => said(name, of.env(name) ?? null, was)).find(Boolean)
            // any name may have counted: what was given then and what is given now have to agree
            ?? (fixed.envAll ? names.map(name => said(name, of.env(name) ?? null, fixed.envGiven?.[name] ?? null)).find(Boolean) : null)
            ?? null
    }

    /** As plain data, to store */
    toData(): DesignTableData
    {
        return {
            name: this.name, pipeline: this.pipeline,
            axes: this.axes.map(a => ({ ...a, values: [...a.values] })),
            rows: this.rows.map(r => ({ ...r, at: [...r.at], values: r.values ? { ...r.values } : null })),
            ...(this.worst ? { worst: { ...this.worst } } : {}),
            ...(this.fixed ? { fixed: this.fixed } : {}),
            ...(this.made ? { made: { ...this.made } } : {}),
        }
    }

    /** Per axis the values of the grid around an input, or what is wrong in words */
    private _around(inputs: Record<string, number | string | boolean>): Array<Array<number | string | boolean>> | string
    {
        const out: Array<Array<number | string | boolean>> = []
        for (const axis of this.axes)
        {
            const value = inputs?.[axis.name]
            if (value === undefined || value === null) { return `${axis.name} is not given` }
            const exact = axis.values.find(v => same(v, value))
            if (exact !== undefined) { out.push([exact]); continue }
            const numbers = axis.values.filter((v): v is number => typeof v === 'number')
            if (typeof value !== 'number' || numbers.length !== axis.values.length)
            {
                return `${axis.name} ${JSON.stringify(value)} is not in the table (${axis.values.join(', ')})`
            }
            if (value < numbers[0] || value > numbers[numbers.length - 1])
            {
                return `${axis.name} ${value} is outside the table (${numbers[0]} to ${numbers[numbers.length - 1]}${axis.units ? ` ${axis.units}` : ''})`
            }
            const above = numbers.findIndex(v => v > value)
            out.push([numbers[above - 1], numbers[above]])
        }
        return out
    }

    /** Whether the table can say which of these rows is the worst: its worst column is a number in each */
    private _comparable(rows: Array<DesignRow>): boolean
    {
        const column = this.worst?.column
        return column !== undefined && rows.every(r => typeof r?.values?.[column] === 'number')
    }

    /** Whether row a is worse than row b, by the table's worst column; without one the first stays */
    private _worse(a: DesignRow, b: DesignRow): boolean
    {
        if (!this.worst) { return false }
        const x = a.values?.[this.worst.column], y = b.values?.[this.worst.column]
        if (typeof x !== 'number' || typeof y !== 'number') { return false }
        return this.worst.order === 'min' ? x < y : x > y
    }
}

/** Every combination of the values of the axes, in the order a table's rows are in: the last axis fastest */
export function designGrid(axes: Array<Pick<DesignAxis, 'values'>>): Array<Array<number | string | boolean>>
{
    return axes.reduce<Array<Array<number | string | boolean>>>((all, axis) => all.flatMap(p => axis.values.map(v => [...p, v])), [[]])
}
