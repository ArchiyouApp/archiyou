/**
 * connected-apps.test.ts — the editor's side of connecting an AI client
 * (src/services/connected-apps.ts): which of the query a client sent is passed on, and
 * where the browser may be sent after the decision. The API is a stub; the rules are real.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
const del = vi.fn();

class ApiError extends Error
{
  constructor(public readonly status: number, public readonly body: unknown) { super(`API error ${status}`); }
}

vi.mock('../src/services/api', () => ({ api: { get, post, delete: del }, ApiError }));

const apps = () => import('../src/services/connected-apps');

beforeEach(() => { [get, post, del].forEach((stub) => stub.mockReset()); });

describe('authorizationParams', () =>
{
  it('keeps the parameters of an authorization request and nothing else from the query', async () =>
  {
    const { authorizationParams } = await apps();
    const search = '?response_type=code&client_id=https%3A%2F%2Fclient.example%2Fc.json&redirect_uri=http%3A%2F%2Flocalhost%3A7%2Fcb'
      + '&code_challenge=abc&code_challenge_method=S256&state=s+1&scope=scripts%3Aread&resource=https%3A%2F%2Fapp%2Fmcp&approve=true&next=%2Fadmin';
    expect(authorizationParams(search)).toEqual({
      response_type: 'code',
      client_id: 'https://client.example/c.json',
      redirect_uri: 'http://localhost:7/cb',
      code_challenge: 'abc',
      code_challenge_method: 'S256',
      state: 's 1',
      scope: 'scripts:read',
      resource: 'https://app/mcp',
    });
    expect(authorizationParams('')).toEqual({});
  });
});

describe('readConsentRequest', () =>
{
  it('asks the server about the request as it came', async () =>
  {
    const { readConsentRequest } = await apps();
    get.mockResolvedValue({ data: { client: { name: 'Claude', uri: null, host: 'claude.ai', verified: true }, scopes: ['scripts:read'], account: { username: 'alice', verified: true } } });
    const request = await readConsentRequest({ client_id: 'https://claude.ai/c.json', state: 'a&b' });
    expect(get).toHaveBeenCalledWith('/oauth/request?client_id=https%3A%2F%2Fclaude.ai%2Fc.json&state=a%26b');
    expect(request.client.host).toBe('claude.ai');
  });
});

describe('decide', () =>
{
  it('posts the choice and returns where to go back to', async () =>
  {
    const { decide } = await apps();
    post.mockResolvedValue({ data: { redirect: 'https://claude.ai/api/mcp/auth_callback?code=x&state=y' } });
    expect(await decide({ client_id: 'c' }, true, ['scripts:read', 'scripts:write'])).toBe('https://claude.ai/api/mcp/auth_callback?code=x&state=y');
    expect(post).toHaveBeenCalledWith('/oauth/decision', { params: { client_id: 'c' }, approve: true, scopes: ['scripts:read', 'scripts:write'] });
  });

  it('follows an app\'s own scheme, and never an address that would run in this page', async () =>
  {
    const { decide } = await apps();
    post.mockResolvedValue({ data: { redirect: 'cursor://anysphere.cursor-mcp/oauth/callback?code=x' } });
    expect(await decide({}, true, [])).toContain('cursor://');
    await ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,x', 'vbscript:x', 'blob:https://x/1', 'file:///etc/passwd'].reduce(async (before, redirect) =>
    {
      await before;
      post.mockResolvedValue({ data: { redirect } });
      await expect(decide({}, true, [])).rejects.toThrow('Refused redirect address');
    }, Promise.resolve());
  });
});

describe('errors', () =>
{
  it('are told in the server\'s words when it gave any', async () =>
  {
    const { errorText, errorCode } = await apps();
    const refused = new ApiError(403, { success: false, error: 'Please confirm your email address first.', code: 'email_not_verified' });
    expect(errorText(refused)).toBe('Please confirm your email address first.');
    expect(errorCode(refused)).toBe('email_not_verified');
    expect(errorText(new Error('network'))).toBeNull();
    expect(errorCode(new ApiError(500, null))).toBeNull();
  });
});

describe('connections', () =>
{
  it('lists them with the address to give a client, and ends one', async () =>
  {
    const { listConnections, disconnect } = await apps();
    get.mockResolvedValue({ mcp: 'https://app.example.com/mcp', data: [{ id: 'a/b', client: { name: 'Claude', uri: null, host: 'claude.ai', verified: true }, scopes: ['scripts:read'], created: '2026-12-17T10:00:00.000Z', lastUsed: null }] });
    const { address, connections } = await listConnections();
    expect(address).toBe('https://app.example.com/mcp');
    expect(connections).toHaveLength(1);
    await disconnect(connections[0].id);
    expect(del).toHaveBeenCalledWith('/oauth/grants/a%2Fb');
  });
});
