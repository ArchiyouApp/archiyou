/**
 * tests/unit/presetSnapshots.test.ts — what a script version gave at each preset: made after a
 * publish or share (services/PresetSnapshots.ts, on a stubbed worker), kept per version and
 * preset (services/PresetSnapshotStore.ts), and read as the script is (GET /snapshots/..., and
 * /components/... for a core of before it).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';

import { COMPONENT_DATA_TABLE, type ComponentData } from '@archiyou/core/src/make/parts/component';

let app: FastifyInstance;
const runs: Array<{ preset?: string, params: Record<string, unknown> }> = [];
/** Presets whose run fails */
const broken = new Set<string>();

const CODE = `
$PARAMS.define('DEPTH', 'number', { default: 235, min: 140, max: 300 });
$PARAMS.preset('140', { DEPTH: 140 }, { component: 'wall_140', label: 'Wall 140' });
make.component('wall', { unit: 'm2' });
box(3000, $DEPTH, 2700).product('stud');
`;

/** What every run reports, with the table the parts are handed over in */
const META = { units: 'mm', pipelines: ['struct'], metrics: [], tables: [COMPONENT_DATA_TABLE, 'sizes'], docs: [], params: ['DEPTH'],
  presets: { 140: { values: { DEPTH: 140 }, options: { component: 'wall_140', label: 'Wall 140' } } }, component: { id: 'wall', unit: 'm2' } };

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
      if (broken.has(request.preset)) return { success: false, error: 'DEPTH is too small', data: { status: 'error', outputs: [] } };
      const isComponent = request.script.code.includes('make.component(\'wall');
      return { success: true, data: { status: 'success', meta: { ...META, ...(isComponent ? {} : { presets: {}, component: null }), bbox: [0, 0, 0, 3000, 235, 2700],
        ...(isComponent ? { anchorsAt: { seat: { at: [0, request.params.DEPTH ?? 235, 0], axis: [0, 0, -1], turn: null, default: true } } } : {}) }, outputs: [
        { path: { category: 'tables', entityName: COMPONENT_DATA_TABLE }, output: [{ data: JSON.stringify(isComponent ? data(request.preset) : null) }] },
        { path: { category: 'metrics', entityName: '*' }, output: { Weight: { name: 'Weight', label: 'Weight', type: 'text', data: 42, options: { unit: 'kg' } } } },
      ] } };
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

const settle = async () => await (await import('../../src/services/PresetSnapshots')).settleSnapshotJobs();
const publish = async (fileId: string, name: string, version: string, code = CODE) =>
  await app.inject({ method: 'POST', url: `/scripts/maker/${fileId}/publish`, headers: auth('maker'),
    payload: { name, code, params: {}, presets: {}, tags: [], version, published: { public: true, fulfillments: [] } } });

