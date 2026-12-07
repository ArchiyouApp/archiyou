import { describe, it, expect } from 'vitest'
import { scanContentNeeds, recordsNeeds, datasetId, recordsPath } from '../../../src/modules/contentNeeds'
import { Runner } from '../../../src/runner/Runner'

/** A dataset as the server hands it out (GET /datasets/:keeper/:dataset) */
const DATASET = {
    keeper: 'urbuild',
    dataset: 'builder_times',
    revision: 7,
    records: [
        {
            id: 'a', owner: 'vera', key: 'wall', rev: 2, version: '1.0.0', versionId: 'v1', fulfillment: 'Publish times',
            visibility: 'public', validUntil: null, created: '2026-12-01T10:00:00.000Z',
            values: { COMPONENT: 'wall', ASSEMBLY: 3, EXTRAS: ['crane'] },
            data: { times: [{ phase: 'preparation', hours: 2 }, { phase: 'assembly', hours: 3 }] },
        },
        {
            id: 'b', owner: 'otto', key: 'wall', rev: 1, version: '1.0.0', versionId: 'v1', fulfillment: 'Publish times',
            visibility: 'keeper', validUntil: null, created: '2026-12-01T11:00:00.000Z',
            values: { COMPONENT: 'wall', ASSEMBLY: 4.5 },
            data: { times: [{ phase: 'assembly', hours: 4.5 }] },
        },
    ],
}

const item = (id: string, dataset: unknown = DATASET) => ({
    kind: 'records', id, bytes: new TextEncoder().encode(JSON.stringify(dataset)).buffer, version: String((dataset as any).revision), via: 'public',
})

describe('the datasets a script names', () =>
{
    it('finds every $records() path, once per dataset, in one spelling', () =>
    {
        const code = `
            a = $records('urbuild/builder_times')
            b = $records("URBUILD/Builder Times/vera")
            c = $records(\`archiyou/prices/otto/wall\`)
            d = $records(SOME_VARIABLE)
            e = calc.records('old/style')`
        expect(recordsNeeds(code)).toEqual([
            { kind: 'records', id: 'urbuild/builder_times', reason: 'records' },
            { kind: 'records', id: 'archiyou/prices', reason: 'records' },
        ])
        expect(scanContentNeeds(code).filter(n => n.kind === 'records')).toHaveLength(2)
    })

    it('asks for nothing when a script reads no dataset', () =>
    {
        expect(scanContentNeeds("calc.table('parts', [{ a: 1 }])")).toEqual([])
        // nor for one its comments mention
        expect(recordsNeeds("// prices: $records('archiyou/builders')\n/* $records('a/b') */ x = 1")).toEqual([])
    })

    it('takes a path as an author, a dataset, and an owner and key when given', () =>
    {
        expect(datasetId(' Urbuild / Builder Times ')).toBe('urbuild/builder_times')
        expect(datasetId('builder_times')).toBeNull()
        expect(datasetId('a/b/c')).toBeNull()
        expect(recordsPath('Urbuild/Builder Times')).toEqual({ id: 'urbuild/builder_times', owner: null, key: null })
        expect(recordsPath('urbuild/builder_times/Vera/Wall')).toEqual({ id: 'urbuild/builder_times', owner: 'vera', key: 'wall' })
        expect(recordsPath('builder_times')).toBeNull()
        expect(recordsPath('a/b//c')).toBeNull()
        expect(recordsPath('a/b/c/d/e')).toBeNull()
    })
})

describe('$records() in a run', () =>
{
    const run = async (code: string, content: Record<string, unknown> = { 'records:urbuild/builder_times': item('urbuild/builder_times') }) =>
    {
        const r = await new Runner().load()
        const result: any = await r.execute({ script: { code }, content, outputs: [] } as any)
        return { result, scope: r.getScope('default') as any, runner: r }
    }

    it('reads the dataset the run was given: one row per record, the values as columns, its tables in one', async () =>
    {
        const { result, scope } = await run("T = $records('urbuild/builder_times'); ROWS = T.toData(); PRINTED = T._asciiTable()")
        expect(result.status).toBe('success')
        expect(scope.ROWS).toHaveLength(2)
        expect(scope.ROWS[0]).toMatchObject({ owner: 'vera', key: 'wall', version: '1.0.0', visibility: 'public', COMPONENT: 'wall', ASSEMBLY: 3, EXTRAS: '["crane"]' })
        expect(scope.ROWS[0].tables).toEqual({ times: [{ phase: 'preparation', hours: 2 }, { phase: 'assembly', hours: 3 }] })
        expect(scope.ROWS[1]).toMatchObject({ owner: 'otto', ASSEMBLY: 4.5 })
        // the tables print as their names, and travel as rows
        expect(scope.PRINTED).toContain('│ times ')
        expect(JSON.parse(JSON.stringify(scope.ROWS[1].tables))).toEqual({ times: [{ phase: 'assembly', hours: 4.5 }] })
    })

    it('keeps a record\'s tables as rows in the run, and gives them out as their names', async () =>
    {
        const { result, runner } = await run("calc.table('builders', $records('urbuild/builder_times').toData())")
        expect(result.status).toBe('success')
        const out = (runner.getScope('default') as any).calc.toTableData(['builders']).builders
        expect(out.map((r: any) => [r.owner, r.tables, r.EXTRAS ?? null])).toEqual([['vera', 'times', '["crane"]'], ['otto', 'times', null]])
    })

    it('narrows to an owner, and to their record for a key', async () =>
    {
        const { scope } = await run(`
            VERA = $records('urbuild/builder_times/Vera').toData().map(r => r.owner);
            WALL = $records('urbuild/builder_times/otto/wall').toData().map(r => r.ASSEMBLY);
            NONE = $records('urbuild/builder_times/ann').toData().length;
            ROOF = $records('urbuild/builder_times/otto/roof').toData().length`)
        expect([scope.VERA, scope.WALL, scope.NONE, scope.ROOF]).toEqual([['vera'], [4.5], 0, 0])
    })

    it('reads an empty dataset as a table without rows', async () =>
    {
        const { result, scope } = await run("N = $records('urbuild/nothing').toData().length", { 'records:urbuild/nothing': item('urbuild/nothing', { revision: 0, records: [] }) })
        expect(result.status).toBe('success')
        expect(scope.N).toBe(0)
    })

    it('asks for the dataset when the run was not given it', async () =>
    {
        const { result } = await run("T = $records('Urbuild/Builder Times/vera')", {})
        expect(result.needs?.content).toEqual([{ kind: 'records', id: 'urbuild/builder_times', reason: 'records' }])
    })

    it('refuses a path that is no dataset', async () =>
    {
        const { result } = await run("T = $records('builder_times')", {})
        expect(result.status).toBe('error')
        expect(JSON.stringify(result.errors)).toMatch(/give '<author>\/<dataset>'/)
    })
})
