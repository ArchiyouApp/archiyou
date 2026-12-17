/**
 * tests/unit/oauth.test.ts — the authorization server of connected apps (routes/oauth.ts,
 * oauth/OAuthStore.ts): discovery, the two ways a client names itself, consent, the code and
 * its PKCE proof, replacing refresh tokens, and ending a connection.
 */

import { createHash, randomBytes } from 'node:crypto';

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyReply } from 'fastify';

const SECRET = 'test-secret-for-oauth';
const MCP = 'http://localhost:4100/mcp';
const CLAUDE_CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

let app: FastifyInstance;
let store: typeof import('../../src/oauth/OAuthStore')['oauthStore'];
let clients: typeof import('../../src/oauth/clients');

async function buildApp(): Promise<FastifyInstance>
{
  const instance = Fastify();
  await instance.register(import('@fastify/jwt'), { secret: SECRET });
  await instance.register(import('@fastify/rate-limit'), { global: false });
  instance.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) =>
  {
    try { await request.jwtVerify(); }
    catch { reply.code(401).send({ success: false, error: 'Unauthorized' }); }
  });
  const { setupErrorHandling } = await import('../../src/plugin');
  setupErrorHandling(instance);
  const { registerOAuthRoutes } = await import('../../src/routes/oauth');
  await instance.register(registerOAuthRoutes);
  await instance.ready();
  return instance;
}

const session = (sub: string) => ({ authorization: `Bearer ${app.jwt.sign({ sub, email: `${sub}@example.com`, name: sub })}` });

