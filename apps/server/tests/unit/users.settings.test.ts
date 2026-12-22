/**
 * tests/unit/users.settings.test.ts — an account's settings (language, units, theme).
 *
 * PATCH /auth/me/settings changes the keys it is sent and answers with all of them;
 * /auth/me and the login carry them, so the editor takes them over at sign-in. Nobody
 * else sees them: the people picker's view drops them.
 *
 * Run against a fresh PGlite database, as the other route tests.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyReply } from 'fastify';

const SECRET = 'test-secret-for-user-settings';

let app: FastifyInstance;

async function buildApp(): Promise<FastifyInstance>
{
  const instance = Fastify();
  await instance.register(import('@fastify/jwt'), { secret: SECRET });
  instance.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) =>
  {
    try { await request.jwtVerify(); }
    catch { reply.code(401).send({ success: false, error: 'Unauthorized' }); }
  });
  const { setupErrorHandling } = await import('../../src/plugin');
  setupErrorHandling(instance);
  const { registerAuthRoutes } = await import('../../src/routes/auth');
  await instance.register(registerAuthRoutes);
  const { registerUserRoutes } = await import('../../src/routes/users');
  await instance.register(registerUserRoutes);
  await instance.ready();
  return instance;
}

const auth = (sub: string) => ({
  authorization: `Bearer ${app.jwt.sign({ sub, email: `${sub}@example.com`, name: sub })}`,
});

function patch(payload: unknown, sub = 'alice')
{
  return app.inject({ method: 'PATCH', url: '/auth/me/settings', headers: auth(sub), payload: payload as object });
}

beforeAll(async () =>
{
  process.env.SERVER_DATABASE_URL = 'memory://';
  const { runMigrations } = await import('../../src/db/migrate');
  await runMigrations();
  const { userService } = await import('../../src/services/UserService');
  await userService.register('alice@example.com', 'password123', 'alice');
  await userService.register('bob@example.com', 'password123', 'bob');
  app = await buildApp();
});

afterAll(async () => { await app.close(); });

describe('PATCH /auth/me/settings', () =>
{
  it('requires authentication', async () =>
  {
    const res = await app.inject({ method: 'PATCH', url: '/auth/me/settings', payload: { locale: 'nl' } });
    expect(res.statusCode).toBe(401);
  });

  it('starts with none', async () =>
  {
    const res = await app.inject({ method: 'GET', url: '/auth/me', headers: auth('alice') });
    expect(res.json().settings).toEqual({});
  });

  it('changes the keys it is sent and answers with all of them', async () =>
  {
    expect((await patch({ locale: 'nl', theme: 'dark' })).json().settings).toEqual({ locale: 'nl', theme: 'dark' });
    expect((await patch({ unitSystem: 'imperial' })).json().settings).toEqual({ locale: 'nl', theme: 'dark', unitSystem: 'imperial' });
  });

  it('takes a key back to its default with null', async () =>
  {
    expect((await patch({ theme: null })).json().settings).toEqual({ locale: 'nl', unitSystem: 'imperial' });
  });

  it('is carried by /auth/me and the login', async () =>
  {
    const me = await app.inject({ method: 'GET', url: '/auth/me', headers: auth('alice') });
    expect(me.json().settings).toEqual({ locale: 'nl', unitSystem: 'imperial' });
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'alice@example.com', password: 'password123' } });
    expect(login.json().user.settings).toEqual({ locale: 'nl', unitSystem: 'imperial' });
  });

  it('refuses unknown keys and values', async () =>
  {
    expect((await patch({ colour: 'red' })).statusCode).toBe(422);
    expect((await patch({ unitSystem: 'cubits' })).statusCode).toBe(422);
    expect((await patch({ locale: 'nl-BE' })).statusCode).toBe(422);
    expect((await patch({ locale: '<script>' })).statusCode).toBe(422);
  });

  it('changes only the caller\'s own account', async () =>
  {
    const bob = await app.inject({ method: 'GET', url: '/auth/me', headers: auth('bob') });
    expect(bob.json().settings).toEqual({});
  });

  it('is not shown to others in the people picker', async () =>
  {
    const res = await app.inject({ method: 'GET', url: '/users/search?q=alice', headers: auth('bob') });
    const [alice] = res.json().data;
    expect(alice.id).toBe('alice');
    expect(alice).not.toHaveProperty('settings');
  });
});
