/**
 * tests/unit/contributions.test.ts — builds and talk on open designs (routes/contributions.ts):
 * posted without an account and shown at once, moderated afterwards by the design's author,
 * the operator and the sender, reported by anyone; photos stored without their metadata; one
 * mail per contribution, which a signed link stops.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, beforeAll, afterAll, vi, afterEach } from 'vitest';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import sharp from 'sharp';

import type { CommunityContribution, CommunityContributionsPage, ModeratedContribution } from '@archiyou/types';

const SECRET = 'test-secret-for-contributions';
const dataDir = mkdtempSync(join(tmpdir(), 'contributions-'));

let app: FastifyInstance;
let emailService: typeof import('../../src/services/EmailService').emailService;
let userService: typeof import('../../src/services/UserService').userService;
let config: typeof import('../../src/config').config;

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
  instance.decorate('requireAdmin', async (request: FastifyRequest, reply: FastifyReply) =>
  {
    try { await request.jwtVerify(); }
    catch { reply.code(401).send({ success: false, error: 'Unauthorized' }); return; }
    if (!(await userService.isAdmin(request.user.sub))) reply.code(403).send({ success: false, error: 'Admin only' });
  });
  const { setupErrorHandling } = await import('../../src/plugin');
  setupErrorHandling(instance);
  await instance.register((await import('../../src/routes/contributions')).registerContributionRoutes);
  await instance.register((await import('../../src/routes/admin')).registerAdminRoutes);
  await instance.ready();
  return instance;
}

const auth = (sub: string) => ({ authorization: `Bearer ${app.jwt.sign({ sub, email: `${sub}@example.com`, name: sub })}` });

/** A form that was open long enough. */
const form = (over: Record<string, unknown> = {}) => ({
  author: 'maker', name: 'bookshelf', kind: 'talk', text: 'Which screws?', startedAt: Date.now() - 20_000, ...over,
});

const post = async (payload: Record<string, unknown>, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: '/contributions', payload, headers });

const shown = async (query = ''): Promise<CommunityContributionsPage> =>
  (await app.inject({ method: 'GET', url: `/community/designs/maker/bookshelf/contributions${query}` })).json().data;

const ids = (page: CommunityContributionsPage): string[] => page.contributions.map((c) => c.id);

const setStatus = (id: string, status: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'PATCH', url: `/contributions/${id}`, payload: { status }, headers });

const upload = (id: string, token: string, body: Buffer, type = 'image/jpeg') =>
  app.inject({ method: 'POST', url: `/contributions/${id}/photos`, payload: body, headers: { 'content-type': type, 'x-contribution-token': token } });

beforeAll(async () =>
{
  process.env.SERVER_DATABASE_URL = 'memory://';
  process.env.SERVER_CONTRIBUTION_PATH = dataDir;
  process.env.SERVER_CONTRIBUTION_RATE_LIMIT = '1000';
  process.env.SERVER_CONTRIBUTION_REPORT_RATE_LIMIT = '1000';
  process.env.SERVER_COMMUNITY_READ_RATE_LIMIT = '1000';
  process.env.SERVER_JWT_SECRET = SECRET;
  const { runMigrations } = await import('../../src/db/migrate');
  await runMigrations();

  ({ userService } = await import('../../src/services/UserService'));
  ({ emailService } = await import('../../src/services/EmailService'));
  ({ config } = await import('../../src/config'));
  const { scriptStore } = await import('../../src/services/ScriptStore');
  await userService.register('maker@example.com', 'password123', 'maker');
  await userService.register('alice@example.com', 'password123', 'alice');
  await userService.register('root@example.com', 'password123', 'root');
  await userService.setAdmin('root', true);

  const publish = async (author: string, name: string, published: Record<string, unknown>) =>
  {
    const file = await scriptStore.create(author, { name, code: 'box();' });
    await scriptStore.publish(author, file.fileId as string, { name, code: 'box();', version: '1.0.0', published });
  };
  await publish('maker', 'bookshelf', { public: true, title: 'Plywood bookshelf' });
  await publish('maker', 'private', { public: false });

  app = await buildApp();
});

afterEach(() => { vi.restoreAllMocks(); });

