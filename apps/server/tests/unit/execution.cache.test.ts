/**
 * tests/unit/execution.cache.test.ts — the result cache as ExecutionManager uses it. Outputs that are
 * in the cache go from the request, so the run makes only the others; the cached results are added
 * to its result, every output once. Before, the cached outputs stayed in the request: they were made
 * again and came back twice (a download asking for nine outputs got twelve).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { ExecutionManager } from '../../src/execution/ExecutionManager';
import { Library } from '../../src/execution/Library';
import { ScriptOutputPath } from '@archiyou/core/src/execution/ScriptOutputPath';

const SCRIPT = { author: 'archiyou', name: 'house', version: '1.0.0', code: 'box(1)', params: {} };
const CACHED = 'default/metrics/json';
const FRESH = 'default/metrics/price/json';

let root: string;
let library: Library;
let manager: ExecutionManager;
/** The outputs each run was asked for */
let runs: Array<Array<string>>;

/** A run's result with every output it was asked for, its data saying what made it */
const runResult = (request: any, madeBy: string) => ({
    status: 'success',
    duration: 1,
    state: {},
    request,
    outputs: request.outputs.map((output: string) => ({ path: new ScriptOutputPath(output).setResolved().toData(), output: { data: `${madeBy} ${output}` } })),
    errors: [],
});

const request = (outputs: Array<string>, cache = true) => ({ script: SCRIPT, params: {}, outputs, cache }) as any;
const pathsOf = (response: any) => response.data.outputs.map((o: any) => o.path.resolvedPath);
/** The text of an output: as the run made it, or from the cache (as base64) */
const textOf = (response: any, output: string) =>
{
    const data = response.data.outputs.find((o: any) => o.path.resolvedPath === output)?.output?.data;
    return data?.startsWith?.('run') ? data : Buffer.from(data, 'base64').toString();
};

beforeEach(async () =>
{
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'execution-cache-'));
    library = new Library(root);
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    // without its constructor: that connects the broker to Redis
    manager = Object.create(ExecutionManager.prototype) as ExecutionManager;
    manager.library = library;
    runs = [];
    manager.broker = {
        submitTask: vi.fn(async (req: any) =>
        {
            runs.push([...req.outputs]);
            return { success: true, request: req, result: runResult(req, 'run') };
        }),
    } as any;
    // an earlier run left one output in the cache
    await library.writeResultCache(runResult(request([CACHED]), 'cache') as any);
});

afterEach(() =>
{
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
});

describe('the result cache in ExecutionManager', () =>
{
    it('runs only what is not cached, and gives every output once', async () =>
    {
        const response = await manager.execute(request([CACHED, FRESH])) as any;
        expect(runs).toEqual([[FRESH]]);
        expect(pathsOf(response).sort()).toEqual([CACHED, FRESH].sort());
        expect(textOf(response, CACHED)).toBe(`cache ${CACHED}`);
        expect(textOf(response, FRESH)).toBe(`run ${FRESH}`);
    });

    it('does not run at all when everything is cached', async () =>
    {
        const response = await manager.execute(request([CACHED])) as any;
        expect(runs).toEqual([]);
        expect(pathsOf(response)).toEqual([CACHED]);
    });

    it('runs everything when asked not to read the cache', async () =>
    {
        const response = await manager.execute(request([CACHED, FRESH], false)) as any;
        expect(runs).toEqual([[CACHED, FRESH]]);
        expect(pathsOf(response)).toEqual([CACHED, FRESH]);
        expect(textOf(response, CACHED)).toBe(`run ${CACHED}`);
    });
});
