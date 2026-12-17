/**
 * tests/unit/mcp.test.ts — the MCP endpoint (routes/mcp.ts, mcp/) as a client meets it.
 *
 * The official MCP client connects to a listening server knowing only the endpoint's address:
 * it has to find the sign-in from the 401, register itself, and come back with a token. The
 * test plays the one part a person does, the consent page. One client speaks the 2026-07-28
 * revision of the protocol, the others the one before. After that: every group of tools,
 * what a connection may not do without the scope for it, and that publishing from here
 * leaves a version as publishing from the editor does.
 */

import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyReply } from 'fastify';
import { Client, StreamableHTTPClientTransport, UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/client';

const SECRET = 'test-secret-for-mcp';
const FRONTEND = 'https://app.example.com';
const CALLBACK = 'http://localhost:9999/callback';

let app: FastifyInstance;
let origin = '';
let store: typeof import('../../src/services/ScriptStore')['scriptStore'];

const PARAMS = {
  WIDTH: { name: 'WIDTH', type: 'number', label: 'Width', order: 0, units: 'mm', default: 4000, schema: { type: 'number', default: 4000, minimum: 2000, maximum: 10000, multipleOf: 10 } },
};

async function freePort(): Promise<number>
{
  return new Promise((resolve) =>
  {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () =>
    {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

const session = (sub: string) => ({ authorization: `Bearer ${app.jwt.sign({ sub, email: `${sub}@example.com`, name: sub })}` });

/** What an MCP client keeps between the steps of signing in. */
class TestProvider implements OAuthClientProvider
{
  authorizationUrl: URL | null = null;
  private info: unknown;
  private kept: unknown;
  private verifier = '';
  private discovery: unknown;

  constructor(private readonly scope?: string) {}

  get redirectUrl() { return CALLBACK; }
  get clientMetadata() { return { client_name: 'Test assistant', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], ...(this.scope ? { scope: this.scope } : {}) }; }
  clientInformation() { return this.info as never; }
  saveClientInformation(info: unknown) { this.info = info; }
  tokens() { return this.kept as never; }
  saveTokens(tokens: unknown) { this.kept = tokens; }
  redirectToAuthorization(url: URL) { this.authorizationUrl = url; }
  saveCodeVerifier(verifier: string) { this.verifier = verifier; }
  codeVerifier() { return this.verifier; }
  saveDiscoveryState(state: unknown) { this.discovery = state; }
  discoveryState() { return this.discovery as never; }
  accessToken(): string { return (this.kept as { access_token: string }).access_token; }
}

/**
 * Connect the official client as `user`, who ticks `scopes` on the consent page. Returns the
 * client and what it holds.
 */
async function connect(user: string, scopes: string[], revision?: string): Promise<{ client: Client; provider: TestProvider }>
{
  // Without a revision the client does as clients of the revision before do; with one it
  // speaks exactly that revision or fails.
  const options = revision ? { versionNegotiation: { mode: { pin: revision } } } : {};
  const provider = new TestProvider();
  const first = new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { authProvider: provider });
  await expect(new Client({ name: 'test', version: '1.0.0' }).connect(first)).rejects.toBeInstanceOf(UnauthorizedError);

  // The consent page: the browser was sent to the editor with the request in the query.
  const asked = provider.authorizationUrl!;
  expect(asked.origin + asked.pathname).toBe(`${FRONTEND}/oauth/authorize`);
  const decision = await app.inject({
    method: 'POST', url: '/oauth/decision', headers: session(user),
    payload: { params: Object.fromEntries(asked.searchParams), approve: true, scopes },
  });
  const back = new URL(decision.json().data.redirect);
  expect(back.searchParams.get('state')).toBe(asked.searchParams.get('state'));
  // Code and issuer, as the client reads them from its callback.
  await first.finishAuth(back.searchParams);

  const client = new Client({ name: 'test', version: '1.0.0' }, options);
  await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { authProvider: provider }));
  return { client, provider };
}

interface Told { text: string; isError: boolean; image?: { data: string; mimeType: string } }

async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<Told>
{
  const result = await client.callTool({ name, arguments: args }) as { content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>; isError?: boolean };
  const image = result.content.find((c) => c.type === 'image');
  return {
    text: result.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n'),
    isError: result.isError === true,
    image: image ? { data: image.data!, mimeType: image.mimeType! } : undefined,
  };
}

let alice: Client;
let aliceProvider: TestProvider;

beforeAll(async () =>
{
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  const root = mkdtempSync(join(tmpdir(), 'ay-mcp-'));
  process.env.SERVER_DATABASE_URL = 'memory://';
  process.env.SERVER_AI_PUBLIC_URL = origin;
  process.env.FRONTEND_URL = FRONTEND;
  process.env.SERVER_API_BASE_URL = '/api';
  process.env.SERVER_THUMBNAIL_PATH = join(root, 'thumbnails');
  process.env.SERVER_THUMBNAIL_LOG = join(root, 'thumbnails.log');

  const { runMigrations } = await import('../../src/db/migrate');
  await runMigrations();
  const { userService } = await import('../../src/services/UserService');
  const users = await Promise.all(['alice', 'bob'].map((name) => userService.register(`${name}@example.com`, 'correct horse battery', name)));
  await Promise.all(users.map((user) => userService.markEmailVerified(user.id)));
  ({ scriptStore: store } = await import('../../src/services/ScriptStore'));

  app = Fastify();
  await app.register(import('@fastify/jwt'), { secret: SECRET });
  await app.register(import('@fastify/rate-limit'), { global: false });
  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) =>
  {
    try { await request.jwtVerify(); }
    catch { reply.code(401).send({ success: false, error: 'Unauthorized' }); }
  });
  const { setupErrorHandling } = await import('../../src/plugin');
  setupErrorHandling(app);
  await app.register((await import('../../src/routes/oauth')).registerOAuthRoutes);
  await app.register((await import('../../src/routes/mcp')).registerMcpRoutes);
  await app.listen({ port, host: '127.0.0.1' });

  ({ client: alice, provider: aliceProvider } = await connect('alice', ['scripts:read', 'scripts:write', 'scripts:publish'], '2026-07-28'));
});

