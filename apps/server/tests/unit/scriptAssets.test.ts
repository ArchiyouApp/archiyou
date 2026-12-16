/**
 * tests/unit/scriptAssets.test.ts — an author's script assets (routes/assets.ts,
 * services/ScriptAssetStore.ts): kept content-addressed, public by URL, SVGs that could run
 * or load anything refused.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyReply } from 'fastify';

let app: FastifyInstance;

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest of a png')]);
const SVG = (inner = '<rect width="10" height="10"/>') =>
  Buffer.from(`<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="297mm" height="210mm">${inner}</svg>`);

const auth = (sub: string) => ({ authorization: `Bearer ${app.jwt.sign({ sub, email: `${sub}@example.com`, name: sub })}` });
const upload = (name: string, body: Buffer, sub = 'maker') =>
  app.inject({ method: 'POST', url: `/assets/${encodeURIComponent(name)}`, headers: { ...auth(sub), 'content-type': 'application/octet-stream' }, payload: body });

beforeAll(async () =>
{
  const { tmpdir } = await import('node:os');
  process.env.SERVER_DATABASE_URL = 'memory://';
  process.env.SERVER_SCRIPT_ASSET_PATH = `${tmpdir()}/archiyou-script-assets-${process.pid}`;
  process.env.SERVER_SCRIPT_ASSET_MAX_BYTES = '4000';
  process.env.SERVER_SCRIPT_ASSET_QUOTA_BYTES = '6000';
  const { runMigrations } = await import('../../src/db/migrate');
  await runMigrations();

  const { userService } = await import('../../src/services/UserService');
  for (const name of ['maker', 'other'])
  {
    await userService.register(`${name}@example.com`, 'password123', name);
    await userService.markEmailVerified((await userService.findByUsername(name))!.id);
  }
  await userService.register('fresh@example.com', 'password123', 'fresh');

  app = Fastify();
  await app.register(import('@fastify/jwt'), { secret: 'test-secret-for-assets' });
  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) =>
  {
    try { await request.jwtVerify(); }
    catch { reply.code(401).send({ success: false, error: 'Unauthorized' }); }
  });
  const { requireVerified, setupErrorHandling } = await import('../../src/plugin');
  app.decorate('requireVerified', requireVerified);
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: 25 * 1024 * 1024 },
    (_request, body, done) => done(null, body));
  setupErrorHandling(app);
  const { registerAssetRoutes } = await import('../../src/routes/assets');
  await app.register(registerAssetRoutes);
  await app.ready();
});

afterAll(async () =>
{
  await app?.close();
  const { rm } = await import('node:fs/promises');
  await rm(process.env.SERVER_SCRIPT_ASSET_PATH!, { recursive: true, force: true });
});

describe('script assets', () =>
{
  it('keeps an SVG under its name and content hash, and serves it to anyone', async () =>
  {
    const res = await upload('URTINY Buildup EN.svg', SVG());
    expect(res.statusCode).toBe(201);
    const asset = res.json().data;
    expect(asset.url).toMatch(/^\/assets\/maker\/urtiny-buildup-en-[0-9a-f]{12}\.svg$/);
    expect(asset.href).toMatch(/^https?:\/\/.+\/assets\/maker\/urtiny-buildup-en-/);

    const served = await app.inject({ method: 'GET', url: asset.url });
    expect(served.statusCode).toBe(200);
    expect(served.headers['content-type']).toMatch(/^image\/svg\+xml/);
    expect(served.headers['cache-control']).toContain('immutable');
    expect(served.headers['content-security-policy']).toContain('sandbox');
    expect(served.body).toBe(SVG().toString());
  });

  it('gives the same URL for the same bytes, and a new one when they change', async () =>
  {
    const a = (await upload('logo.png', PNG)).json().data;
    const b = (await upload('logo.png', PNG)).json().data;
    const c = (await upload('logo.png', Buffer.concat([PNG, Buffer.from('!')]))).json().data;
    expect(b.url).toBe(a.url);
    expect(c.url).not.toBe(a.url);
  });

  it('takes embedded images and links into the file itself', async () =>
  {
    const inner = '<defs><clipPath id="c"><rect width="1" height="1"/></clipPath></defs>'
      + '<image xlink:href="data:image/png;base64,iVBORw0KGgo=" clip-path="url(#c)"/><use xlink:href="#c"/>';
    expect((await upload('embedded.svg', SVG(inner))).statusCode).toBe(201);
  });

  it.each([
    ['a script', '<script>alert(1)</script>'],
    ['an event handler', '<rect onload="alert(1)"/>'],
    ['a foreignObject', '<foreignObject><div/></foreignObject>'],
    ['a link out', '<image href="https://example.com/x.png"/>'],
    ['a url() out', '<rect style="fill:url(https://example.com/x)"/>'],
    ['a javascript: link', '<a href="javascript:alert(1)"><rect/></a>'],
  ])('refuses an SVG with %s', async (_what, inner) =>
  {
    const res = await upload('bad.svg', SVG(inner));
    expect(res.statusCode).toBe(422);
  });

  it('refuses other types, bytes that are not their type, and files over the limits', async () =>
  {
    expect((await upload('page.html', Buffer.from('<html></html>'))).statusCode).toBe(415);
    expect((await upload('fake.png', Buffer.from('not a png'))).statusCode).toBe(422);
    expect((await upload('page.svg', Buffer.from('<html><svg></svg></html>'))).statusCode).toBe(422);
    expect((await upload('big.png', Buffer.concat([PNG, Buffer.alloc(5000)]))).statusCode).toBe(413);
    // the quota: what is kept already and this one together
    expect((await upload('fill.png', Buffer.concat([PNG, Buffer.alloc(3500)]))).statusCode).toBe(201);
    expect((await upload('over.png', Buffer.concat([PNG, Buffer.alloc(3000)]))).statusCode).toBe(413);
  });

  it('lists only the caller\'s own, and lets only them remove one', async () =>
  {
    const mine = (await app.inject({ method: 'GET', url: '/assets', headers: auth('maker') })).json().data;
    expect(mine.length).toBeGreaterThan(0);
    expect((await app.inject({ method: 'GET', url: '/assets', headers: auth('other') })).json().data).toEqual([]);

    const { url } = mine[0];
    expect((await app.inject({ method: 'DELETE', url, headers: auth('other') })).statusCode).toBe(403);
    expect((await app.inject({ method: 'DELETE', url, headers: auth('maker') })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404);
  });

  it('needs a signed-in, verified author to upload, and serves nothing outside the store', async () =>
  {
    const anonymous = await app.inject({ method: 'POST', url: '/assets/x.png', headers: { 'content-type': 'application/octet-stream' }, payload: PNG });
    expect(anonymous.statusCode).toBe(401);
    expect((await upload('x.png', PNG, 'fresh')).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/assets/maker/..%2F..%2Fetc%2Fpasswd' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/assets/..%2Fmaker/logo-000000000000.png' })).statusCode).toBe(404);
  });
});
