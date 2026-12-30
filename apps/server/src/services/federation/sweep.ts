/**
 * sweep — the community actor's clock (services/federation): every `activitypub.sweepMs` it
 * posts the versions that appeared on /community (services/federation/posts) and clears the
 * expired entries of Fedify's store.
 */

import type { FastifyInstance } from 'fastify';
import type { Federation } from '@fedify/fedify';

import { config } from '../../config';
import { DbKvStore } from './DbKvStore';
import { postNewVersions } from './posts';

export function startFederationSweep(fastify: FastifyInstance, federation: Federation<void>): void
{
  const ctx = federation.createContext(new URL(config.frontendUrl), undefined);
  const kv = new DbKvStore();
  let running = false;

  const sweep = async () =>
  {
    if (running) return;
    running = true;
    try
    {
      const posted = await postNewVersions(ctx);
      if (posted.length) fastify.log.info({ posts: posted.map((p) => `${p.scriptAuthor}/${p.scriptName}@${p.version}`) }, 'activitypub: posted');
      await kv.deleteExpired();
    }
    catch (err)
    {
      fastify.log.error({ err }, 'activitypub: sweep failed');
    }
    finally
    {
      running = false;
    }
  };

  const timer = setInterval(() => { void sweep(); }, config.activitypub.sweepMs);
  timer.unref();
  fastify.addHook('onClose', async () => { clearInterval(timer); });
}
