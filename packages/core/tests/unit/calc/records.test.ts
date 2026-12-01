import { describe, it, expect } from 'vitest'
import { scanContentNeeds, recordsNeeds, datasetId } from '../../../src/modules/contentNeeds'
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
    it('finds every calc.records() name, once, in one spelling', () =>
    {
        const code = `
            a = calc.records('urbuild/builder_times')
            b = calc.records("URBUILD/Builder Times", { table: 'times' })
            c = calc.records(\`archiyou/prices\`)
            d = calc.records(SOME_VARIABLE)`
        expect(recordsNeeds(code)).toEqual([
            { kind: 'records', id: 'urbuild/builder_times', reason: 'records' },
            { kind: 'records', id: 'archiyou/prices', reason: 'records' },
        ])
        expect(scanContentNeeds(code).filter(n => n.kind === 'records')).toHaveLength(2)
    })

    it('asks for nothing when a script reads no dataset', () =>
    {
        expect(scanContentNeeds("calc.table('parts', [{ a: 1 }])")).toEqual([])
    })

    it('takes a name as an author and a dataset only', () =>
    {
        expect(datasetId(' Urbuild / Builder Times ')).toBe('urbuild/builder_times')
        expect(datasetId('builder_times')).toBeNull()
        expect(datasetId('a/b/c')).toBeNull()
    })
})

describe('calc.records() in a run', () =>
{
    it('reads the dataset the run was given: one row per record, the values as columns', async () =>
    {
        const r = await new Runner().load()
        const result = await r.execute({
            script: { code: "T = calc.records('urbuild/builder_times'); ROWS = T.toData()" },
            content: { 'records:urbuild/builder_times': item('urbuild/builder_times') }, outputs: [] } as any)
        expect(result.status).toBe('success')
        const rows = (r.getScope('default') as any).ROWS
        expect(rows).toHaveLength(2)
        expect(rows[0]).toMatchObject({ owner: 'vera', key: 'wall', version: '1.0.0', visibility: 'public', COMPONENT: 'wall', ASSEMBLY: 3, EXTRAS: '["crane"]' })
        expect(rows[1]).toMatchObject({ owner: 'otto', ASSEMBLY: 4.5 })
    })

    it('reads a table of every record, with whose it is in front', async () =>
    {
        const r = await new Runner().load()
        await r.execute({
            script: { code: "ROWS = calc.records('urbuild/builder_times', { table: 'times' }).toData(); NONE = calc.records('urbuild/builder_times', { table: 'nope' }).toData()" },
            content: { 'records:urbuild/builder_times': item('urbuild/builder_times') }, outputs: [] } as any)
        const scope = r.getScope('default') as any
        expect(scope.ROWS).toEqual([
            { owner: 'vera', key: 'wall', phase: 'preparation', hours: 2 },
            { owner: 'vera', key: 'wall', phase: 'assembly', hours: 3 },
            { owner: 'otto', key: 'wall', phase: 'assembly', hours: 4.5 },
        ])
        expect(scope.NONE).toEqual([])
    })

    it('reads an empty dataset as a table without rows', async () =>
    {
        const r = await new Runner().load()
        const result = await r.execute({
            script: { code: "N = calc.records('urbuild/nothing').toData().length" },
            content: { 'records:urbuild/nothing': item('urbuild/nothing', { revision: 0, records: [] }) }, outputs: [] } as any)
        expect(result.status).toBe('success')
        expect((r.getScope('default') as any).N).toBe(0)
    })

    it('asks for the dataset when the run was not given it', async () =>
    {
        const r = await new Runner().load()
        const missing: any = await r.execute({ script: { code: "T = calc.records('Urbuild/Builder Times')" }, outputs: [] } as any)
        expect(missing.needs?.content).toEqual([{ kind: 'records', id: 'urbuild/builder_times', reason: 'records' }])
    })

    it('refuses a name that is no dataset', async () =>
    {
        const r = await new Runner().load()
        const result: any = await r.execute({ script: { code: "T = calc.records('builder_times')" }, outputs: [] } as any)
        expect(result.status).toBe('error')
        expect(JSON.stringify(result.errors)).toMatch(/is not a dataset/)
    })
})