describe('a published script keeps a snapshot per preset', () =>
{
  it('after a publish: the script as each of its presets, and as none when that is a component of its own', async () =>
  {
    const fileId = await create('wallscript');
    const res = await app.inject({ method: 'POST', url: `/scripts/maker/${fileId}/publish`, headers: auth('maker'),
      payload: { name: 'wallscript', code: CODE, params: {}, presets: {}, tags: [], version: '1.0.0', published: { public: true, fulfillments: [] } } });
    expect(res.statusCode).toBe(201);
    await settle();
    // once to learn the presets, once per preset with its values
    expect(runs).toEqual([{ preset: undefined, params: {} }, { preset: '140', params: { DEPTH: 140 } }]);

    // and the version's manifest, from the same runs: of the script's own code
    const { scriptStore } = await import('../../src/services/ScriptStore');
    const { currentManifest } = await import('@archiyou/core/src/execution/manifest');
    expect(currentManifest(await scriptStore.getPublished('maker', 'wallscript'))).toMatchObject({
      made: { by: 'server' }, pipelines: ['struct'], tables: ['sizes'], params: ['DEPTH'], component: { id: 'wall', unit: 'm2' },
      presets: { 140: { values: { DEPTH: 140 }, options: { label: 'Wall 140' } } },
    });

    const read = await get('/components/maker/wallscript');
    expect(read.statusCode).toBe(200);
    const rows = read.json().data;
    expect(rows.map((r: any) => [r.preset, r.component, r.label, r.unit, r.version])).toEqual([['', 'wall', '', 'm2', '1.0.0'], ['140', 'wall_140', 'Wall 140', 'm2', '1.0.0']]);
    expect(rows[1].measures.thickness).toBe(0.14);
    // where its anchors are follows the preset
    expect(rows.map((r: any) => r.anchors)).toEqual([235, 140].map((depth) => ({ seat: { at: [0, depth, 0], axis: [0, 0, -1], turn: null, default: true } })));
    expect((await get('/components/maker/wallscript:1.0.0?preset=140')).json().data.map((r: any) => r.component)).toEqual(['wall_140']);
  });

  it('the manifest of the working copy comes from the editor, for its own scripts only', async () =>
  {
    const fileId = await create('edited');
    const { makeManifest } = await import('@archiyou/core/src/execution/manifest');
    const put = (payload: unknown, sub = 'maker') => app.inject({ method: 'PUT', url: `/scripts/maker/${fileId}/manifest`, headers: auth(sub), payload: payload as object });
    expect((await put(makeManifest(META as never, CODE, 'editor'))).json()).toEqual({ success: true, kept: true });
    expect((await put(makeManifest(META as never, 'other()', 'editor'))).json()).toEqual({ success: true, kept: false });
    expect((await put({ format: 1 })).statusCode).toBe(422);
    expect((await put(makeManifest(META as never, CODE, 'editor'), 'vera')).statusCode).toBe(403);
    expect((await get(`/scripts/maker/${fileId}`, 'maker')).json().meta).toMatchObject({ made: { by: 'editor' }, tables: ['sizes'] });
  });

  it('of a script that is no component too: its box and metrics, no parts', async () =>
  {
    runs.length = 0;
    const code = 'box(400, 400, 450);';
    expect((await publish(await create('chair', code), 'chair', '1.0.0', code)).statusCode).toBe(201);
    await settle();
    expect(runs).toEqual([{ preset: undefined, params: {} }]);
    expect((await get('/snapshots/maker/chair')).json().data).toMatchObject([
      { preset: '', status: 'made', error: null, component: null, unit: null, parts: null, summary: null, makeDb: null, bbox: [0, 0, 0, 3000, 235, 2700], metrics: { Weight: 42 } }]);
    // a core of before /snapshots takes every row for parts: it gets none
    expect((await get('/components/maker/chair')).json().data).toEqual([]);
  });

  it('a preset that fails is kept with why, the others are made; an older core does not see it', async () =>
  {
    broken.add('140');
    await publish(await create('halfwall'), 'halfwall', '1.0.0');
    await settle();
    broken.clear();
    expect((await get('/snapshots/maker/halfwall')).json().data).toMatchObject([
      { preset: '', status: 'made', component: 'wall' },
      { preset: '140', status: 'failed', error: 'DEPTH is too small', label: 'Wall 140', component: null, parts: null }]);
    expect((await get('/components/maker/halfwall')).json().data.map((r: any) => r.preset)).toEqual(['']);
  });

  it('without a worker its presets are skipped, with why, and what was made of the same code stays', async () =>
  {
    const { queuePresetSnapshots } = await import('../../src/services/PresetSnapshots');
    const { scriptStore } = await import('../../src/services/ScriptStore');
    const noWorker = { executionManager: null, log: app.log } as never;
    queuePresetSnapshots(noWorker, (await scriptStore.getPublished('maker', 'halfwall'))!);
    await settle();
    expect((await get('/snapshots/maker/halfwall?preset=')).json().data).toMatchObject([{ status: 'made' }]);

    runs.length = 0;
    const saved = (await scriptStore.getPublished('maker', 'chair'))!;
    const { presetSnapshotStore } = await import('../../src/services/PresetSnapshotStore');
    await presetSnapshotStore.remove('maker', saved.fileId!);
    queuePresetSnapshots(noWorker, saved);
    await settle();
    expect(runs).toEqual([]);
    expect((await get('/snapshots/maker/chair')).json().data).toMatchObject([{ preset: '', status: 'skipped', error: 'the server had no worker to run it' }]);
  });

  it('go with the script when it is deleted', async () =>
  {
    const fileId = await create('gone');
    await publish(fileId, 'gone', '1.0.0');
    await settle();
    const { scriptStore } = await import('../../src/services/ScriptStore');
    const { presetSnapshotStore } = await import('../../src/services/PresetSnapshotStore');
    const id = (await scriptStore.getPublished('maker', 'gone'))!.id!;
    expect(await presetSnapshotStore.forVersion(id)).toHaveLength(2);
    expect((await app.inject({ method: 'DELETE', url: `/scripts/maker/${fileId}`, headers: auth('maker') })).statusCode).toBeLessThan(300);
    expect(await presetSnapshotStore.forVersion(id)).toEqual([]);
  });

  it('is read as the script is: shared with some, only by them; never shared, only by its author', async () =>
  {
    const fileId = await create('privatewall');
    const { presetSnapshotStore } = await import('../../src/services/PresetSnapshotStore');
    const shared = (await app.inject({ method: 'POST', url: `/scripts/maker/${fileId}/share`, headers: auth('maker'),
      payload: { name: 'privatewall', code: CODE, params: {}, presets: {}, tags: [], version: '0.1.0', shared: { created: new Date().toISOString(), onlyUsers: ['vera'] } } })).json();
    await settle();
    // the share made them too (the stub runs it)
    expect((await presetSnapshotStore.forVersion(shared.id as string)).length).toBe(2);
    expect((await get('/snapshots/maker/privatewall', 'vera')).json().data).toHaveLength(2);
    expect((await get('/snapshots/maker/privatewall', 'otto')).statusCode).toBe(404);
    expect((await get('/snapshots/maker/privatewall')).statusCode).toBe(404);
    expect((await get('/snapshots/maker/privatewall', 'maker')).json().data).toHaveLength(2);
    expect((await get('/snapshots/maker/privatewall:dev', 'maker')).statusCode).toBe(404);
  });
});

describe('migration 0014', () =>
{
  it('keeps the rows of `components`, as snapshots that were made', { timeout: 60_000 }, async () =>
  {
    const { PGlite } = await import('@electric-sql/pglite');
    const { readFileSync, readdirSync } = await import('node:fs');
    const dir = new URL('../../src/db/migrations/', import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    const at = files.findIndex((f) => f.startsWith('0014_'));
    const pg = new PGlite();
    const apply = async (names: string[]) => { await pg.exec(names.map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n')); };
    await apply(files.slice(0, at));
    await pg.exec(`INSERT INTO components (id, author, file_id, version_id, version, script, component, unit, measures, parts, summary, make_db)
      VALUES ('c1', 'maker', 'f1', 'v1', '1.0.0', 'wall', 'wall', 'm2', '{"area":8.1}', '{"rows":[]}', '{"rc":4.7}', '2026-12-03.1')`);
    await apply(files.slice(at));
    const { rows } = await pg.query('SELECT * FROM script_preset_snapshots');
    expect(rows).toMatchObject([{ id: 'c1', preset: '', component: 'wall', unit: 'm2', summary: { rc: 4.7 }, status: 'made', error: null, bbox: null, metrics: null, anchors: null, code: null }]);
    await pg.close();
  });
});
