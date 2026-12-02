/**
 * bridge.test.ts — fetch() of a hermetic run: its own files itself, everything else
 * through the bridge (src/runner/bridge.ts).
 */
import { describe, it, expect, vi } from 'vitest';

import { installBridgeFetch, type BridgeFetchRequest, type RunnerBridge } from '../../../src/runner/bridge';

const SANDBOX = 'https://run.example.com';

function setup(answer: (request: BridgeFetchRequest) => any)
{
  const native = vi.fn(async () => new Response('native'));
  const scope = { fetch: native as unknown as typeof fetch };
  const asked: BridgeFetchRequest[] = [];
  const bridge: RunnerBridge = {
    fetch: async (request) =>
    {
      asked.push(request);
      return answer(request);
    },
  };
  const restore = installBridgeFetch(bridge, {
    scope,
    baseUrl: `${SANDBOX}/assets/worker.js`,
    isLocal: (url) => url.origin === SANDBOX,
  });
  return { scope, native, asked, restore };
}

describe('installBridgeFetch', () =>
{
  it('fetches its own files, blob: and data: itself', async () =>
  {
    const { scope, native, asked } = setup(() => ({ status: 200 }));
    await scope.fetch(`${SANDBOX}/assets/meshup.wasm`);
    await scope.fetch('./textures/oak.jpg');
    await scope.fetch('data:text/plain,hello');
    await scope.fetch('blob:https://run.example.com/1234');
    expect(native).toHaveBeenCalledTimes(4);
    expect(asked).toEqual([]);
  });

  it('asks the bridge for everything else, and hands back a Response', async () =>
  {
    const body = new TextEncoder().encode('{"data":{"name":"leg"}}').buffer as ArrayBuffer;
    const { scope, native, asked } = setup(() => ({ status: 200, headers: { 'content-type': 'application/json' }, body }));

    const res = await scope.fetch('https://app.example.com/api/scripts/shared/mark/leg', { headers: { Authorization: 'Bearer x' } });

    expect(native).not.toHaveBeenCalled();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ url: 'https://app.example.com/api/scripts/shared/mark/leg', method: 'GET' });
    expect(res.ok).toBe(true);
    expect(await res.json()).toEqual({ data: { name: 'leg' } });
  });

  it('gives an error status as a Response, like fetch does', async () =>
  {
    const { scope } = setup(() => ({ status: 404, statusText: 'Not Found' }));
    const res = await scope.fetch('https://app.example.com/api/scripts/shared/mark/none');
    expect(res.ok).toBe(false);
    expect(res.status).toBe(404);
  });

  it('rejects when the bridge refused, as fetch does when no response came', async () =>
  {
    const { scope } = setup(() => ({ status: 0, statusText: 'only https addresses' }));
    await expect(scope.fetch('http://192.168.1.1/admin')).rejects.toThrow(/only https addresses/);
  });

  it('sends text only', async () =>
  {
    const { scope, asked } = setup(() => ({ status: 200 }));
    await expect(scope.fetch('https://app.example.com/x', { method: 'POST', body: new Uint8Array([1]) })).rejects.toThrow(TypeError);
    expect(asked).toEqual([]);
  });

  it('puts the original fetch back', async () =>
  {
    const { scope, native, restore } = setup(() => ({ status: 200 }));
    restore();
    expect(scope.fetch).toBe(native);
  });
});
