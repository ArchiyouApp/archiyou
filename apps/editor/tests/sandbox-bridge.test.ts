/**
 * sandbox-bridge.test.ts — what a sandboxed run may ask the editor to fetch
 * (src/sandbox/bridge.ts). The requests come from a script, so each rule is tried with
 * what a script would try.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

import { refusal, createForeignBridge, MAX_RESPONSE_BYTES } from '../src/sandbox/bridge';

const sameOrigin = { apiBase: 'https://app.example.com/api', pageOrigin: 'https://app.example.com' };
const apart = { apiBase: 'http://localhost:4100', pageOrigin: 'http://localhost:5173' };

afterEach(() => vi.unstubAllGlobals());

describe('refusal', () =>
{
  it('lets a run read what it needs from our server', () =>
  {
    expect(refusal({ url: 'https://app.example.com/api/scripts/shared/mark/leg' }, sameOrigin)).toBeNull();
    expect(refusal({ url: 'https://app.example.com/api/proxy?url=https%3A%2F%2Fx.org%2Fa.step' }, sameOrigin)).toBeNull();
    expect(refusal({ url: 'https://app.example.com/api/modules/cloudcalc/1.0.0/bundle.js?script=mark/shed' }, sameOrigin)).toBeNull();
    expect(refusal({ url: 'http://localhost:4100/scripts/shared/mark/leg' }, apart)).toBeNull();
  });

  it('refuses the rest of our server and of the editor\'s own site', () =>
  {
    expect(refusal({ url: 'https://app.example.com/api/auth/me' }, sameOrigin)).toMatch(/not a route/);
    expect(refusal({ url: 'https://app.example.com/api/scripts/mark/by-name/leg' }, sameOrigin)).toMatch(/not a route/);
    expect(refusal({ url: 'https://app.example.com/api/scripts/shared/../../auth/me' }, sameOrigin)).toMatch(/not a route/);
    expect(refusal({ url: 'https://app.example.com/api/proxyx' }, sameOrigin)).toMatch(/not a route/);
    expect(refusal({ url: 'https://app.example.com/index.html' }, sameOrigin)).toMatch(/not a route/);
    expect(refusal({ url: 'http://localhost:5173/src/main.ts' }, apart)).toMatch(/not a route/);
    expect(refusal({ url: 'http://localhost:4100/admin/users' }, apart)).toMatch(/not a route/);
  });

  it('refuses writing', () =>
  {
    expect(refusal({ url: 'https://app.example.com/api/modules/cloudcalc/call', method: 'POST', body: '{}' }, sameOrigin)).toMatch(/only read/);
    expect(refusal({ url: 'https://app.example.com/api/proxy', body: 'x' }, sameOrigin)).toMatch(/send nothing/);
  });

  it('elsewhere: https, and nothing that is no address', () =>
  {
    expect(refusal({ url: 'https://fonts.gstatic.com/s/outfit.ttf' }, sameOrigin)).toBeNull();
    expect(refusal({ url: 'http://192.168.1.1/admin' }, sameOrigin)).toMatch(/only https/);
    expect(refusal({ url: 'file:///etc/passwd' }, sameOrigin)).toMatch(/only https/);
    expect(refusal({ url: 'javascript:alert(1)' }, sameOrigin)).toMatch(/only https/);
    expect(refusal({ url: 'https://user:pw@x.org/' }, sameOrigin)).toMatch(/login/);
    expect(refusal({ url: 'not a url' }, sameOrigin)).toMatch(/not an address/);
  });
});

describe('createForeignBridge', () =>
{
  it('fetches without the login, and passes on no header that could carry one', async () =>
  {
    const fetched = vi.fn(async () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json', 'set-cookie': 'a=b' } }));
    vi.stubGlobal('fetch', fetched);

    const answer = await createForeignBridge(sameOrigin).fetch({
      url: 'https://app.example.com/api/scripts/shared/mark/leg',
      headers: { Authorization: 'Bearer stolen', Cookie: 'a=b', Accept: 'application/json' },
    });

    const [, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.credentials).toBe('omit');
    expect(init.headers).toEqual({ Accept: 'application/json' });
    expect(answer.status).toBe(200);
    expect(answer.headers).toEqual({ 'content-type': 'application/json' });
    expect(new TextDecoder().decode(answer.body)).toBe('{"ok":true}');
  });

  it('answers a refused request without making it', async () =>
  {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    const answer = await createForeignBridge(sameOrigin).fetch({ url: 'https://app.example.com/api/auth/me' });
    expect(answer.status).toBe(0);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('refuses an answer that is too large', async () =>
  {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { headers: { 'content-length': String(MAX_RESPONSE_BYTES + 1) } })));
    const answer = await createForeignBridge(sameOrigin).fetch({ url: 'https://x.org/huge.bin' });
    expect(answer).toMatchObject({ status: 0, statusText: 'the answer is too large' });
  });

  it('says so when the request failed', async () =>
  {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const answer = await createForeignBridge(sameOrigin).fetch({ url: 'https://x.org/a.ttf' });
    expect(answer).toMatchObject({ status: 0, statusText: 'Failed to fetch' });
  });
});
