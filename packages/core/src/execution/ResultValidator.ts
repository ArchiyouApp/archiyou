/**
 * ResultValidator.ts
 *
 * What comes back from a hermetic run is made by the script, so it is checked before
 * trusted code uses it (plans/SAFE_EXEC.md §4): its shape, its size, and that it holds
 * what was asked for and nothing else. The request in it is replaced by the caller's own:
 * the run's copy is never read.
 *
 * Shared by the editor (results of the sandboxed worker) and, later, the server's
 * supervisor. It does not make content safe to show: HTML and SVG outputs still go
 * through their own sanitising where they are rendered.
 */

import type { RunnerScriptExecutionRequest, RunnerScriptExecutionResult } from '../runner/types';
import type { ScriptOutputData } from './types';

export interface ResultLimits
{
    /** Most outputs a result may hold */
    maxOutputs: number
    /** Most bytes of all outputs together (text counted by its length) */
    maxOutputBytes: number
    /** Most errors, warnings, messages and statements kept (each list) */
    maxEntries: number
    /** Most characters of one message kept */
    maxTextLength: number
}

export const DEFAULT_RESULT_LIMITS: ResultLimits = {
    maxOutputs: 64,
    maxOutputBytes: 256 * 1024 * 1024,
    maxEntries: 2000,
    maxTextLength: 20_000,
};

/** A result that is not taken: malformed, or over a limit. */
export class ResultRejected extends Error
{
    override name = 'ResultRejected';
}

const isObject = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v);
const stringOrNull = (v: unknown): boolean => v === null || v === undefined || typeof v === 'string';

/** Bytes of one output, as far as they can be told without walking it: buffers and
 *  text, bare or in a wrapper. Rows of a table count as nothing. */
function outputBytes(output: unknown): number
{
    if(typeof output === 'string') return output.length;
    if(output instanceof ArrayBuffer) return output.byteLength;
    if(ArrayBuffer.isView(output)) return output.byteLength;
    if(isObject(output) && 'data' in output) return outputBytes(output['data']);
    return 0;
}

function validOutputPath(path: unknown): boolean
{
    return isObject(path)
        && typeof path['requestedPath'] === 'string'
        && typeof path['resolvedPath'] === 'string'
        && stringOrNull(path['pipeline'])
        && stringOrNull(path['category'])
        && stringOrNull(path['entityName'])
        && stringOrNull(path['format']);
}

/** A list cut to the most entries kept, with over-long text of its entries cut too. */
function cappedList<T>(list: unknown, limits: ResultLimits): Array<T> | undefined
{
    if(!Array.isArray(list)) return undefined;
    return list.slice(0, limits.maxEntries).map((entry) =>
    {
        if(typeof entry === 'string') return entry.slice(0, limits.maxTextLength);
        if(isObject(entry) && typeof entry['message'] === 'string' && entry['message'].length > limits.maxTextLength)
        {
            return { ...entry, message: entry['message'].slice(0, limits.maxTextLength) };
        }
        return entry;
    }) as Array<T>;
}

/**
 * The result as trusted code may use it, or a ResultRejected.
 *
 * @param result what the run gave back
 * @param request the request as the caller made it
 */
export function validateResult(
    result: unknown,
    request: RunnerScriptExecutionRequest,
    limits: ResultLimits = DEFAULT_RESULT_LIMITS,
): RunnerScriptExecutionResult
{
    if(!isObject(result)) throw new ResultRejected('The run gave no result');
    if(result['status'] !== 'success' && result['status'] !== 'error')
    {
        throw new ResultRejected('The run gave a result without a status');
    }

    const given = result['outputs'];
    if(given !== undefined && given !== null && !Array.isArray(given)) throw new ResultRejected('The outputs of the run are not a list');
    const all = (given ?? []) as Array<unknown>;
    if(all.length > limits.maxOutputs) throw new ResultRejected(`The run gave ${all.length} outputs, more than the ${limits.maxOutputs} allowed`);

    // Only what was asked for, and only entries that say properly what they are
    const asked = new Set(request.outputs ?? []);
    const outputs = all.filter((o): o is ScriptOutputData =>
        isObject(o) && validOutputPath(o['path']) && asked.has(o['path'].requestedPath));

    const bytes = outputs.reduce((sum, o) => sum + outputBytes(o.output), 0);
    if(bytes > limits.maxOutputBytes)
    {
        throw new ResultRejected(`The outputs of the run are ${Math.round(bytes / 1e6)} MB, more than the ${Math.round(limits.maxOutputBytes / 1e6)} MB allowed`);
    }

    const created = result['created'] instanceof Date && !isNaN(result['created'].getTime()) ? result['created'] : new Date();
    const duration = (typeof result['duration'] === 'number' && isFinite(result['duration'])) ? result['duration'] : 0;

    return {
        created,
        status: result['status'],
        duration,
        request,
        statements: cappedList(result['statements'], limits),
        errors: cappedList(result['errors'], limits),
        warnings: cappedList(result['warnings'], limits),
        messages: cappedList(result['messages'], limits),
        state: isObject(result['state']) ? result['state'] : {},
        meta: isObject(result['meta']) ? result['meta'] : undefined,
        outputs: given ? outputs : undefined,
        params: Array.isArray(result['params']) ? result['params'] : undefined,
        needs: isObject(result['needs']) ? result['needs'] : undefined,
        used: Array.isArray(result['used']) ? result['used'] : undefined,
    } as RunnerScriptExecutionResult;
}
