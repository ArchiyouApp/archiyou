/**
 * tests/unit/execution.worker.test.ts — the two things that silently broke
 * server-side execution end to end. Both were found by actually running the worker,
 * not by reading the code, and neither produced an error message that pointed at the
 * cause — hence these.
 */
import { describe, it, expect, vi } from 'vitest';

import { validateGlb, toBytes, ExecutionWorker } from '../../src/execution/ExecutionWorker';
import { isRunnerScriptExecutionRequest } from '@archiyou/core/src/runner/typeguards';
import { Script } from '@archiyou/core/src/Script';

/** A minimal well-formed GLB header: magic "glTF", version 2, total length. */
function glb(totalLength: number, { magic = 0x46546c67, version = 2 } = {}): Uint8Array
{
    const bytes = new Uint8Array(totalLength);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, magic, true);
    view.setUint32(4, version, true);
    view.setUint32(8, totalLength, true);
    return bytes;
}

describe('validateGlb — the worker health check', () => {
    it('accepts a small but valid GLB', () => {
        // THE REGRESSION. The old check was `size < 5000`, commented "a box is around
        // 8000 bytes". The mesh kernel exports box(10,10,10) in 2804 bytes, so the
        // health check failed on every run and process.exit(1)'d the worker — which,
        // with `restart: unless-stopped`, restart-looped forever and drained no jobs.
        const verdict = validateGlb(glb(2804));
        expect(verdict.ok).toBe(true);
        expect(verdict.size).toBe(2804);
    });

    it('accepts the base64 wrapper the queue path produces', () => {
        const raw = glb(2804);
        const wrapped = { encoding: 'base64', data: Buffer.from(raw).toString('base64') };
        expect(validateGlb(wrapped).ok).toBe(true);
    });

    it('rejects bytes that are not glTF', () => {
        const verdict = validateGlb(glb(2804, { magic: 0xdeadbeef }));
        expect(verdict.ok).toBe(false);
        expect(verdict.reason).toMatch(/not glTF/);
    });

    it('rejects a truncated GLB', () => {
        const bytes = glb(4096).subarray(0, 2048); // header still claims 4096
        const verdict = validateGlb(bytes);
        expect(verdict.ok).toBe(false);
        expect(verdict.reason).toMatch(/truncated/);
    });

    it('rejects an unexpected GLB version', () => {
        expect(validateGlb(glb(2804, { version: 1 })).reason).toMatch(/version 1/);
    });

    it('rejects output that is not binary at all', () => {
        expect(validateGlb(null).ok).toBe(false);
        expect(validateGlb({ some: 'object' }).ok).toBe(false);
        expect(toBytes('not binary')).toBeNull();
    });
});

describe('execution request — surviving the queue', () => {
    it('a Script INSTANCE loses its name when serialized', () => {
        // Why routes/execute.ts sends script.toData() and not the Script. Script keeps
        // its fields private behind getters (`name` reads `_name`), and JSON.stringify
        // only takes own enumerable properties — so the instance arrives at the worker
        // with no `name`, fails isRunnerScriptExecutionRequest, and the caller gets
        // "Unknown task type" with nothing pointing at serialization.
        const script = Script.fromData({ name: 'chair', code: 'box(10,10,10);' })!;
        const overTheWire = JSON.parse(JSON.stringify({ script, params: {}, outputs: ['default/model/glb'] }));

        expect(overTheWire.script.name).toBeUndefined();
        expect(isRunnerScriptExecutionRequest(overTheWire)).toBe(false);
    });

    it('script.toData() survives the round trip', () => {
        const script = Script.fromData({ name: 'chair', code: 'box(10,10,10);' })!;
        const overTheWire = JSON.parse(JSON.stringify({
            script: script.toData(), params: {}, outputs: ['default/model/glb'],
        }));

        expect(overTheWire.script.name).toBe('chair');
        expect(overTheWire.script.code).toBe('box(10,10,10);');
        expect(isRunnerScriptExecutionRequest(overTheWire)).toBe(true);
    });
});