/** A PKCE pair as a client makes it. */
function pkce(): { verifier: string; challenge: string }
{
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

async function register(redirectUris: string[] = [CLAUDE_CALLBACK], extra: Record<string, unknown> = {})
{
  return app.inject({ method: 'POST', url: '/oauth/register', payload: { client_name: 'Test client', redirect_uris: redirectUris, ...extra } });
}

interface Flow { clientId: string; redirectUri: string; verifier: string; params: Record<string, string> }

/** One registered client for all flows: registering is limited per hour, as it is rarely needed. */
let sharedClient: Promise<string> | null = null;

async function startFlow(overrides: Record<string, string> = {}): Promise<Flow>
{
  const redirectUris = [CLAUDE_CALLBACK];
  sharedClient ??= register(redirectUris).then((res) => res.json().client_id as string);
  const clientId = await sharedClient;
  const { verifier, challenge } = pkce();
  const params = {
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUris[0],
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'xyz',
    resource: MCP,
    ...overrides,
  };
  return { clientId, redirectUri: params.redirect_uri, verifier, params };
}

const decide = (flow: Flow, user: string, body: Record<string, unknown> = { approve: true }) =>
  app.inject({ method: 'POST', url: '/oauth/decision', headers: session(user), payload: { params: flow.params, ...body } });

const token = (form: Record<string, string>) =>
  app.inject({
    method: 'POST',
    url: '/oauth/token',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams(form).toString(),
  });

/** The whole flow for a user: approve, then exchange the code. */
async function connect(user = 'alice', body: Record<string, unknown> = { approve: true }, overrides: Record<string, string> = {})
{
  const flow = await startFlow(overrides);
  const redirect = new URL((await decide(flow, user, body)).json().data.redirect);
  const res = await token({
    grant_type: 'authorization_code',
    code: redirect.searchParams.get('code')!,
    code_verifier: flow.verifier,
    client_id: flow.clientId,
    redirect_uri: flow.redirectUri,
    resource: MCP,
  });
  return { flow, redirect, res, tokens: res.json() as { access_token: string; refresh_token: string; scope: string; expires_in: number } };
}

beforeAll(async () =>
{
  // A fresh in-process PGlite database; never a developer's .env database.
  process.env.SERVER_DATABASE_URL = 'memory://';
  process.env.SERVER_AI_PUBLIC_URL = 'http://localhost:4100';
  const { runMigrations } = await import('../../src/db/migrate');
  await runMigrations();
  const { userService } = await import('../../src/services/UserService');
  const alice = await userService.register('alice@example.com', 'correct horse battery', 'alice');
  await userService.markEmailVerified(alice.id);
  await userService.register('newbie@example.com', 'correct horse battery', 'newbie');
  ({ oauthStore: store } = await import('../../src/oauth/OAuthStore'));
  clients = await import('../../src/oauth/clients');
  app = await buildApp();
});

afterAll(async () => { await app.close(); });

describe('discovery', () =>
{
  it('describes the authorization server as public clients with PKCE need it', async () =>
  {
    const meta = (await app.inject({ method: 'GET', url: '/.well-known/oauth-authorization-server' })).json();
    expect(meta.issuer).toBe('http://localhost:4100');
    expect(meta.authorization_endpoint).toBe('http://localhost:5173/oauth/authorize');
    expect(meta.token_endpoint).toBe('http://localhost:4100/oauth/token');
    expect(meta.code_challenge_methods_supported).toEqual(['S256']);
    expect(meta.token_endpoint_auth_methods_supported).toEqual(['none']);
    expect(meta.client_id_metadata_document_supported).toBe(true);
  });

  it('names this server for the MCP endpoint, at the path of that endpoint and at the root', async () =>
  {
    const byPath = (await app.inject({ method: 'GET', url: '/.well-known/oauth-protected-resource/mcp' })).json();
    const atRoot = (await app.inject({ method: 'GET', url: '/.well-known/oauth-protected-resource' })).json();
    expect(byPath).toEqual(atRoot);
    expect(byPath.resource).toBe(MCP);
    expect(byPath.authorization_servers).toEqual(['http://localhost:4100']);
    expect(byPath.scopes_supported).toEqual(['scripts:read', 'scripts:write', 'scripts:publish']);
  });
});

describe('POST /oauth/register', () =>
{
  it('registers a public client and says so, whatever it asked for', async () =>
  {
    const res = await register([CLAUDE_CALLBACK, 'http://localhost/callback']);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ client_name: 'Test client', token_endpoint_auth_method: 'none', response_types: ['code'] });
    expect(res.json().client_id).toMatch(/^ay_client_/);
    expect(res.json().client_secret).toBeUndefined();
  });

  it('refuses redirect URIs that are not an app of its own', async () =>
  {
    const refused = ['http://example.com/callback', 'javascript:alert(1)', 'data:text/html,x', 'https://user:pw@example.com/cb', 'https://example.com/cb#frag'];
    const answers = await Promise.all(refused.map((uri) => register([uri])));
    answers.forEach((res) =>
    {
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe('invalid_redirect_uri');
    });
    expect((await register([])).statusCode).toBe(400);
    expect((await register(['cursor://anysphere.cursor-mcp/oauth/callback'])).statusCode).toBe(201);
  });

  it('refuses a client that wants a secret', async () =>
  {
    const res = await register([CLAUDE_CALLBACK], { token_endpoint_auth_method: 'client_secret_post' });
    expect(res.json().error).toBe('invalid_client_metadata');
  });
});

