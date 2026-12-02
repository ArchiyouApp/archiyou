/**
 * tests/unit/records.test.ts — records and datasets: publishing through a configurator's
 * `record` fulfillment (POST /records), an owner's own records, withdrawing, and who reads
 * what of a dataset (GET /datasets/:keeper/:dataset, services/RecordStore).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';

import type { DatasetData, RecordData } from '@archiyou/types';

let app: FastifyInstance;
let form: { id: string; fileId: string };

const PUBLISHED = {
  public: true,
  fulfillments: [
    { name: 'Model', exports: ['default/model/glb'] },
    {
      name: 'Times', category: 'record', dataset: 'Builder Times', key: 'COMPONENT',
      exports: ['default/tables/times/json'], visibility: ['keeper', 'public'], access: 'signed-in',
    },
    { name: 'Team times', category: 'record', exports: [], access: 'users', users: ['Vera'] },
    { name: 'Coded', category: 'record', exports: [], access: 'code', code: 'Balk-7' },
  ],
};

const script = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: 'timesform',
  code: 'box(100, 100, 100);',
  params: {
    COMPONENT: { type: 'options', name: 'COMPONENT', default: 'wall', options: ['wall', 'roof'], schema: { type: 'string', enum: ['wall', 'roof'] } },
    ASSEMBLY: { type: 'number', name: 'ASSEMBLY', default: 1, schema: { type: 'number', minimum: 0, maximum: 100, multipleOf: 0.5 } },
  },
  ...over,
});

const token = (sub: string) => app.jwt.sign({ sub, email: `${sub}@example.com`, name: sub });
const auth = (sub?: string) => (sub ? { authorization: `Bearer ${token(sub)}` } : {});

const publish = (sub: string | undefined, payload: Record<string, unknown> = {}) => app.inject({
  method: 'POST',
  url: '/records',
  headers: auth(sub),
  payload: {
    versionId: form.id, fulfillment: 'Times', visibility: 'public',
    values: { COMPONENT: 'wall', ASSEMBLY: 2.5 },
    data: { times: [{ phase: 'assembly', hours: 2.5 }] },
    ...payload,
  },
});

const dataset = async (sub?: string, name = 'builder_times'): Promise<DatasetData> =>
  (await app.inject({ method: 'GET', url: `/datasets/maker/${name}`, headers: auth(sub) })).json().data;

const mine = async (sub: string): Promise<RecordData[]> =>
  (await app.inject({ method: 'GET', url: '/records/mine?keeper=maker&dataset=builder_times', headers: auth(sub) })).json().data;

beforeAll(async () =>
{
  process.env.SERVER_DATABASE_URL = 'memory://';
  process.env.SERVER_RECORD_RATE_LIMIT = '1000';
  process.env.SERVER_RECORD_MAX_DATA_BYTES = '2000';
  const { runMigrations } = await import('../../src/db/migrate');
  await runMigrations();

  const { userService } = await import('../../src/services/UserService');
  const { scriptStore } = await import('../../src/services/ScriptStore');
  await userService.register('maker@example.com', 'password123', 'maker');
  await userService.markEmailVerified((await userService.findByUsername('maker'))!.id);
  await userService.register('vera@example.com', 'password123', 'vera');
  await userService.register('otto@example.com', 'password123', 'otto');

  const file = await scriptStore.create('maker', script());
  form = await scriptStore.publish('maker', file.fileId as string, script({ version: '1.0.0', published: PUBLISHED })) as { id: string; fileId: string };

  app = Fastify();
  await app.register(import('@fastify/jwt'), { secret: 'test-secret' });
  await app.register(import('@fastify/rate-limit'), { global: false });
  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) =>
  {
    try { await request.jwtVerify(); }
    catch { reply.code(401).send({ success: false, error: 'Unauthorized' }); }
  });
  app.decorate('requireVerified', async () => {});
  app.decorate('requireAdmin', async (request: FastifyRequest, reply: FastifyReply) =>
  {
    try { await request.jwtVerify(); }
    catch { return reply.code(401).send({ success: false, error: 'Unauthorized' }); }
    if (request.user.sub !== 'root') reply.code(403).send({ success: false, error: 'Admin only', code: 'not_admin' });
  });
  const { setupErrorHandling } = await import('../../src/plugin');
  setupErrorHandling(app);
  await app.register((await import('../../src/routes/records')).registerRecordRoutes);
  await app.register((await import('../../src/routes/scripts')).registerScriptRoutes);
  await app.register((await import('../../src/routes/admin')).registerAdminRoutes);
  await app.ready();
});

afterAll(async () => { await app.close(); });

describe('publishing a record', () =>
{
  it('needs an account', async () =>
  {
    expect((await publish(undefined)).statusCode).toBe(401);
  });

  it('keeps the values and the tables, under the dataset and the key', async () =>
  {
    const response = await publish('vera');
    expect(response.statusCode).toBe(201);
    const record: RecordData = response.json().data;
    expect(record).toMatchObject({
      owner: 'vera', key: 'wall', rev: 1, version: '1.0.0', versionId: form.id, fulfillment: 'Times', visibility: 'public',
      values: { COMPONENT: 'wall', ASSEMBLY: 2.5 },
      data: { times: [{ phase: 'assembly', hours: 2.5 }] },
    });
  });

  it('adds a revision when the same owner publishes the same key again', async () =>
  {
    const again: RecordData = (await publish('vera', { values: { COMPONENT: 'wall', ASSEMBLY: 3 } })).json().data;
    expect(again.rev).toBe(2);
    const other: RecordData = (await publish('vera', { values: { COMPONENT: 'roof', ASSEMBLY: 4 } })).json().data;
    expect(other).toMatchObject({ key: 'roof', rev: 1 });

    const own = await mine('vera');
    expect(own.map((r) => [r.key, r.rev, r.values.ASSEMBLY])).toEqual([['wall', 2, 3], ['roof', 1, 4]]);
  });

  it('refuses values that do not fit the script, an unknown fulfillment and a visibility not offered', async () =>
  {
    expect((await publish('vera', { values: { COMPONENT: 'wall', ASSEMBLY: 5000 } })).statusCode).toBe(422);
    expect((await publish('vera', { fulfillment: 'Model' })).statusCode).toBe(404);
    expect((await publish('vera', { fulfillment: 'Nope' })).statusCode).toBe(404);
    // 'Team times' offers no list: keeper and private only
    expect((await publish('vera', { fulfillment: 'Team times', visibility: 'public' })).statusCode).toBe(422);
    expect((await publish('vera', { fulfillment: 'Team times', visibility: 'private' })).statusCode).toBe(201);
  });

  it('refuses more data than a record may hold', async () =>
  {
    const rows = Array.from({ length: 200 }, (_, i) => ({ phase: `phase-${i}`, hours: i }));
    expect((await publish('vera', { data: { times: rows } })).statusCode).toBe(413);
  });

  it('follows the access of the fulfillment', async () =>
  {
    const team = { fulfillment: 'Team times', visibility: 'keeper' };
    expect((await publish('otto', team)).statusCode).toBe(403);
    expect((await publish('vera', team)).statusCode).toBe(201);
    expect((await publish('maker', team)).statusCode).toBe(201);

    const coded = { fulfillment: 'Coded', visibility: 'keeper' };
    expect((await publish('otto', coded)).statusCode).toBe(403);
    expect((await publish('otto', { ...coded, code: 'Balk-7' })).statusCode).toBe(201);
  });

  it('shows up in the author\'s events of the configurator', async () =>
  {
    const events = (await app.inject({
      method: 'GET', url: `/scripts/configurators/${form.id}/events?filter=fulfillments`, headers: auth('maker'),
    })).json().data.events as Array<{ type: string; fulfillment: string; who: string }>;
    expect(events.some((e) => e.type === 'record.published' && e.fulfillment === 'Times' && e.who === '@vera')).toBe(true);
  });
});

describe('reading a dataset', () =>
{
  it('gives public records to everyone, with the dataset\'s revision', async () =>
  {
    const anonymous = await dataset();
    expect(anonymous.keeper).toBe('maker');
    expect(anonymous.records.map((r) => [r.owner, r.key])).toEqual([['vera', 'wall'], ['vera', 'roof']]);
    expect(anonymous.revision).toBeGreaterThan(0);
    // The fulfillment's "Builder Times" and the asked-for name meet in one spelling
    expect((await dataset(undefined, 'Builder%20Times')).records).toHaveLength(2);
  });

  it('gives keeper records to the keeper and the owner only', async () =>
  {
    await publish('otto', { visibility: 'keeper', values: { COMPONENT: 'wall', ASSEMBLY: 9 } });
    const owners = async (sub?: string) => [...new Set((await dataset(sub)).records.map((r) => r.owner))].sort();
    expect(await owners()).toEqual(['vera']);
    expect(await owners('vera')).toEqual(['vera']);
    expect(await owners('otto')).toEqual(['otto', 'vera']);
    expect(await owners('maker')).toEqual(['otto', 'vera']);
  });

  it('gives private records to their owner only, and hides the earlier public revision', async () =>
  {
    const before = (await dataset()).revision;
    await publish('vera', { visibility: 'private', values: { COMPONENT: 'roof', ASSEMBLY: 6 } });

    const keys = async (sub?: string) => (await dataset(sub)).records.filter((r) => r.owner === 'vera').map((r) => r.key).sort();
    expect(await keys()).toEqual(['wall']);
    expect(await keys('maker')).toEqual(['wall']);
    expect(await keys('vera')).toEqual(['roof', 'wall']);
    expect((await dataset()).revision).toBeGreaterThan(before);
  });

  it('reads an unknown dataset as empty', async () =>
  {
    expect(await dataset(undefined, 'nothing_here')).toMatchObject({ revision: 0, records: [] });
  });
});

describe('withdrawing a record', () =>
{
  it('is the owner\'s, takes the record out of every view and can be undone by publishing again', async () =>
  {
    const wall = (await mine('vera')).find((r) => r.key === 'wall')!;
    expect((await app.inject({ method: 'DELETE', url: `/records/${wall.id}`, headers: auth('otto') })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/records/${wall.id}`, headers: auth('vera') })).statusCode).toBe(200);

    expect((await mine('vera')).map((r) => r.key)).toEqual(['roof']);
    expect((await dataset()).records.filter((r) => r.owner === 'vera')).toEqual([]);
    // The withdrawn revision is no longer the current one
    expect((await app.inject({ method: 'DELETE', url: `/records/${wall.id}`, headers: auth('vera') })).statusCode).toBe(409);

    const back: RecordData = (await publish('vera')).json().data;
    expect(back).toMatchObject({ key: 'wall', rev: 4 });
    expect((await dataset()).records.some((r) => r.owner === 'vera' && r.key === 'wall')).toBe(true);
  });
});

describe('/admin/records', () =>
{
  it('is for operators', async () =>
  {
    expect((await app.inject({ method: 'GET', url: '/admin/records' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/admin/records', headers: auth('maker') })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/admin/records/maker/builder_times', headers: auth('vera') })).statusCode).toBe(403);
  });

  it('lists the datasets, and of one who published what, without what it says', async () =>
  {
    const datasets = (await app.inject({ method: 'GET', url: '/admin/records', headers: auth('root') })).json().data;
    expect(datasets.find((d: any) => d.dataset === 'builder_times')).toMatchObject({ keeper: 'maker', owners: 2 });

    const rows = (await app.inject({ method: 'GET', url: '/admin/records/maker/builder_times', headers: auth('root') })).json().data;
    const roof = rows.find((r: any) => r.owner === 'vera' && r.key === 'roof');
    // Vera's private record is listed, its values and rows are not
    expect(roof).toMatchObject({ visibility: 'private', withdrawn: false, version: '1.0.0', tables: ['times'] });
    expect(roof.values).toBeUndefined();
    expect(roof.data).toBeUndefined();
  });
});