describe('the Runner is used by one run at a time', () => {
    const request = { script: { name: 'house', code: 'box(10);' }, params: {}, outputs: ['default/docs/spec/svg'] };
    const task = { id: 't1', timestamp: Date.now(), payload: request };

    /** A worker on a Runner that takes a moment, and counts the runs it has going at once */
    function workerWithSlowRunner()
    {
        const seen = { now: 0, most: 0, runs: [] as string[] };
        const worker = new ExecutionWorker() as any;
        worker.runner = {
            execute: async (r: any) =>
            {
                seen.now += 1;
                seen.most = Math.max(seen.most, seen.now);
                seen.runs.push(r.script.name ?? 'health check');
                await new Promise(resolve => setTimeout(resolve, 30));
                seen.now -= 1;
                return { status: 'success', outputs: [{ path: { format: 'glb' }, output: glb(2804) }] };
            },
        };
        return { worker, seen };
    }

    it('skips the health check while a job runs (it reset the scope of that job)', async () => {
        const { worker, seen } = workerWithSlowRunner();
        const job = worker.processTask(task);
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(await worker.checkHealth()).toBe(true);
        expect((await job).success).toBe(true);
        expect(seen).toMatchObject({ most: 1, runs: ['house'] });

        // and checks again once the Runner is free
        await worker.checkHealth();
        expect(seen.runs).toEqual(['house', 'health check']);
    });

    it('lets a job wait for a health check that has started', async () => {
        const { worker, seen } = workerWithSlowRunner();
        const check = worker.checkHealth();
        await new Promise(resolve => setTimeout(resolve, 10));
        expect((await worker.processTask(task)).success).toBe(true);
        expect(await check).toBe(true);
        expect(seen).toMatchObject({ most: 1, runs: ['health check', 'house'] });
    });

    it('is free again after a run that failed', async () => {
        const { worker, seen } = workerWithSlowRunner();
        const execute = worker.runner.execute;
        worker.runner.execute = async () => { throw new Error('broken script'); };
        expect((await worker.processTask(task)).success).toBe(false);
        worker.runner.execute = execute;
        expect((await worker.processTask(task)).success).toBe(true);
        expect(seen.runs).toEqual(['house']);
    });
});

describe('Google Sheets a server-side run reads', () => {
    const URL_A = 'https://docs.google.com/spreadsheets/d/1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/edit';
    const item = (id: string) => ({ kind: 'google-sheet', id, bytes: new ArrayBuffer(0), version: 'v', via: 'public' });
    const need = (id: string) => ({ kind: 'google-sheet', id, reason: 'open' });

    /** A worker with a stand-in Runner and SheetContent: no Redis, no Google. */
    function worker(runs: Array<(req: any) => any>, sheets: Record<string, boolean>)
    {
        const w: any = new ExecutionWorker();
        const requests: any[] = [];
        w.runner = { execute: vi.fn(async (req: any) => { requests.push(req); return runs[requests.length - 1]!(req); }) };
        w.sheets = { resolve: vi.fn(async (needs: any[]) => ({
            content: Object.fromEntries(needs.filter(n => sheets[n.id]).map(n => [`google-sheet:${n.id}`, item(n.id)])),
            problems: needs.filter(n => !sheets[n.id]).map(n => `The Google Sheet ${n.id} is not public.`),
        })) };
        return { w, requests };
    }

    it('hands the run the sheets its code names', async () => {
        const { w, requests } = worker([() => ({ status: 'success' })], { '1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa': true });
        await w.executeWithContent({ script: { code: `wb = cloudcalc.open('${URL_A}')` } }, { timedOut: false });
        expect(Object.keys(requests[0].content)).toEqual(['google-sheet:1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa']);
    });

    it('fetches a sheet the run stopped for, and runs again', async () => {
        const { w, requests } = worker([
            () => ({ status: 'error', needs: { content: [need('imported')] }, errors: [] }),
            () => ({ status: 'success' }),
        ], { imported: true });
        const result = await w.executeWithContent({ script: { code: 'run()' } }, { timedOut: false });
        expect(result.status).toBe('success');
        expect(Object.keys(requests[1].content)).toEqual(['google-sheet:imported']);
    });

    it('says once why a sheet cannot be read, before the module\'s own message', async () => {
        const id = '1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
        const { w, requests } = worker([
            () => ({ status: 'error', needs: { content: [need(id)] }, errors: [{ status: 'error', message: 'cloudcalc: the editor fetches it' }] }),
        ], {});
        const result = await w.executeWithContent({ script: { code: `cloudcalc.open('${URL_A}')` } }, { timedOut: false });
        expect(requests).toHaveLength(1);
        expect(result.errors.map((e: any) => e.message)).toEqual([`The Google Sheet ${id} is not public.`, 'cloudcalc: the editor fetches it']);
    });

    it('does not run on the shared Runner when the job timed out while its sheets were fetched', async () => {
        const { w, requests } = worker([() => ({ status: 'success' })], { '1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa': true });
        const job = { timedOut: false };
        const slow = w.sheets.resolve;
        w.sheets.resolve = vi.fn(async (needs: any[]) => { job.timedOut = true; return slow(needs); });
        await expect(w.executeWithContent({ script: { code: `cloudcalc.open('${URL_A}')` } }, job)).rejects.toThrow(/timed out/);
        expect(requests).toHaveLength(0);
    });
});

