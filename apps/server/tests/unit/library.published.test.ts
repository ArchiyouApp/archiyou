/**
 * tests/unit/library.published.test.ts — what the published lists give away
 * (routes/library.ts, ScriptStore.listPublishedFor): public configurators for everyone,
 * unlisted ones only for their author and whom the script is shared with by name, and the
 * code only for the author. One configurator by its address stays open: the browser runs it.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';

const CODE = 'box(1);';

let app: FastifyInstance;

const as = (sub: string) => ({ authorization: `Bearer ${app.jwt.sign({ sub, email: `${sub}@example.com`, name: sub })}` });

const list = async (url: string, sub?: string): Promise<Array<{ name: string; version: string; code: string }>> =>
  (await app.inject({ method: 'GET', url, headers: sub ? as(sub) : {} })).json().data;

const names = async (url: string, sub?: string) => (await list(url, sub)).map((d) => d.name).sort();

beforeAll(async () =>
{
  process.env.SERVER_DATABASE_URL = 'memory://';
  const { runMigrations } = await import('../../src/db/migrate');
  await runMigrations();
  const { scriptStore } = await import('../../src/services/ScriptStore');
  const { db } = await import('../../src/db/client');
  const { scriptVersions } = await import('../../src/db/schema');

  const make = async (author: string, name: string) => (await scriptStore.create(author, { name, code: CODE })).fileId as string;
  const publish = (author: string, fileId: string, name: string, version: string, isPublic: boolean) =>
    scriptStore.publish(author, fileId, { name, code: CODE, version, published: { public: isPublic } } as never);
  const shareWith = (author: string, fileId: string, name: string, onlyUsers?: string[]) =>
    scriptStore.share(author, fileId, { name, code: CODE, version: '1.0.0', shared: { created: new Date().toISOString(), ...(onlyUsers ? { onlyUsers } : {}) } });

  await publish('alice', await make('alice', 'open'), 'open', '1.0.0', true);
  await publish('alice', await make('alice', 'unlisted'), 'unlisted', '1.0.0', false);

  const forBob = await make('alice', 'for-bob');
  await shareWith('alice', forBob, 'for-bob', ['Bob']);
  await publish('alice', forBob, 'for-bob', '1.1.0', false);

  // Shared with everyone as a script; its configurator is still not listed
  const forAll = await make('alice', 'script-for-all');
  await shareWith('alice', forAll, 'script-for-all');
  await publish('alice', forAll, 'script-for-all', '1.1.0', false);

  // A public version, then an unlisted one after it
  const updated = await make('dave', 'updated');
  await publish('dave', updated, 'updated', '1.0.0', true);
  await publish('dave', updated, 'updated', '2.0.0', false);

  // Released as unlisted, but an old working copy still says public (older saves copied that)
  const withdrawn = await make('dave', 'withdrawn');
  await db.update(scriptVersions).set({ published: { public: true } as never }).where(eq(scriptVersions.fileId, withdrawn));
  await publish('dave', withdrawn, 'withdrawn', '1.0.0', false);

  app = Fastify();
  await app.register(import('@fastify/jwt'), { secret: 'test-secret-for-the-library' });
  const { registerLibraryRoutes } = await import('../../src/routes/library');
  await app.register(registerLibraryRoutes);
  await app.ready();
});

afterAll(async () => { await app.close(); });

describe('the published lists', () =>
{
  it('hold only public configurators for a visitor and for a user with nothing shared', async () =>
  {
    expect(await names('/scripts/published')).toEqual(['open', 'updated']);
    expect(await names('/scripts/published', 'carol')).toEqual(['open', 'updated']);
    expect(await names('/scripts/published/alice')).toEqual(['open']);
  });

  it('add the unlisted ones of a script shared with the user by name', async () =>
  {
    expect(await names('/scripts/published', 'bob')).toEqual(['for-bob', 'open', 'updated']);
    expect(await names('/scripts/published/alice', 'bob')).toEqual(['for-bob', 'open']);
  });

  it('give an author all of their own', async () =>
  {
    expect(await names('/scripts/published', 'alice')).toEqual(['for-bob', 'open', 'script-for-all', 'unlisted', 'updated']);
    expect(await names('/scripts/published/ALICE', 'alice')).toEqual(['for-bob', 'open', 'script-for-all', 'unlisted']);
  });

  it('carry the code only of the user\'s own', async () =>
  {
    const codes = async (sub?: string) => Object.fromEntries((await list('/scripts/published', sub)).map((d) => [d.name, d.code]));
    expect(await codes()).toEqual({ open: '', updated: '' });
    expect(await codes('bob')).toEqual({ 'for-bob': '', open: '', updated: '' });
    expect(await codes('dave')).toEqual({ open: '', updated: CODE, withdrawn: CODE });
  });

  it('show the last public version when a later one is unlisted, and the author the latest', async () =>
  {
    const version = async (sub?: string) => (await list('/scripts/published/dave', sub)).find((d) => d.name === 'updated')?.version;
    expect(await version()).toBe('1.0.0');
    expect(await version('dave')).toBe('2.0.0');
  });

  it('leave out one that is unlisted now, whatever an old working copy says', async () =>
  {
    expect(await names('/scripts/published/dave')).toEqual(['updated']);
    expect(await names('/scripts/published/dave', 'dave')).toEqual(['updated', 'withdrawn']);
  });

  it('leave a configurator open to anyone with its link', async () =>
  {
    const res = await app.inject({ method: 'GET', url: '/scripts/published/alice/unlisted:1.0.0' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.code).toBe(CODE);
  });
});
