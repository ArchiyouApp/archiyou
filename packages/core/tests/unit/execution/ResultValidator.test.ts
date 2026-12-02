/**
 * ResultValidator.test.ts — what a hermetic run hands back, before trusted code uses it.
 */
import { describe, it, expect } from 'vitest';

import { validateResult, ResultRejected, DEFAULT_RESULT_LIMITS } from '../../../src/execution/ResultValidator';
import type { RunnerScriptExecutionRequest } from '../../../src/runner/types';

const request = { script: { code: 'box()' }, outputs: ['default/model/glb'] } as unknown as RunnerScriptExecutionRequest;

const path = (requestedPath: string) => ({
  requestedPath, resolvedPath: requestedPath, pipeline: 'default', category: 'model', entityName: null, format: 'glb', formatOptions: {},
});

const good = () => ({
  created: new Date(),
  status: 'success',
  duration: 12,
  request: { script: { code: 'something else' }, authToken: 'forged' },
  state: {},
  outputs: [{ path: path('default/model/glb'), output: new ArrayBuffer(8) }],
});

describe('validateResult', () =>
{
  it('takes a proper result and puts the caller\'s request in it', () =>
  {
    const result = validateResult(good(), request);
    expect(result.status).toBe('success');
    expect(result.request).toBe(request);
    expect(result.outputs).toHaveLength(1);
  });

  it('rejects what is no result', () =>
  {
    expect(() => validateResult(undefined, request)).toThrow(ResultRejected);
    expect(() => validateResult('<script>', request)).toThrow(ResultRejected);
    expect(() => validateResult({ ...good(), status: 'fine' }, request)).toThrow(ResultRejected);
    expect(() => validateResult({ ...good(), outputs: 'all of them' }, request)).toThrow(ResultRejected);
  });

  it('drops outputs nobody asked for, and entries that are no outputs', () =>
  {
    const result = validateResult({
      ...good(),
      outputs: [
        { path: path('default/model/glb'), output: new ArrayBuffer(8) },
        { path: path('default/tables/offer/html'), output: '<script>alert(1)</script>' },
        { path: { requestedPath: 'default/model/glb', resolvedPath: 7 }, output: 'x' },
        null,
      ],
    }, request);
    expect(result.outputs?.map((o) => o.path.requestedPath)).toEqual(['default/model/glb']);
  });

  it('rejects too many outputs and too many bytes', () =>
  {
    const many = Array.from({ length: 5 }, () => ({ path: path('default/model/glb'), output: 'x' }));
    expect(() => validateResult({ ...good(), outputs: many }, request, { ...DEFAULT_RESULT_LIMITS, maxOutputs: 4 })).toThrow(/5 outputs/);

    const heavy = [{ path: path('default/model/glb'), output: { encoding: 'base64', data: 'x'.repeat(2000) } }];
    expect(() => validateResult({ ...good(), outputs: heavy }, request, { ...DEFAULT_RESULT_LIMITS, maxOutputBytes: 1000 })).toThrow(/MB/);
  });

  it('cuts long lists and long messages', () =>
  {
    const limits = { ...DEFAULT_RESULT_LIMITS, maxEntries: 2, maxTextLength: 5 };
    const result = validateResult({
      ...good(),
      warnings: ['abcdefgh', 'b', 'c'],
      messages: [{ type: 'user', message: '123456789' }, { type: 'user', message: 'ok' }, { type: 'user', message: 'gone' }],
    }, request, limits);
    expect(result.warnings).toEqual(['abcde', 'b']);
    expect(result.messages?.map((m) => m.message)).toEqual(['12345', 'ok']);
  });

  it('mends what is missing instead of passing it on', () =>
  {
    const result = validateResult({ status: 'error', created: 'yesterday', duration: 'long', state: null }, request);
    expect(result.created).toBeInstanceOf(Date);
    expect(result.duration).toBe(0);
    expect(result.state).toEqual({});
    expect(result.outputs).toBeUndefined();
  });
});
