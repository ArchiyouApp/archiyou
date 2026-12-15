/**
 * tests/server-execution.test.ts — what a validated configurator sends when the server runs
 * it (services/execution-service.ts, runOnServer). The server loads the script itself, so the
 * body carries only what the visitor chose: forgetting a field silently gives the visitor the
 * author's defaults. It forgot the language once: the documents of ur_house_sketch 0.95 came
 * out in English for a Dutch visitor although the version carries their Dutch.
 *
 * The API is stubbed: no worker, kernel or server is involved.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const net = vi.hoisted(() => ({
  post: vi.fn<(path: string, body: Record<string, unknown>) => Promise<unknown>>(),
}));

vi.mock('../src/services/api.js', () => ({
  api: { post: net.post },
  ApiError: class ApiError extends Error { constructor(public readonly status: number, public readonly body: unknown) { super(`API error ${status}`); } },
}));
vi.mock('../src/services/auth-service.js', () => ({ authService: { getUser: () => null, getToken: () => null } }));
vi.mock('../src/services/module-service.js', () => ({ ensureModuleCatalog: async () => [] }));
vi.mock('../src/services/secret-manager.js', () => ({ secretManager: {} }));
vi.mock('../src/services/content-needs.js', () => ({ scriptDataOf: () => null, isOwnScript: () => false, knownNeeds: () => null, rememberNeeds: () => undefined }));
vi.mock('../src/services/cloud-copies.js', () => ({ knownCopies: () => [], resolveCopies: async () => [] }));
vi.mock('../src/services/signals.js', () => ({ sendSignal: () => undefined }));

import { runScript, setServerExecutionTarget } from '../src/services/execution-service.js';
import type { RunnerScriptExecutionRequest } from '@archiyou/core/src/runner/types';

const REQUEST = {
  outputs: ['spec/docs/*/pdf'],
  messages: ['error'],
  script: { name: 'ur_house_sketch', code: '// not sent' },
  params: { WIDTH: 6200 },
  unitSystem: 'metric',
  docUnitSystem: 'imperial',
  locale: 'nl',
} as unknown as RunnerScriptExecutionRequest;

describe('a run on the server (validated configurator)', () =>
{
  beforeEach(() =>
  {
    net.post.mockReset();
    net.post.mockResolvedValue({ success: true, data: { status: 'success', outputs: [], created: new Date().toISOString() } });
    setServerExecutionTarget({ user: 'archiyou', scriptAndVersion: 'ur_house_sketch:0.95' });
  });

  it('sends the visitor\'s language, so the documents and tables come back in it', async () =>
  {
    await runScript(REQUEST);

    expect(net.post).toHaveBeenCalledTimes(1);
    const [path, body] = net.post.mock.calls[0]!;
    expect(path).toBe('/scripts/published/execute/archiyou/ur_house_sketch%3A0.95');
    expect(body.locale).toBe('nl');
  });

  it('sends what the visitor chose, and not the script: the server loads its own copy', async () =>
  {
    await runScript(REQUEST);

    const [, body] = net.post.mock.calls[0]!;
    expect(body).toMatchObject({
      params: { WIDTH: 6200 },
      outputs: ['spec/docs/*/pdf'],
      unitSystem: 'metric',
      docUnitSystem: 'imperial',
      locale: 'nl',
    });
    expect(body).not.toHaveProperty('script');
  });

  it('sends no language when the visitor has none: the server makes the output as written', async () =>
  {
    await runScript({ ...REQUEST, locale: undefined } as RunnerScriptExecutionRequest);

    const [, body] = net.post.mock.calls[0]!;
    expect(body.locale).toBeUndefined();
  });

  it('waits for the server as long as serverTimeoutMs, not the shorter limit of the browser', async () =>
  {
    vi.useFakeTimers();
    try
    {
      net.post.mockReturnValue(new Promise(() => undefined)); // never answers
      let result: Awaited<ReturnType<typeof runScript>>;
      void runScript(REQUEST, { timeoutMs: 10_000, serverTimeoutMs: 60_000 }).then((r) => { result = r; });

      await vi.advanceTimersByTimeAsync(59_000);
      expect(result).toBeUndefined();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(result?.status).toBe('error');
      expect(result?.errors?.[0]?.message).toContain('60 s');
    }
    finally
    {
      vi.useRealTimers();
    }
  });
});
