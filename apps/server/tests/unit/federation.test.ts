/**
 * tests/unit/federation.test.ts — the community's fediverse account (services/federation,
 * routes/federation.ts) against a pretend remote server, all of it at `fetch`: its actor is
 * served from there, its requests are signed with its own key, and what goes out to it is
 * caught there. No queue: deliveries and inbox work happen inside the request, so a test can look
 * right after.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { generateCryptoKeyPair, signRequest, type Context, type Federation } from '@fedify/fedify';
import { Create, CryptographicKey, Delete, Document, Follow, Note, Person, Undo } from '@fedify/vocab';

const FRONTEND = 'https://archiyou.test';
const REMOTE = 'https://remote.test';
const ANA = new URL(`${REMOTE}/users/ana`);
const ANA_INBOX = new URL(`${REMOTE}/users/ana/inbox`);
const SHARED_INBOX = new URL(`${REMOTE}/inbox`);
const ACTOR = new URL(`${FRONTEND}/ap/actor/community`);

const dataDir = mkdtempSync(join(tmpdir(), 'federation-'));

let app: FastifyInstance;
let federation: Federation<void>;
let anaKeys: CryptoKeyPair;
/** The pretend remote server's documents, by URL without fragment. */
const remoteDocs = new Map<string, unknown>();
/** What this server sent out, by inbox. */
const sent: Array<{ url: string; body: Record<string, unknown> }> = [];
let photo: Buffer;

/** POST an activity from ana to one of our inboxes, signed with her key (or not). */
async function deliver(activity: { toJsonLd(): Promise<unknown> }, inbox = '/ap/inbox', signed = true)
{
  const body = JSON.stringify(await activity.toJsonLd());
  const unsigned = new Request(`${FRONTEND}${inbox}`, {
    method: 'POST',
    headers: { 'content-type': 'application/activity+json', host: 'archiyou.test' },
    body,
  });
  const request = signed ? await signRequest(unsigned, anaKeys.privateKey, new URL(`${ANA.href}#main-key`)) : unsigned;
  const headers = Object.fromEntries(request.headers.entries());
  return app.inject({ method: 'POST', url: inbox, headers, payload: body });
}

const ctx = (): Context<void> => federation.createContext(new URL(FRONTEND), undefined);

beforeAll(async () =>
{
  process.env.SERVER_DATABASE_URL = 'memory://';
  process.env.FRONTEND_URL = FRONTEND;
  process.env.SERVER_CONTRIBUTION_PATH = dataDir;
  process.env.SERVER_ACTIVITYPUB = 'on';
  process.env.SERVER_ACTIVITYPUB_POST_DELAY_MS = '0';
  // The root .env may set another one; the card's address is checked below
  process.env.SERVER_API_BASE_URL = '/api';
  const { runMigrations } = await import('../../src/db/migrate');
  await runMigrations();

  const { userService } = await import('../../src/services/UserService');
  const { scriptStore } = await import('../../src/services/ScriptStore');
  await userService.register('maker@example.com', 'password123', 'maker');
  const file = await scriptStore.create('maker', { name: 'bookshelf', code: 'box();' });
  await scriptStore.publish('maker', file.fileId as string, {
    name: 'bookshelf', code: 'box();', version: '1.0.0', description: 'Plywood, five shelves.', tags: ['Furniture', 'garden shed'],
    published: { public: true, title: 'Plywood <bookshelf>' },
  });

  // The pretend remote server: ana, with her key
  anaKeys = await generateCryptoKeyPair('RSASSA-PKCS1-v1_5');
  const ana = new Person({
    id: ANA,
    preferredUsername: 'ana',
    name: 'Ana Maker',
    inbox: ANA_INBOX,
    endpoints: null,
    publicKey: new CryptographicKey({ id: new URL(`${ANA.href}#main-key`), owner: ANA, publicKey: anaKeys.publicKey }),
  });
  remoteDocs.set(ANA.href, await ana.toJsonLd());
  photo = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 200, g: 120, b: 40 } } }).png().toBuffer();

  // Out: deliveries are recorded, ana's photo is served, nothing else is reachable
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: string | URL | Request, init?: RequestInit) =>
  {
    const request = input instanceof Request ? input : new Request(input, init);
    if (request.method === 'POST')
    {
      sent.push({ url: request.url, body: JSON.parse(await request.text()) });
      return new Response(null, { status: 202 });
    }
    const doc = remoteDocs.get(request.url.replace(/#.*$/, ''));
    if (doc)
    {
      return new Response(JSON.stringify(doc), { status: 200, headers: { 'content-type': 'application/activity+json' } });
    }
    if (request.url === `${REMOTE}/media/build.png`)
    {
      return new Response(new Uint8Array(photo), { status: 200, headers: { 'content-type': 'image/png' } });
    }
    return new Response('not here', { status: 404 });
  });

  const { createCommunityFederation } = await import('../../src/services/federation/federation');
  federation = createCommunityFederation({
    queue: undefined,
    userAgent: undefined,
    allowPrivateAddress: true,
  }, { allowPrivateAddress: true });

  app = Fastify();
  const { registerFederationRoutes } = await import('../../src/routes/federation');
  await app.register(registerFederationRoutes, { federation });
  await app.ready();
});