afterAll(async () => { await app.close(); });

describe('the endpoint', () =>
{
  it('answers a call without a token with where to sign in and what to ask for', async () =>
  {
    const res = await app.inject({ method: 'POST', url: '/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
    expect(res.statusCode).toBe(401);
    const challenge = String(res.headers['www-authenticate']);
    expect(challenge).toContain(`resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`);
    expect(challenge).toContain('scope="scripts:read scripts:write scripts:publish"');
    expect((await app.inject({ method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ay_at_made-up' }, payload: {} })).statusCode).toBe(401);
  });

  it('lets the official client sign in from the address alone, and lists the tools', async () =>
  {
    const { tools } = await alice.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'configurator_link', 'get_example', 'get_script', 'list_my_configurators', 'list_my_scripts', 'lookup_api', 'modelling_guide',
      'preview_social_card', 'publish_script', 'read_docs', 'save_script', 'search_library', 'share_script', 'unpublish_configurator',
      'update_configurator', 'whoami',
    ]);
    expect(alice.getInstructions()).toContain('Archiyou');
    expect(alice.getServerVersion()).toMatchObject({ name: 'archiyou' });
    expect(alice.getNegotiatedProtocolVersion()).toBe('2026-07-28');
    expect((await call(alice, 'whoami')).text).toContain('Connected to Archiyou as alice');
  });

  it('serves a client of the protocol revision before, without a session', async () =>
  {
    const res = await app.inject({
      method: 'POST', url: '/mcp',
      headers: { authorization: `Bearer ${aliceProvider.accessToken()}`, accept: 'application/json, text/event-stream' },
      payload: { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'whoami', arguments: {} } },
    });
    expect(res.statusCode).toBe(200);
    // As JSON or as a one-event stream: both are answers to that revision.
    expect(res.body).toContain('Connected to Archiyou as alice');
  });

  it('keeps the two kinds of token apart: a session is no connection, a connection no session', async () =>
  {
    const asSession = await app.inject({ method: 'POST', url: '/mcp', headers: session('alice'), payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
    expect(asSession.statusCode).toBe(401);
    const asConnection = await app.inject({ method: 'GET', url: '/oauth/grants', headers: { authorization: `Bearer ${aliceProvider.accessToken()}` } });
    expect(asConnection.statusCode).toBe(401);
  });

  it('stops at once when the user ends the connection', async () =>
  {
    const { client, provider } = await connect('bob', ['scripts:read']);
    // This one as most clients still connect: the revision before, with its handshake.
    expect(client.getNegotiatedProtocolVersion()).toBe('2025-11-25');
    expect((await call(client, 'whoami')).text).toContain('bob');
    const grants = (await app.inject({ method: 'GET', url: '/oauth/grants', headers: session('bob') })).json();
    expect(grants.mcp).toBe(`${origin}/mcp`);
    expect(grants.data[0].client.name).toBe('Test assistant');
    await app.inject({ method: 'DELETE', url: `/oauth/grants/${grants.data[0].id}`, headers: session('bob') });
    const res = await app.inject({ method: 'POST', url: '/mcp', headers: { authorization: `Bearer ${provider.accessToken()}` }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
    expect(res.statusCode).toBe(401);
  });
});

describe('the reference', () =>
{
  it('gives the modelling guide, the API, the docs and the examples', async () =>
  {
    const guide = await call(alice, 'modelling_guide');
    expect(guide.text).toContain('$PARAMS.define');
    expect(guide.text).toContain('lookup_api');
    expect((await call(alice, 'lookup_api', { query: 'box' })).text).toContain('box(');
    expect((await call(alice, 'read_docs')).text).toContain('read_docs <topic>:');
    expect((await call(alice, 'get_example')).text).toContain('programmaticparams');
    expect((await call(alice, 'get_example', { name: 'programmaticparams' })).text).toContain('$PARAMS.define');
    const none = await call(alice, 'lookup_api', { query: 'zzzqq' });
    expect(none.isError).toBe(true);
    expect(none.text).toContain('read_docs');
  });
});

describe('saving', () =>
{
  it('creates a script, saves a new version of it, and keeps the one before', async () =>
  {
    const created = await call(alice, 'save_script', { name: 'Shelf', code: 'box(10, 20, 30);', mode: 'create', description: 'A shelf.' });
    expect(created.isError).toBe(false);
    expect(created.text).toContain(`${FRONTEND}/editor/shelf`);

    const updated = await call(alice, 'save_script', { name: 'shelf', code: 'box(10, 20, 40);', mode: 'update' });
    expect(updated.text).toContain('Saved a new version');

    const fileId = (await store.resolveFileIdByName('alice', 'shelf'))!;
    expect((await store.listVersions('alice', fileId)).length).toBe(2);
    const read = await call(alice, 'get_script', { name: 'shelf' });
    expect(read.text).toContain('box(10, 20, 40);');
    expect(read.text).toContain('Description: A shelf.');
    expect((await call(alice, 'list_my_scripts')).text).toContain('shelf  —  not published');

    expect((await call(alice, 'save_script', { name: 'shelf', code: 'box(10, 20, 40);', mode: 'update' })).text).toContain('nothing was saved');
    expect((await store.listVersions('alice', fileId)).length).toBe(2);
  });

  it('never writes over a script by accident, or makes one by a slip of the name', async () =>
  {
    const taken = await call(alice, 'save_script', { name: 'shelf', code: 'box(1);', mode: 'create' });
    expect(taken.isError).toBe(true);
    expect(taken.text).toContain('already have a script named "shelf"');
    const absent = await call(alice, 'save_script', { name: 'shelff', code: 'box(1);', mode: 'update' });
    expect(absent.isError).toBe(true);
    expect((await call(alice, 'get_script', { name: 'shelf' })).text).toContain('box(10, 20, 40);');
  });

  it('is refused on a connection that may only read', async () =>
  {
    const { client } = await connect('bob', ['scripts:read']);
    const refused = await call(client, 'save_script', { name: 'mine', code: 'box(1);', mode: 'create' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('may not save scripts');
    expect(await store.resolveFileIdByName('bob', 'mine')).toBeNull();
    const publish = await call(client, 'publish_script', { name: 'mine', listed: false });
    expect(publish.text).toContain('may not publish or share scripts');
  });
});

describe('publishing', () =>
{
  beforeAll(async () =>
  {
    await store.create('alice', { name: 'house', author: 'alice', code: 'box($WIDTH, 10, 10);', description: 'A small house.', params: PARAMS });
  });

  it('publishes a version as the editor does: next free version, defaults, address', async () =>
  {
    const told = await call(alice, 'publish_script', { name: 'house', listed: true, title: 'Ur house' });
    expect(told.isError).toBe(false);
    expect(told.text).toContain('Published alice/house as version 0.1');
    expect(told.text).toContain(`${FRONTEND}/configurators/alice/house:0.1`);
    expect(told.text).toContain('downloads offered: Model, Data, Documents');

    const stored = (await store.getPublished('alice', 'house'))!;
    expect(stored.published).toMatchObject({ title: 'Ur house', description: 'A small house.', public: true, licence: 'CC0-1.0', validated: false });
    expect(stored.code).toBe('box($WIDTH, 10, 10);');

    const again = await call(alice, 'publish_script', { name: 'house', listed: false });
    expect(again.text).toContain('version 0.2');
    expect((await call(alice, 'publish_script', { name: 'house', listed: false, version: '0.1' })).isError).toBe(true);

    const list = await call(alice, 'list_my_configurators');
    expect(list.text).toContain('house:0.2  —  by link only  —  no picture yet');
    expect(list.text).toContain('house:0.1  —  listed');
  });

  it('shows what a link looks like when posted, on the values asked for', async () =>
  {
    const card = await call(alice, 'preview_social_card', { name: 'house', version: '0.1', values: { width: 6000 } });
    expect(card.image?.mimeType).toBe('image/png');
    const png = Buffer.from(card.image!.data, 'base64');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    expect(card.text).toContain('Title: Ur house');
    expect(card.text).toContain('Values shown: Width 6000 mm');
    expect(card.text).toContain(`Link: ${FRONTEND}/configurators/alice/house:0.1?WIDTH=6000`);
    expect(card.text).toContain(`Card image: ${FRONTEND}/api/cards/alice/house:0.1.png?WIDTH=6000`);
    expect(card.text).toContain('No picture of the model yet');

    const link = await call(alice, 'configurator_link', { name: 'house', version: '0.1', values: { WIDTH: 6000 }, lang: 'nl' });
    expect(link.text).toContain(`${FRONTEND}/configurators/alice/house:0.1?lang=nl&WIDTH=6000`);
    const wrong = await call(alice, 'configurator_link', { name: 'house', values: { DEPTH: 1 } });
    expect(wrong.isError).toBe(true);
    expect(wrong.text).toContain('It has: WIDTH');
  });

  it('edits what a published version says, and takes one offline', async () =>
  {
    const told = await call(alice, 'update_configurator', { name: 'house', version: '0.1', description: 'A house to live in.', listed: false });
    expect(told.text).toContain('Description: A house to live in.');
    const stored = (await store.getPublished('alice', 'house', '0.1'))!;
    expect(stored.published).toMatchObject({ title: 'Ur house', description: 'A house to live in.', public: false });
    expect(stored.published?.fulfillments?.length).toBe(3);

    expect((await call(alice, 'unpublish_configurator', { name: 'house', version: '0.2' })).text).toContain('alice/house:0.2 is offline');
    expect(await store.getPublished('alice', 'house', '0.2')).toBeNull();
    expect(await store.getPublished('alice', 'house', '0.1')).not.toBeNull();
    expect((await call(alice, 'unpublish_configurator', { name: 'house', version: '0.9' })).isError).toBe(true);
  });

  it('shares the components a configurator needs before it publishes, and refuses when one is missing', async () =>
  {
    await store.create('alice', { name: 'leg', author: 'alice', code: 'box(4, 4, 70);' });
    await store.create('alice', { name: 'table', author: 'alice', code: "leg = $component('./leg'); box(100, 60, 4);" });
    const told = await call(alice, 'publish_script', { name: 'table', listed: false });
    expect(told.isError).toBe(false);
    expect(told.text).toContain('Shared so the configurator can read them: leg 0.1');
    expect((await store.getShared('alice', 'leg'))?.code).toBe('box(4, 4, 70);');

    // Unchanged, it is not shared a second time.
    expect((await call(alice, 'publish_script', { name: 'table', listed: false })).text).not.toContain('Shared so the configurator');

    await store.create('alice', { name: 'stool', author: 'alice', code: "seat = $component('./seat');" });
    const refused = await call(alice, 'publish_script', { name: 'stool', listed: false });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('seat');
    expect(await store.getPublished('alice', 'stool')).toBeNull();
  });

  it('shares a script with everyone or with the users named, who must exist', async () =>
  {
    await store.create('alice', { name: 'bracket', author: 'alice', code: 'box(5);' });
    const unknown = await call(alice, 'share_script', { name: 'bracket', only_users: ['nobody'] });
    expect(unknown.isError).toBe(true);
    const told = await call(alice, 'share_script', { name: 'bracket', only_users: ['Bob'] });
    expect(told.text).toContain('Shared alice/bracket as version 0.1, with bob');
    expect((await store.getShared('alice', 'bracket'))?.shared?.onlyUsers).toEqual(['bob']);
  });
});

describe('the library, as another user', () =>
{
  it('finds what is listed and reads what it may', async () =>
  {
    await call(alice, 'update_configurator', { name: 'house', version: '0.1', listed: true });
    const { client: bob } = await connect('bob', ['scripts:read']);

    const found = await call(bob, 'search_library', { query: 'house' });
    expect(found.text).toContain('alice/house:0.1');
    expect(found.text).not.toContain('table');

    expect((await call(bob, 'get_script', { name: 'house', author: 'alice' })).text).toContain('box($WIDTH, 10, 10);');
    // shared with bob by name
    expect((await call(bob, 'get_script', { name: 'bracket', author: 'alice' })).text).toContain('box(5);');
    // alice's working copies are hers alone
    const closed = await call(bob, 'get_script', { name: 'shelf', author: 'alice' });
    expect(closed.isError).toBe(true);
    expect((await call(bob, 'list_my_scripts')).text).toContain('No scripts yet');
  });
});
