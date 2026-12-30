/**
 * tests/unit/community.test.ts — the catalogue of open designs (routes/community.ts,
 * services/CommunityStore): which designs show, as which version, found by tag and words,
 * in which order, a page at a time, and one design by its address.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';

import type { CommunityDesign, CommunityDesignsPage, CommunityTag } from '@archiyou/types';

let app: FastifyInstance;

const script = (name: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  name,
  code: 'box(100, 100, 100);',
  ...over,
});

const list = async (query = ''): Promise<CommunityDesignsPage> =>
  (await app.inject({ method: 'GET', url: `/community/designs${query}` })).json().data;

const names = (page: CommunityDesignsPage): string[] => page.designs.map((d) => d.name);

beforeAll(async () =>
{
  process.env.SERVER_DATABASE_URL = 'memory://';
  process.env.SERVER_COMMUNITY_READ_RATE_LIMIT = '1000';
  const { runMigrations } = await import('../../src/db/migrate');
  await runMigrations();

  const { userService } = await import('../../src/services/UserService');
  const { scriptStore } = await import('../../src/services/ScriptStore');
  await userService.register('maker@example.com', 'password123', 'maker');
  await userService.register('vera@example.com', 'password123', 'vera');

  const publish = async (author: string, name: string, versions: Array<Record<string, unknown>>) =>
  {
    const file = await scriptStore.create(author, script(name));
    for (const v of versions)
    {
      await scriptStore.publish(author, file.fileId as string, script(name, v));
    }
  };

  // Two public versions: shown as the newest, dated from the first
  await publish('maker', 'bookshelf', [
    { version: '1.0.0', tags: ['Storage'], published: { public: true, title: 'Old shelf' } },
    { version: '1.2.0', tags: ['Storage', 'Plywood'], published: { public: true, title: 'Plywood bookshelf', description: 'One sheet.', licence: 'CC-BY-SA-4.0' } },
  ]);
  await publish('vera', 'planter', [
    { version: '0.1.0', tags: ['garden', 'Plywood'], description: 'A raised planter', published: { public: true } },
  ]);
  // Published but not public: not a design
  await publish('vera', 'secret', [{ version: '1.0.0', tags: ['Storage'], published: { public: false } }]);
  await publish('vera', 'unlisted', [{ version: '1.0.0', published: {} }]);

  app = Fastify();
  await app.register(import('@fastify/rate-limit'), { global: false });
  const { setupErrorHandling } = await import('../../src/plugin');
  setupErrorHandling(app);
  await app.register((await import('../../src/routes/community')).registerCommunityRoutes);
  await app.ready();
});

afterAll(async () => { await app.close(); });

describe('the catalogue', () =>
{
  it('shows only public designs, each once, as its newest version', async () =>
  {
    const page = await list();
    expect(page.total).toBe(2);
    expect(names(page).sort()).toEqual(['bookshelf', 'planter']);

    const shelf = page.designs.find((d) => d.name === 'bookshelf') as CommunityDesign;
    expect(shelf).toMatchObject({
      author: 'maker', version: '1.2.0', title: 'Plywood bookshelf', description: 'One sheet.',
      tags: ['Storage', 'Plywood'], licence: 'CC-BY-SA-4.0',
    });
    expect(shelf).not.toHaveProperty('code');
  });

  it('falls back to the name and the script description', async () =>
  {
    const planter = (await list()).designs.find((d) => d.name === 'planter') as CommunityDesign;
    expect(planter).toMatchObject({ title: 'planter', description: 'A raised planter', licence: null });
  });

  it('dates a design from its first public version', async () =>
  {
    const shelf = (await list()).designs.find((d) => d.name === 'bookshelf') as CommunityDesign;
    expect(shelf.created <= shelf.updated).toBe(true);
  });

  it('finds designs by tag, in any case', async () =>
  {
    expect(names(await list('?tag=plywood')).sort()).toEqual(['bookshelf', 'planter']);
    expect(names(await list('?tag=GARDEN'))).toEqual(['planter']);
    expect((await list('?tag=storage')).total).toBe(1);
  });

  it('finds designs by every word of a search', async () =>
  {
    expect(names(await list('?q=sheet'))).toEqual(['bookshelf']);
    expect(names(await list('?q=raised%20vera'))).toEqual(['planter']);
    expect((await list('?q=raised%20maker')).total).toBe(0);
  });

  it('orders by when a design appeared or last changed, and pages', async () =>
  {
    expect(names(await list('?sort=newest'))).toEqual(['planter', 'bookshelf']);
    const first = await list('?sort=newest&limit=1');
    expect(first).toMatchObject({ total: 2 });
    expect(names(first)).toEqual(['planter']);
    expect(names(await list('?sort=newest&limit=1&offset=1'))).toEqual(['bookshelf']);
  });

  it('refuses a query it does not know', async () =>
  {
    expect((await app.inject({ method: 'GET', url: '/community/designs?sort=popular' })).statusCode).toBe(422);
    expect((await app.inject({ method: 'GET', url: '/community/designs?limit=-1' })).statusCode).toBe(422);
  });
});

describe('the tags', () =>
{
  it('counts each tag once per public design, most used first', async () =>
  {
    const tags: CommunityTag[] = (await app.inject({ method: 'GET', url: '/community/tags' })).json().data;
    expect(tags).toEqual([
      { tag: 'Plywood', count: 2 },
      { tag: 'garden', count: 1 },
      { tag: 'Storage', count: 1 },
    ]);
  });
});

describe('one design', () =>
{
  it('is found by author and name, in any case', async () =>
  {
    const response = await app.inject({ method: 'GET', url: '/community/designs/Maker/Bookshelf' });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({ name: 'bookshelf', version: '1.2.0' });
  });

  it('is not found when it is not public', async () =>
  {
    expect((await app.inject({ method: 'GET', url: '/community/designs/vera/secret' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/community/designs/vera/nothing' })).statusCode).toBe(404);
  });
});