afterAll(async () =>
{
  vi.restoreAllMocks();
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('the community actor', () =>
{
  it('is found by its handle', async () =>
  {
    const res = await app.inject({ method: 'GET', url: '/.well-known/webfinger?resource=acct:community@archiyou.test' });
    expect(res.statusCode).toBe(200);
    expect(res.json().links).toContainEqual(expect.objectContaining({ rel: 'self', href: ACTOR.href }));
  });

  it('is a Service with an inbox and a key; a browser is sent to /community', async () =>
  {
    const res = await app.inject({ method: 'GET', url: '/ap/actor/community', headers: { accept: 'application/activity+json' } });
    expect(res.statusCode).toBe(200);
    const actor = res.json();
    expect(actor).toMatchObject({ type: 'Service', preferredUsername: 'community', inbox: `${ACTOR.href}/inbox` });
    expect(actor.publicKey.publicKeyPem).toContain('BEGIN PUBLIC KEY');

    const html = await app.inject({ method: 'GET', url: '/ap/actor/community', headers: { accept: 'text/html' } });
    expect(html.statusCode).toBe(302);
    expect(html.headers.location).toBe(`${FRONTEND}/community`);

    expect((await app.inject({ method: 'GET', url: '/ap/actor/someone', headers: { accept: 'application/activity+json' } })).statusCode).toBe(404);
  });

  it('says what it is in NodeInfo', async () =>
  {
    const res = await app.inject({ method: 'GET', url: '/ap/nodeinfo/2.1', headers: { accept: 'application/json' } });
    expect(res.json()).toMatchObject({ software: { name: 'archiyou' }, protocols: ['activitypub'] });
  });
});

describe('following and posting', () =>
{
  it('takes a signed Follow and answers with Accept', async () =>
  {
    const follow = new Follow({ id: new URL(`${REMOTE}/follows/1`), actor: ANA, object: ACTOR });
    const res = await deliver(follow, '/ap/actor/community/inbox');
    expect(res.statusCode).toBe(202);
    const accept = sent.find((s) => s.body.type === 'Accept');
    expect(accept?.url).toBe(ANA_INBOX.href);

    const followers = await app.inject({ method: 'GET', url: '/ap/actor/community/followers', headers: { accept: 'application/activity+json' } });
    expect(followers.json().totalItems).toBe(1);
  });

  it('refuses an activity that is not signed', async () =>
  {
    const follow = new Follow({ id: new URL(`${REMOTE}/follows/2`), actor: ANA, object: ACTOR });
    const res = await deliver(follow, '/ap/inbox', false);
    expect(res.statusCode).toBe(401);
  });

  it('posts a new open design once, to its followers, as a Note with its card and hashtags', async () =>
  {
    const { postNewVersions } = await import('../../src/services/federation/posts');
    sent.length = 0;
    const posted = await postNewVersions(ctx());
    expect(posted.map((p) => `${p.scriptAuthor}/${p.scriptName}@${p.version}`)).toEqual(['maker/bookshelf@1.0.0']);

    const create = sent.find((s) => s.body.type === 'Create');
    expect(create?.url).toBe(ANA_INBOX.href);
    const note = create!.body.object as Record<string, unknown>;
    expect(note.content).toContain(`href="${FRONTEND}/designs/maker/bookshelf"`);
    expect(note.content).toContain('Plywood &lt;bookshelf&gt;');
    expect(note.content).toContain('#<span>GardenShed</span>');
    expect(JSON.stringify(note.attachment)).toContain('/api/cards/maker/bookshelf:1.0.0.png');

    // Served at its id, and in the outbox
    const id = new URL(note.id as string);
    const served = await app.inject({ method: 'GET', url: id.pathname, headers: { accept: 'application/activity+json' } });
    expect(served.json()).toMatchObject({ type: 'Note', id: id.href });
    const outbox = await app.inject({ method: 'GET', url: '/ap/actor/community/outbox?cursor=0', headers: { accept: 'application/activity+json' } });
    expect(JSON.stringify(outbox.json())).toContain(id.href);

    // A browser that opens the post lands on the design page
    const html = await app.inject({ method: 'GET', url: id.pathname, headers: { accept: 'text/html' } });
    expect(html.headers.location).toBe(`${FRONTEND}/designs/maker/bookshelf`);

    expect(await postNewVersions(ctx())).toEqual([]);
  });
});

describe('replies from the fediverse', () =>
{
  const firstNote = async (): Promise<URL> =>
  {
    const { postsPage } = await import('../../src/services/federation/posts');
    const [{ post }] = await postsPage(0, 1);
    return new URL(`${FRONTEND}/ap/notes/${post.id}`);
  };

  const talk = async () =>
  {
    const { contributionStore } = await import('../../src/services/ContributionStore');
    const { communityStore } = await import('../../src/services/CommunityStore');
    const design = await communityStore.getDesign('maker', 'bookshelf');
    return contributionStore.listForDesign(design!.fileId);
  };

  it('makes a reply to a post talk on the design, without the mention it starts with', async () =>
  {
    const note = new Note({
      id: new URL(`${REMOTE}/notes/q1`),
      attribution: ANA,
      replyTarget: await firstNote(),
      content: '<p><span class="h-card"><a href="https://archiyou.test/ap/actor/community" class="u-url mention">@<span>community</span></a></span> Which wood &amp; which screws?</p>',
    });
    const res = await deliver(new Create({ id: new URL(`${REMOTE}/notes/q1/activity`), actor: ANA, object: note }));
    expect(res.statusCode).toBe(202);

    const item = (await talk()).contributions.find((c) => c.text === 'Which wood & which screws?');
    expect(item).toMatchObject({ kind: 'talk', source: 'fediverse', displayName: 'Ana Maker', username: null });
  });

  it('makes a reply with a photo a build, and keeps a copy of the photo', async () =>
  {
    const note = new Note({
      id: new URL(`${REMOTE}/notes/b1`),
      attribution: ANA,
      replyTarget: await firstNote(),
      content: '<p>Made it!</p>',
      attachments: [new Document({ url: new URL(`${REMOTE}/media/build.png`), mediaType: 'image/png' })],
    });
    await deliver(new Create({ id: new URL(`${REMOTE}/notes/b1/activity`), actor: ANA, object: note }));

    const build = (await talk()).contributions.find((c) => c.text === 'Made it!');
    expect(build).toMatchObject({ kind: 'build', source: 'fediverse' });
    expect(build?.photos).toHaveLength(1);
    expect(build?.photos[0]).toMatchObject({ width: 64, height: 48 });
  });

  it('ignores a note that someone else claims to have written', async () =>
  {
    const note = new Note({
      id: new URL(`${REMOTE}/notes/fake`),
      attribution: new URL(`${REMOTE}/users/bob`),
      replyTarget: await firstNote(),
      content: '<p>Not from ana</p>',
    });
    await deliver(new Create({ id: new URL(`${REMOTE}/notes/fake/activity`), actor: ANA, object: note }));
    expect((await talk()).contributions.some((c) => c.text === 'Not from ana')).toBe(false);
  });

  it('deletes a reply its writer deleted', async () =>
  {
    const before = (await talk()).contributions.some((c) => c.text === 'Made it!');
    expect(before).toBe(true);
    await deliver(new Delete({ id: new URL(`${REMOTE}/notes/b1#delete`), actor: ANA, object: new URL(`${REMOTE}/notes/b1`) }));
    expect((await talk()).contributions.some((c) => c.text === 'Made it!')).toBe(false);
  });

  it('forgets a follower who undoes the follow', async () =>
  {
    const follow = new Follow({ id: new URL(`${REMOTE}/follows/1`), actor: ANA, object: ACTOR });
    await deliver(new Undo({ id: new URL(`${REMOTE}/follows/1#undo`), actor: ANA, object: follow }));
    const followers = await app.inject({ method: 'GET', url: '/ap/actor/community/followers', headers: { accept: 'application/activity+json' } });
    expect(followers.json().totalItems).toBe(0);
  });
});

describe('helpers', () =>
{
  it('turns a post\'s HTML into text', async () =>
  {
    const { htmlToText } = await import('../../src/services/federation/inbox');
    expect(htmlToText('<p>@community@archiyou.com Hi</p><p>Two<br>lines &#39;ok&#39; &lt;b&gt;</p>')).toBe('Hi\n\nTwo\nlines \'ok\' <b>');
  });

  it('writes a tag as a hashtag', async () =>
  {
    const { hashtag } = await import('../../src/services/federation/posts');
    expect(hashtag('garden shed')).toBe('GardenShed');
    expect(hashtag('3D-print')).toBe('3Dprint');
  });
});