describe('consent', () =>
{
  it('tells the page who asks, for what, and as whom', async () =>
  {
    const flow = await startFlow({ scope: 'scripts:read scripts:write offline_access' });
    const res = await app.inject({ method: 'GET', url: '/oauth/request', headers: session('alice'), query: flow.params });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({
      client: { name: 'Test client', uri: null, host: 'claude.ai', verified: false },
      scopes: ['scripts:read', 'scripts:write'],
      account: { username: 'alice', verified: true },
    });
  });

  it('needs a signed-in user', async () =>
  {
    const flow = await startFlow();
    expect((await app.inject({ method: 'GET', url: '/oauth/request', query: flow.params })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/oauth/decision', payload: { params: flow.params, approve: true } })).statusCode).toBe(401);
  });

  it('shows an error instead of redirecting when the request is not sound', async () =>
  {
    const cases: Array<[Record<string, string>, string]> = [
      [{ redirect_uri: 'https://evil.example/callback' }, 'invalid_request'],
      [{ client_id: 'nobody' }, 'invalid_client'],
      [{ response_type: 'token' }, 'unsupported_response_type'],
      [{ code_challenge_method: 'plain' }, 'invalid_request'],
      [{ code_challenge: 'short' }, 'invalid_request'],
      [{ resource: 'https://other.example/mcp' }, 'invalid_target'],
    ];
    const flows = await Promise.all(cases.map(([overrides]) => startFlow(overrides)));
    const answers = await Promise.all(flows.map((flow) => decide(flow, 'alice')));
    answers.forEach((res, i) =>
    {
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe(cases[i][1]);
    });
  });

  it('sends a refusal back to the client as access_denied', async () =>
  {
    const flow = await startFlow();
    const redirect = new URL((await decide(flow, 'alice', { approve: false })).json().data.redirect);
    expect(redirect.origin + redirect.pathname).toBe(CLAUDE_CALLBACK);
    expect(Object.fromEntries(redirect.searchParams)).toEqual({ error: 'access_denied', state: 'xyz', iss: 'http://localhost:4100' });
  });

  it('does not let an unconfirmed account connect an app', async () =>
  {
    const res = await decide(await startFlow(), 'newbie');
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('email_not_verified');
  });

  it('accepts any port on the loopback host, and nothing else that differs', async () =>
  {
    const registered = ['http://localhost/callback', 'http://127.0.0.1:7777/cb?x=1'];
    expect(clients.matchesRedirectUri(registered, 'http://localhost:53124/callback')).toBe(true);
    expect(clients.matchesRedirectUri(registered, 'http://127.0.0.1:1/cb?x=1')).toBe(true);
    expect(clients.matchesRedirectUri(registered, 'http://localhost:53124/other')).toBe(false);
    expect(clients.matchesRedirectUri(registered, 'http://127.0.0.1:1/cb')).toBe(false);
    expect(clients.matchesRedirectUri(registered, 'http://127.0.0.1:53124/callback')).toBe(false);
    expect(clients.matchesRedirectUri(registered, 'https://localhost:53124/callback')).toBe(false);
    expect(clients.matchesRedirectUri([CLAUDE_CALLBACK], 'https://claude.ai:444/api/mcp/auth_callback')).toBe(false);
  });
});

describe('POST /oauth/token', () =>
{
  it('exchanges the code for tokens of the scopes the user chose', async () =>
  {
    const { redirect, res, tokens } = await connect('alice', { approve: true, scopes: ['scripts:write', 'made:up'] });
    expect(redirect.searchParams.get('state')).toBe('xyz');
    expect(redirect.searchParams.get('iss')).toBe('http://localhost:4100');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'scripts:read scripts:write' });
    expect(tokens.access_token).toMatch(/^ay_at_/);
    expect(tokens.refresh_token).toMatch(/^ay_rt_/);

    const grant = await store.verifyAccess(tokens.access_token);
    expect(grant).toMatchObject({ username: 'alice', scopes: ['scripts:read', 'scripts:write'], resource: MCP });
  });

  it('never grants more than the client asked for', async () =>
  {
    const { tokens } = await connect('alice', { approve: true, scopes: ['scripts:read', 'scripts:write', 'scripts:publish'] }, { scope: 'scripts:read' });
    expect(tokens.scope).toBe('scripts:read');
  });

  it('refuses a wrong PKCE proof, and the code is spent by the attempt', async () =>
  {
    const flow = await startFlow();
    const code = new URL((await decide(flow, 'alice')).json().data.redirect).searchParams.get('code')!;
    const form = { grant_type: 'authorization_code', code, client_id: flow.clientId, redirect_uri: flow.redirectUri };
    const wrong = await token({ ...form, code_verifier: pkce().verifier });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error).toBe('invalid_grant');
    expect((await token({ ...form, code_verifier: flow.verifier })).json().error).toBe('invalid_grant');
  });

  it('ends the connection when a code is offered twice', async () =>
  {
    const { flow, redirect, tokens } = await connect();
    const again = await token({
      grant_type: 'authorization_code',
      code: redirect.searchParams.get('code')!,
      code_verifier: flow.verifier,
      client_id: flow.clientId,
    });
    expect(again.json().error).toBe('invalid_grant');
    expect(await store.verifyAccess(tokens.access_token)).toBeNull();
  });

  it('refuses a code for another client or another redirect URI', async () =>
  {
    const other = (await register()).json().client_id as string;
    const flowA = await startFlow();
    const codeA = new URL((await decide(flowA, 'alice')).json().data.redirect).searchParams.get('code')!;
    expect((await token({ grant_type: 'authorization_code', code: codeA, code_verifier: flowA.verifier, client_id: other })).json().error).toBe('invalid_grant');

    const flowB = await startFlow();
    const codeB = new URL((await decide(flowB, 'alice')).json().data.redirect).searchParams.get('code')!;
    const res = await token({ grant_type: 'authorization_code', code: codeB, code_verifier: flowB.verifier, client_id: flowB.clientId, redirect_uri: 'https://claude.ai/elsewhere' });
    expect(res.json().error).toBe('invalid_grant');
  });

  it('replaces a refresh token on use, and ends the connection when an old one comes back', async () =>
  {
    const { flow, tokens } = await connect();
    const first = await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: flow.clientId });
    expect(first.statusCode).toBe(200);
    const renewed = first.json();
    expect(renewed.refresh_token).not.toBe(tokens.refresh_token);
    expect(await store.verifyAccess(renewed.access_token)).not.toBeNull();

    // Within the grace a second use is a retry after a lost answer.
    expect((await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: flow.clientId })).statusCode).toBe(200);

    // Long after, it is a copy: move the replacement into the past and offer it again.
    const { db } = await import('../../src/db/client');
    const { oauthTokens } = await import('../../src/db/schema');
    const { isNotNull } = await import('drizzle-orm');
    await db.update(oauthTokens).set({ replaced: new Date(Date.now() - 60_000) }).where(isNotNull(oauthTokens.replaced));
    const stolen = await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: flow.clientId });
    expect(stolen.json().error).toBe('invalid_grant');
    expect(await store.verifyAccess(renewed.access_token)).toBeNull();
    expect((await token({ grant_type: 'refresh_token', refresh_token: renewed.refresh_token, client_id: flow.clientId })).json().error).toBe('invalid_grant');
  });

  it('answers unknown grant types and tokens in the words clients parse', async () =>
  {
    expect((await token({ grant_type: 'password' })).json().error).toBe('unsupported_grant_type');
    expect((await token({ grant_type: 'refresh_token', refresh_token: 'ay_rt_nothing' })).json().error).toBe('invalid_grant');
    expect(await store.verifyAccess('ay_at_nothing')).toBeNull();
    expect(await store.verifyAccess('not-even-ours')).toBeNull();
  });

  it('takes JSON as well as a form', async () =>
  {
    const flow = await startFlow();
    const code = new URL((await decide(flow, 'alice')).json().data.redirect).searchParams.get('code')!;
    const res = await app.inject({ method: 'POST', url: '/oauth/token', payload: { grant_type: 'authorization_code', code, code_verifier: flow.verifier, client_id: flow.clientId } });
    expect(res.statusCode).toBe(200);
  });
});