afterAll(async () =>
{
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('contributing', () =>
{
  it('takes a question without an account and shows it at once', async () =>
  {
    const res = await post(form({ text: '  Which screws?  ', displayName: 'Sam', email: 'sam@example.com' }));
    expect(res.statusCode).toBe(201);
    const { id, token } = res.json().data;
    expect(token).toEqual(expect.any(String));

    const item = (await shown()).contributions.find((c) => c.id === id) as CommunityContribution;
    expect(item).toMatchObject({ kind: 'talk', text: 'Which screws?', displayName: 'Sam', author: 'maker', version: '1.0.0', byAuthor: false, replies: [] });
    expect(item).not.toHaveProperty('email');
    expect(item).not.toHaveProperty('editToken');
  });

  it('takes a build with its sizes and rating, and keeps no address for it', async () =>
  {
    const res = await post(form({ kind: 'build', text: 'Built it!', rating: 5, email: 'b@example.com', values: { WIDTH: 900 }, source: 'qr' }));
    const id = res.json().data.id;
    const item = (await shown('?kind=build')).contributions.find((c) => c.id === id) as CommunityContribution;
    expect(item).toMatchObject({ kind: 'build', rating: 5, values: { WIDTH: 900 }, source: 'qr' });
    const mine = (await app.inject({ method: 'GET', url: '/contributions/mine', headers: auth('maker') })).json().data;
    expect(mine.contributions.find((c: ModeratedContribution) => c.id === id).wantsAnswer).toBe(false);
  });

  it('records the sender when signed in', async () =>
  {
    const id = (await post(form({ text: 'from alice' }), auth('alice'))).json().data.id;
    const item = (await shown()).contributions.find((c) => c.id === id);
    expect(item).toMatchObject({ username: 'alice', displayName: 'alice' });
  });

  it('refuses a design that is not public, an empty question and a bad rating', async () =>
  {
    expect((await post(form({ name: 'private' }))).statusCode).toBe(404);
    expect((await post(form({ name: 'nothing' }))).statusCode).toBe(404);
    expect((await post(form({ text: '   ' }))).statusCode).toBe(422);
    expect((await post(form({ kind: 'build', rating: 9 }))).statusCode).toBe(422);
  });

  it('drops what a bot sends without telling it', async () =>
  {
    const honeypot = await post(form({ text: 'spam one', website: 'http://spam.example' }));
    const tooFast = await post(form({ text: 'spam two', startedAt: Date.now() }));
    expect(honeypot.statusCode).toBe(201);
    expect(tooFast.statusCode).toBe(201);
    const texts = (await shown('?limit=100')).contributions.map((c) => c.text);
    expect(texts).not.toContain('spam one');
    expect(texts).not.toContain('spam two');
  });

  it('threads replies under a question, oldest first', async () =>
  {
    const question = (await post(form({ text: 'How deep?' }))).json().data.id;
    await post(form({ parentId: question, text: 'About 30 cm' }));
    await post(form({ parentId: question, text: 'Thanks' }));
    const thread = (await shown('?limit=100')).contributions.find((c) => c.id === question) as CommunityContribution;
    expect(thread.replies?.map((r) => r.text)).toEqual(['About 30 cm', 'Thanks']);
    expect(ids(await shown('?limit=100'))).not.toContain(thread.replies?.[0].id);
  });

  it('answers only a shown question of the same design', async () =>
  {
    const build = (await post(form({ kind: 'build', text: 'mine' }))).json().data.id;
    expect((await post(form({ parentId: build, text: 'nice' }))).statusCode).toBe(422);
    expect((await post(form({ parentId: '00000000-0000-0000-0000-000000000000', text: 'hi' }))).statusCode).toBe(404);
  });

  it('holds the limit per IP', async () =>
  {
    const saved = config.contributions.rateLimit;
    config.contributions.rateLimit = { max: 2, timeWindow: '1 minute' };
    const limited = await buildApp();
    try
    {
      const send = () => limited.inject({ method: 'POST', url: '/contributions', payload: form() });
      expect((await send()).statusCode).toBe(201);
      expect((await send()).statusCode).toBe(201);
      expect((await send()).statusCode).toBe(429);
    }
    finally
    {
      config.contributions.rateLimit = saved;
      await limited.close();
    }
  });
});

describe('photos', () =>
{
  it('are stored upright, smaller, and without their metadata', async () =>
  {
    const { id, token } = (await post(form({ kind: 'build', text: 'with photo' }))).json().data;
    // 3000 × 1000, turned a quarter by its EXIF orientation, with a camera and copyright in it
    const photo = await sharp({ create: { width: 3000, height: 1000, channels: 3, background: '#c00' } })
      .withExif({ IFD0: { Make: 'TestCam', Copyright: 'Somebody' } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    expect((await sharp(photo).metadata()).exif).toBeDefined();

    const res = await upload(id, token, photo);
    expect(res.statusCode).toBe(201);
    const stored = res.json().data;
    expect(stored).toMatchObject({ width: 667, height: 2000 });

    const served = await app.inject({ method: 'GET', url: stored.url });
    expect(served.statusCode).toBe(200);
    expect(served.headers['content-type']).toBe('image/jpeg');
    const meta = await sharp(served.rawPayload).metadata();
    expect(meta).toMatchObject({ format: 'jpeg', width: 667, height: 2000 });
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();

    const item = (await shown('?kind=build&limit=100')).contributions.find((c) => c.id === id) as CommunityContribution;
    expect(item.photos).toEqual([stored]);
  });

  it('need the sender\'s token, a build, and a real picture', async () =>
  {
    const build = (await post(form({ kind: 'build' }))).json().data;
    const talk = (await post(form())).json().data;
    const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#000' } }).png().toBuffer();
    expect((await upload(build.id, 'wrong', png, 'image/png')).statusCode).toBe(404);
    expect((await upload(talk.id, talk.token, png, 'image/png')).statusCode).toBe(409);
    expect((await upload(build.id, build.token, Buffer.from('<svg></svg>'), 'image/png')).statusCode).toBe(422);
    expect((await upload(build.id, build.token, png, 'image/png')).statusCode).toBe(201);
  });

  it('stop at six', async () =>
  {
    const build = (await post(form({ kind: 'build' }))).json().data;
    const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#000' } }).png().toBuffer();
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await upload(build.id, build.token, png, 'image/png')).statusCode);
    expect(codes).toEqual([201, 201, 201, 201, 201, 201, 429]);
  });
});

describe('moderation', () =>
{
  it('lets the design\'s author hide and show, and nobody else', async () =>
  {
    const id = (await post(form({ text: 'off topic' }))).json().data.id;
    expect((await setStatus(id, 'hidden')).statusCode).toBe(401);
    expect((await setStatus(id, 'hidden', auth('alice'))).statusCode).toBe(403);

    expect((await setStatus(id, 'hidden', auth('maker'))).json().data).toMatchObject({ status: 'hidden', hiddenBy: 'author' });
    expect(ids(await shown('?limit=100'))).not.toContain(id);

    const mine = (await app.inject({ method: 'GET', url: '/contributions/mine?status=hidden', headers: auth('maker') })).json().data;
    expect(mine.contributions.map((c: ModeratedContribution) => c.id)).toContain(id);
    expect((await app.inject({ method: 'GET', url: '/contributions/mine', headers: auth('alice') })).json().data.total).toBe(0);

    expect((await setStatus(id, 'shown', auth('maker'))).statusCode).toBe(200);
    expect(ids(await shown('?limit=100'))).toContain(id);
  });

  it('lets the sender hide their own, but not undo the author', async () =>
  {
    const { id, token } = (await post(form({ text: 'oops' }))).json().data;
    expect((await setStatus(id, 'hidden', { 'x-contribution-token': token })).json().data.hiddenBy).toBe('sender');
    expect((await setStatus(id, 'shown', { 'x-contribution-token': token })).statusCode).toBe(200);

    await setStatus(id, 'hidden', auth('maker'));
    expect((await setStatus(id, 'shown', { 'x-contribution-token': token })).statusCode).toBe(403);
  });

  it('lets the operator overrule, and the author not the operator', async () =>
  {
    const id = (await post(form({ text: 'disputed' }))).json().data.id;
    await setStatus(id, 'hidden', auth('root'));
    expect((await setStatus(id, 'shown', auth('maker'))).statusCode).toBe(403);
    expect((await setStatus(id, 'shown', auth('root'))).json().data.status).toBe('shown');
  });

  it('brings reports to the operator, most reported first, and alerts the team at three', async () =>
  {
    const alert = vi.spyOn(emailService, 'sendTeamAlert').mockResolvedValue('logged');
    const id = (await post(form({ text: 'rude' }))).json().data.id;
    const report = () => app.inject({ method: 'POST', url: `/contributions/${id}/report` });
    await report();
    await report();
    expect(alert).not.toHaveBeenCalled();
    expect((await report()).statusCode).toBe(200);
    expect(alert).toHaveBeenCalledTimes(1);

    expect((await app.inject({ method: 'GET', url: '/admin/contributions', headers: auth('maker') })).statusCode).toBe(403);
    const list = (await app.inject({ method: 'GET', url: '/admin/contributions', headers: auth('root') })).json().data;
    expect(list.contributions[0]).toMatchObject({ id, reports: 3, status: 'shown' });
    expect(list.contributions[0]).not.toHaveProperty('email');
  });
});

describe('mail', () =>
{
  it('tells the author of each contribution, but not of their own', async () =>
  {
    const mail = vi.spyOn(emailService, 'sendContribution').mockResolvedValue('logged');
    await post(form({ kind: 'build', text: 'Look', rating: 4, displayName: 'Sam' }));
    expect(mail).toHaveBeenCalledWith('maker@example.com', expect.objectContaining({
      kind: 'build', design: 'Plywood bookshelf', who: 'Sam', rating: 4,
    }));
    mail.mockClear();
    await post(form({ text: 'A note from me' }), auth('maker'));
    expect(mail).not.toHaveBeenCalled();
  });

  it('tells a sender who left an address about the author\'s answer', async () =>
  {
    const answer = vi.spyOn(emailService, 'sendContributionAnswer').mockResolvedValue('logged');
    vi.spyOn(emailService, 'sendContribution').mockResolvedValue('logged');
    const question = (await post(form({ text: 'Will it hold books?', email: 'Reader@Example.com' }))).json().data.id;
    await post(form({ parentId: question, text: 'me too' }));
    expect(answer).not.toHaveBeenCalled();

    await post(form({ parentId: question, text: 'Yes, 20 kg a shelf.' }), auth('maker'));
    expect(answer).toHaveBeenCalledWith('reader@example.com', expect.objectContaining({ question: 'Will it hold books?', text: 'Yes, 20 kg a shelf.' }));
    const thread = (await shown('?limit=100')).contributions.find((c) => c.id === question);
    expect(thread?.replies?.find((r) => r.byAuthor)?.text).toBe('Yes, 20 kg a shelf.');
  });

  it('stops after the unsubscribe link, one click from a mail app too', async () =>
  {
    const mail = vi.spyOn(emailService, 'sendContribution').mockResolvedValue('logged');
    await post(form({ text: 'first' }));
    const links = mail.mock.calls[0][1].unsubscribe;
    const token = new URL(links.design.page).searchParams.get('token') as string;
    expect(new URL(links.design.oneClick).searchParams.get('token')).toBe(token);

    const info = (await app.inject({ method: 'GET', url: `/unsubscribe?token=${token}` })).json().data;
    expect(info).toEqual({ recipient: '@maker', scope: 'design', design: { author: 'maker', name: 'bookshelf', title: 'Plywood bookshelf' }, done: false });

    const res = await app.inject({
      method: 'POST', url: `/unsubscribe?token=${token}`, payload: 'List-Unsubscribe=One-Click',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.done).toBe(true);

    mail.mockClear();
    await post(form({ text: 'second' }));
    expect(mail).not.toHaveBeenCalled();

    // Back on from the account
    const settings = (await app.inject({ method: 'GET', url: '/community/notifications', headers: auth('maker') })).json().data;
    expect(settings.mutedDesigns).toHaveLength(1);
    await app.inject({ method: 'PUT', url: '/community/notifications', payload: { scope: settings.mutedDesigns[0], on: true }, headers: auth('maker') });
    await post(form({ text: 'third' }));
    expect(mail).toHaveBeenCalledTimes(1);
  });

  it('stops all mail from the account setting', async () =>
  {
    const mail = vi.spyOn(emailService, 'sendContribution').mockResolvedValue('logged');
    const off = await app.inject({ method: 'PUT', url: '/community/notifications', payload: { scope: 'all', on: false }, headers: auth('maker') });
    expect(off.json().data.all).toBe(false);
    await post(form({ text: 'quiet' }));
    expect(mail).not.toHaveBeenCalled();
    await app.inject({ method: 'PUT', url: '/community/notifications', payload: { scope: 'all', on: true }, headers: auth('maker') });
  });

  it('refuses a forged or changed link', async () =>
  {
    const { unsubscribeToken } = await import('../../src/services/EmailOptouts');
    const real = unsubscribeToken('user:maker', 'all');
    const [payload, signature] = real.split('.');
    const otherPayload = Buffer.from(JSON.stringify(['user:alice', 'all'])).toString('base64url');
    expect((await app.inject({ method: 'POST', url: `/unsubscribe?token=${otherPayload}.${signature}` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/unsubscribe?token=${payload}.${signature.slice(0, -2)}xx` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/unsubscribe?token=nonsense' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/unsubscribe' })).statusCode).toBe(422);
  });
});

describe('counts and the author\'s list (M4)', () =>
{
  it('counts the shown builds and talk of a design, and averages its ratings', async () =>
  {
    const { communityStore } = await import('../../src/services/CommunityStore');
    const before = await communityStore.getDesign('maker', 'bookshelf');

    const rated = (await post(form({ kind: 'build', text: 'four', rating: 4 }))).json().data.id;
    await post(form({ kind: 'build', text: 'no rating' }));
    const hidden = (await post(form({ kind: 'build', text: 'one', rating: 1 }))).json().data.id;
    await setStatus(hidden, 'hidden', auth('maker'));
    const question = (await post(form({ text: 'counted once' }))).json().data.id;
    await post(form({ text: 'a reply is not counted', parentId: question }));

    const after = await communityStore.getDesign('maker', 'bookshelf');
    expect(after!.builds - before!.builds).toBe(2);
    expect(after!.talk - before!.talk).toBe(1);
    expect(after!.ratings - before!.ratings).toBe(1);
    expect(after!.rating).toBeGreaterThanOrEqual(1);
    expect(after!.rating).toBeLessThanOrEqual(5);
    expect(rated).toEqual(expect.any(String));
  });

  it('sorts the catalogue by most built, and lists one author\'s designs', async () =>
  {
    const { communityStore } = await import('../../src/services/CommunityStore');
    const { scriptStore } = await import('../../src/services/ScriptStore');
    const file = await scriptStore.create('alice', { name: 'stool', code: 'box();' });
    await scriptStore.publish('alice', file.fileId as string, { name: 'stool', code: 'box();', version: '1.0.0', published: { public: true } });

    const built = await communityStore.listDesigns({ sort: 'built' });
    expect(built.designs.map((d) => d.name)).toEqual(['bookshelf', 'stool']);
    expect(built.designs[1]).toMatchObject({ builds: 0, talk: 0, rating: null, ratings: 0 });
    // the newest first otherwise: the stool came later
    expect((await communityStore.listDesigns({})).designs[0].name).toBe('stool');

    expect((await communityStore.listDesigns({ author: 'Alice' })).designs.map((d) => d.name)).toEqual(['stool']);
  });

  it('puts the questions the author has not answered first, and marks them', async () =>
  {
    const open = (await post(form({ text: 'still open?' }))).json().data.id;
    const done = (await post(form({ text: 'answered soon' }))).json().data.id;
    await post(form({ text: 'Here you go', parentId: done }), auth('maker'));
    // someone else's reply does not answer it
    await post(form({ text: 'me too', parentId: open }), auth('alice'));

    const list = async (query = '') =>
      (await app.inject({ method: 'GET', url: `/contributions/mine${query}`, headers: auth('maker') })).json().data.contributions as ModeratedContribution[];
    const mine = await list();
    // a hidden question waits for nobody: only the shown ones come first
    const waiting = (c: ModeratedContribution) => c.answered === false && c.status === 'shown';
    const firstOther = mine.findIndex((c) => !waiting(c));
    expect(mine.filter(waiting).map((c) => c.id)).toContain(open);
    expect(mine.slice(0, firstOther).every(waiting)).toBe(true);
    expect(mine.slice(firstOther).some(waiting)).toBe(false);
    expect(mine.find((c) => c.id === done)?.answered).toBe(true);
    expect(mine.find((c) => c.kind === 'build')?.answered).toBeNull();

    const fileId = (await (await import('../../src/services/CommunityStore')).communityStore.getDesign('maker', 'bookshelf'))!.fileId;
    expect((await list(`?fileId=${fileId}`)).length).toBe(mine.length);
    expect(await list('?fileId=nothing-here')).toEqual([]);
  });
});