describe('datasets a server-side run reads ($records())', () => {
    const dataset = { keeper: 'urbuild', dataset: 'builder_times', revision: 3, records: [{ owner: 'vera', key: 'wall' }] };

    /** A worker with a stand-in Runner, no sheets, and an API that answers with `dataset`. */
    async function worker(runs: Array<(req: any) => any>, status = 200)
    {
        const { RecordsContent } = await import('../../src/execution/RecordsContent');
        const w: any = new ExecutionWorker();
        const requests: any[] = [];
        const asked: string[] = [];
        w.runner = { execute: vi.fn(async (req: any) => { requests.push(req); return runs[requests.length - 1]!(req); }) };
        w.sheets = { resolve: vi.fn(async () => ({ content: {}, problems: [] })) };
        w.records = new RecordsContent(60_000, (async (url: string) =>
        {
            asked.push(url);
            return { ok: status === 200, status, json: async () => ({ success: true, data: dataset }) };
        }) as never);
        return { w, requests, asked };
    }

    it('hands the run the datasets its code names, asked from the API without a token', async () => {
        const { w, requests, asked } = await worker([() => ({ status: 'success' })]);
        await w.executeWithContent({ script: { code: "t = $records('Urbuild/Builder Times')" }, componentLibraryUrl: 'http://api:4100/' }, { timedOut: false });
        expect(asked).toEqual(['http://api:4100/datasets/urbuild/builder_times']);
        const item = requests[0].content['records:urbuild/builder_times'];
        expect(item).toMatchObject({ kind: 'records', id: 'urbuild/builder_times', version: 'public-3' });
        expect(JSON.parse(new TextDecoder().decode(item.bytes)).records).toEqual(dataset.records);
    });

    it('asks once within the time a dataset is kept', async () => {
        const { w, asked } = await worker([() => ({ status: 'success' }), () => ({ status: 'success' })]);
        const request = { script: { code: "$records('urbuild/builder_times')" }, componentLibraryUrl: 'http://api:4100' };
        await w.executeWithContent(request, { timedOut: false });
        await w.executeWithContent(request, { timedOut: false });
        expect(asked).toHaveLength(1);
    });

    it('fetches a dataset the run stopped for, and runs again', async () => {
        const need = { kind: 'records', id: 'urbuild/builder_times', reason: 'records' };
        const { w, requests } = await worker([() => ({ status: 'error', needs: { content: [need] } }), () => ({ status: 'success' })]);
        const result = await w.executeWithContent({ script: { code: 'run()' }, componentLibraryUrl: 'http://api:4100' }, { timedOut: false });
        expect(result.status).toBe('success');
        expect(Object.keys(requests[1].content)).toEqual(['records:urbuild/builder_times']);
    });

    it('says why when the API does not answer', async () => {
        const need = { kind: 'records', id: 'urbuild/builder_times', reason: 'records' };
        const { w } = await worker([() => ({ status: 'error', needs: { content: [need] }, errors: [] })], 503);
        const result = await w.executeWithContent({ script: { code: "$records('urbuild/builder_times')" }, componentLibraryUrl: 'http://api:4100' }, { timedOut: false });
        expect(result.errors[0].message).toMatch(/the API answered 503/);
    });
});
