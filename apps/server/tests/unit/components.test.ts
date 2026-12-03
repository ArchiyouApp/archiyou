/**
 * tests/unit/components.test.ts — what a component script publishes per preset: made after a
 * publish or share (services/ComponentParts.ts, on a stubbed worker), kept per version and
 * preset (services/ComponentStore.ts), and read as the script is (GET /components/...).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';

import { COMPONENT_DATA_TABLE, type ComponentData } from '@archiyou/core/src/make/parts/component';

let app: FastifyInstance;
const runs: Array<{ preset?: string, params: Record<string, unknown> }> = [];

const CODE = `
$PARAMS.define('DEPTH', 'number', { default: 235, min: 140, max: 300 });
$PARAMS.preset('140', { DEPTH: 140 }, { component: 'wall_140', label: 'Wall 140' });
make.component('wall', { unit: 'm2' });
box(3000, $DEPTH, 2700).product('stud');
`;

/** What the run of a preset hands over: the data core's make.componentData() would give */
function data(preset: string | undefined): ComponentData
{
  return {
    format: 1, component: preset === '140' ? 'wall_140' : 'wall', preset: preset ?? null, label: preset === '140' ? 'Wall 140' : '', variantOf: '',
    unit: 'm2', measures: { area: 8.1, length: 3, height: 2.7, thickness: preset === '140' ? 0.14 : 0.235, volume: 1, pcs: 1 }, makeDb: '2026-12-03.1',
    parts: { format: 1, name: null, makeDb: '2026-12-03.1', rows: [] },
    summary: { weight: 1, volume: 1, hours: 1, rc: null, gwp: null, subtotal: 1, total: 1, currency: 'EUR' },
    presets: { 140: { values: { DEPTH: 140 }, options: { component: 'wall_140', label: 'Wall 140' } } },
  };
}

const token = (sub: string) => app.jwt.sign({ sub, email: `${sub}@example.com`, name: sub });
const auth = (sub?: string) => (sub ? { authorization: `Bearer ${token(sub)}` } : {});
const get = (url: string, sub?: string) => app.inject({ method: 'GET', url, headers: auth(sub) });

beforeAll(async () =>
{
  process.env.SERVER_DATABASE_URL = 'memory://';
  process.env.SERVER_EXECUTION_AUTHORS = 'maker';
  const { runMigrations } = await import('../../src/db/migrate');
  await runMigrations();
  const { userService } = await import('../../src/services/UserService');
  await ['maker', 'vera', 'otto'].reduce(async (p, name) =>
  {
    await p;
    await userService.register(`${name}@example.com`, 'password123', name);
    await userService.markEmailVerified((await userService.findByUsername(name))!.id);
  }, Promise.resolve());

  app = Fastify();
  await app.register(import('@fastify/jwt'), { secret: 'test-secret' });
  await app.register(import('@fastify/rate-limit'), { global: false });
  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) =>
  {
    try { await request.jwtVerify(); }
    catch { reply.code(401).send({ success: false, error: 'Unauthorized' }); }
  });
  app.decorate('requireVerified', async () => {});
  // the worker: hands over what the preset's run would
  app.decorate('executionManager', {
    execute: async (request: any) =>
    {
      expect(request.script.code).toContain(COMPONENT_DATA_TABLE);
      runs.push({ preset: request.preset, params: request.params });
      return { success: true, data: { status: 'success', outputs: [{ path: { entityName: COMPONENT_DATA_TABLE }, output: [{ data: JSON.stringify(data(request.preset)) }] }] } };
    },
  } as never);
  const { setupErrorHandling } = await import('../../src/plugin');
  setupErrorHandling(app);
  await app.register((await import('../../src/routes/scripts')).registerScriptRoutes);
  await app.register((await import('../../src/routes/components')).registerComponentRoutes);
  await app.ready();
});

afterAll(async () => { await app.close(); });

const create = async (name: string, code = CODE) =>
{
  const { scriptStore } = await import('../../src/services/ScriptStore');
  return (await scriptStore.create('maker', { name, code, params: {}, presets: {}, tags: [] })).fileId as string;
};

describe('a component script publishes its parts per preset', () =>
{
  it('after a publish: the script as each of its presets, and as none when that is a component of its own', async () =>
  {
    const fileId = await create('wallscript');
    const res = await app.inject({ method: 'POST', url: `/scripts/maker/${fileId}/publish`, headers: auth('maker'),
      payload: { name: 'wallscript', code: CODE, params: {}, presets: {}, tags: [], version: '1.0.0', published: { public: true, fulfillments: [] } } });
    expect(res.statusCode).toBe(201);
    const { settleComponentJobs } = await import('../../src/services/ComponentParts');
    await settleComponentJobs();
    // once to learn the presets, once per preset with its values
    expect(runs).toEqual([{ preset: undefined, params: {} }, { preset: '140', params: { DEPTH: 140 } }]);

    const read = await get('/components/maker/wallscript');
    expect(read.statusCode).toBe(200);
    const rows = read.json().data;
    expect(rows.map((r: any) => [r.preset, r.component, r.label, r.unit, r.version])).toEqual([['', 'wall', '', 'm2', '1.0.0'], ['140', 'wall_140', 'Wall 140', 'm2', '1.0.0']]);
    expect(rows[1].measures.thickness).toBe(0.14);
    expect((await get('/components/maker/wallscript:1.0.0?preset=140')).json().data.map((r: any) => r.component)).toEqual(['wall_140']);
  });

  it('publishing the version again makes its presets again; a script that is no component publishes nothing', async () =>
  {
    runs.length = 0;
    const fileId = await create('chair', 'box(400, 400, 450);');
    await app.inject({ method: 'POST', url: `/scripts/maker/${fileId}/publish`, headers: auth('maker'),
      payload: { name: 'chair', code: 'box(400, 400, 450);', params: {}, presets: {}, tags: [], version: '1.0.0', published: { public: true, fulfillments: [] } } });
    const { settleComponentJobs } = await import('../../src/services/ComponentParts');
    await settleComponentJobs();
    expect(runs).toEqual([]);
    expect((await get('/components/maker/chair')).json().data).toEqual([]);
  });

  it('is read as the script is: shared with some, only by them; never shared, only by its author', async () =>
  {
    const fileId = await create('privatewall');
    const { componentStore } = await import('../../src/services/ComponentStore');
    const shared = (await app.inject({ method: 'POST', url: `/scripts/maker/${fileId}/share`, headers: auth('maker'),
      payload: { name: 'privatewall', code: CODE, params: {}, presets: {}, tags: [], version: '0.1.0', shared: { created: new Date().toISOString(), onlyUsers: ['vera'] } } })).json();
    const { settleComponentJobs } = await import('../../src/services/ComponentParts');
    await settleComponentJobs();
    // the share made them too (the stub runs it)
    expect((await componentStore.forVersion(shared.id as string)).length).toBe(2);
    expect((await get('/components/maker/privatewall', 'vera')).json().data).toHaveLength(2);
    expect((await get('/components/maker/privatewall', 'otto')).statusCode).toBe(404);
    expect((await get('/components/maker/privatewall')).statusCode).toBe(404);
    expect((await get('/components/maker/privatewall', 'maker')).json().data).toHaveLength(2);
    expect((await get('/components/maker/privatewall:dev', 'maker')).statusCode).toBe(404);
  });
});