describe('ending a connection', () =>
{
  it('lists the user\'s connected apps and ends one at once', async () =>
  {
    const { tokens } = await connect('alice');
    const list = (await app.inject({ method: 'GET', url: '/oauth/grants', headers: session('alice') })).json().data as Array<{ id: string; client: { name: string; host: string }; scopes: string[] }>;
    expect(list.length).toBeGreaterThan(0);
    expect(list[0].client).toMatchObject({ name: 'Test client', host: 'claude.ai' });

    const mine = (await store.verifyAccess(tokens.access_token))!.grantId;
    expect((await app.inject({ method: 'DELETE', url: `/oauth/grants/${mine}`, headers: session('newbie') })).statusCode).toBe(404);
    expect(await store.verifyAccess(tokens.access_token)).not.toBeNull();
    expect((await app.inject({ method: 'DELETE', url: `/oauth/grants/${mine}`, headers: session('alice') })).statusCode).toBe(200);
    expect(await store.verifyAccess(tokens.access_token)).toBeNull();
    expect((await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token })).json().error).toBe('invalid_grant');
  });

  it('lets the client hand its tokens back', async () =>
  {
    const { tokens } = await connect('alice');
    const revoke = (value: string) => app.inject({ method: 'POST', url: '/oauth/revoke', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: `token=${value}` });
    expect((await revoke('ay_rt_unknown')).statusCode).toBe(200);
    expect((await revoke(tokens.refresh_token)).statusCode).toBe(200);
    expect(await store.verifyAccess(tokens.access_token)).toBeNull();
  });

  it('forgets expired codes and tokens', async () =>
  {
    const { tokens } = await connect('alice');
    const { db } = await import('../../src/db/client');
    const { oauthTokens } = await import('../../src/db/schema');
    await db.update(oauthTokens).set({ expires: new Date(Date.now() - 1000) });
    expect(await store.verifyAccess(tokens.access_token)).toBeNull();
    expect(await store.purge()).toBeGreaterThan(0);
    expect((await db.select().from(oauthTokens)).length).toBe(0);
  });
});

