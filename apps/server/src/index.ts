// Archiyou server — one backend, one root API namespace.
//
//   /auth/*                          auth
//   /scripts/{user}/*                the user's own scripts (authed, self-scoped)
//   /scripts/{published,shared}/*    public libraries (DB-backed)
//   /scripts/published/execute/*     server-side execution (Redis/BullMQ; `pnpm worker`)
//
// The DB (script_versions, PostgreSQL) is the single source of truth for scripts; a
// row is "published"/"shared" when that metadata column is set.

import './env'; // the root .env, before anything reads the environment

import Fastify from 'fastify';

import { config } from './config';
import { databaseSummary, closeDb } from './db/client';
import { migrateOnBoot } from './db/migrate';
import { userService } from './services/UserService';
import { serverApiPlugin } from './plugin';

async function main(): Promise<void> {
  // First thing, so it shows even when the database does not come up
  console.log(`🗄️  Database: ${databaseSummary()}`);

  // Brings our own PGlite database up to the latest schema; against a shared
  // PostgreSQL server it verifies instead of migrating (see migrateOnBoot).
  await migrateOnBoot();

  // Dev convenience account — never seeded in production unless explicitly asked
  // for with a real password (see config.seedTestUser).
  if (config.seedTestUser) {
    await userService.seedTestUser();
  }

  const app = Fastify({
    logger: false,
    // Honour X-Forwarded-For/Proto from the reverse proxy in front of us (Caddy),
    // so request.ip is the real client. Without this every request appears to come
    // from the proxy's container IP, which silently collapses the per-IP rate
    // limiters (auth + /proxy) into a single shared bucket for all traffic.
    trustProxy: true,
    // Fastify defaults to 1 MiB. Script bodies (code + params + presets) can legitimately
    // exceed that.
    bodyLimit: config.bodyLimitBytes,
  });

  // The whole API at the root — one JWT/CORS, one /scripts namespace.
  await app.register(serverApiPlugin);

  // Stop cleanly on Ctrl-C and on `tsx watch` restarts (SIGTERM): an own PGlite that is not
  // closed is left half-written, and on 2026-12-07 its crash recovery could not replay it
  ['SIGINT', 'SIGTERM'].forEach(signal => process.once(signal, () => shutdown(app, signal)));

  await app.listen({ port: config.port, host: '0.0.0.0' });
  console.log(`🚀 Archiyou server on http://localhost:${config.port}  →  /auth + /scripts/{user,published,shared}  ·  🗄️  ${databaseSummary()}`);
}

/** Finish the requests in flight, then close the database, then exit. A second signal, or 10 s,
 *  exits without waiting. */
async function shutdown(app: { close(): Promise<unknown> }, signal: string): Promise<void>
{
  console.log(`📴 ${signal}: closing the server and the database`);
  setTimeout(() => process.exit(1), 10_000).unref();
  try
  {
    await app.close();
    await closeDb();
  }
  catch (err)
  {
    console.error('❌ Shutdown:', err);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Fatal:', err);
  process.exit(1);
});