describe('a client named by its metadata document', () =>
{
  const CLIENT_ID = 'https://client.example/oauth/client.json';
  const document = (overrides: Record<string, unknown> = {}) => ({
    client_id: CLIENT_ID,
    client_name: 'Example client',
    client_uri: 'https://client.example',
    redirect_uris: ['https://client.example/callback'],
    token_endpoint_auth_method: 'none',
    ...overrides,
  });

  let served: unknown = document();
  let fetched = 0;

  beforeAll(() =>
  {
    clients.network.resolve = async (host) => (host === 'internal.example' ? ['10.0.0.5'] : ['93.184.216.34']);
    clients.network.fetch = async () =>
    {
      fetched += 1;
      return new Response(JSON.stringify(served), { status: 200, headers: { 'content-type': 'application/json' } });
    };
  });

  it('is read once, shown with its own host, and connects like any other', async () =>
  {
    const { challenge, verifier } = pkce();
    const params = { response_type: 'code', client_id: CLIENT_ID, redirect_uri: 'https://client.example/callback', code_challenge: challenge, code_challenge_method: 'S256' };
    const shown = await app.inject({ method: 'GET', url: '/oauth/request', headers: session('alice'), query: params });
    expect(shown.json().data.client).toEqual({ name: 'Example client', uri: 'https://client.example/', host: 'client.example', verified: true });

    const redirect = new URL((await app.inject({ method: 'POST', url: '/oauth/decision', headers: session('alice'), payload: { params, approve: true } })).json().data.redirect);
    const res = await token({ grant_type: 'authorization_code', code: redirect.searchParams.get('code')!, code_verifier: verifier, client_id: CLIENT_ID });
    expect(res.statusCode).toBe(200);
    expect(fetched).toBe(1);
  });

  it('is refused when the document names another client, wants a secret, or is not on a public address', async () =>
  {
    const ask = (clientId: string) => app.inject({ method: 'GET', url: '/oauth/request', headers: session('alice'), query: { response_type: 'code', client_id: clientId, redirect_uri: 'https://client.example/callback', code_challenge: pkce().challenge, code_challenge_method: 'S256' } });

    served = document({ client_id: 'https://client.example/another.json' });
    expect((await ask('https://client.example/mismatch.json')).json().code).toBe('invalid_client');

    served = document({ client_id: 'https://client.example/secret.json', token_endpoint_auth_method: 'private_key_jwt' });
    expect((await ask('https://client.example/secret.json')).json().code).toBe('invalid_client');

    expect((await ask('https://internal.example/client.json')).json().code).toBe('invalid_client');
    expect((await ask('https://127.0.0.1/client.json')).json().code).toBe('invalid_client');
  });

  it('is only a document URL when it is https with a path and one spelling', () =>
  {
    expect(clients.isClientDocumentUrl(CLIENT_ID)).toBe(true);
    expect(clients.isClientDocumentUrl('https://client.example/')).toBe(false);
    expect(clients.isClientDocumentUrl('http://client.example/client.json')).toBe(false);
    expect(clients.isClientDocumentUrl('https://client.example/a/../client.json')).toBe(false);
    expect(clients.isClientDocumentUrl('https://client.example/client.json#x')).toBe(false);
    expect(clients.isClientDocumentUrl('ay_client_abc')).toBe(false);
  });
});
