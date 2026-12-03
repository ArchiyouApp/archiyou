/**
 * routes/components.ts — the parts a component script published per preset
 * (services/ComponentParts.ts), for $component('@author/name').preset(p).parts().
 *
 *   GET /components/{user}/{scriptAndVersion}[?preset=esb]   (":version" optional → latest)
 *
 * Read as the script itself is: a published version by anyone; a shared one by those it is
 * shared with (`onlyUsers`); any version by its author (signed in).
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import semver from 'semver';

import type { ScriptData } from '@archiyou/core/src/execution/types';

import { componentStore } from '../services/ComponentStore';
import { scriptStore } from '../services/ScriptStore';
import { parseScriptAndVersion } from './scriptUrl';

async function optionalUser(request: FastifyRequest): Promise<string | null>
{
  try
  {
    await request.jwtVerify();
    return request.user.sub;
  }
  catch
  {
    return null;
  }
}

/** The version the caller may read, published, shared or their own; null when there is none */
async function readableVersion(user: string, name: string, version: string | undefined, caller: string | null): Promise<ScriptData | null>
{
  const published = await scriptStore.getPublished(user, name, version);
  if (published) return published;
  const shared = await scriptStore.getShared(user, name, version);
  if (shared && scriptStore.canAccessShared(shared, caller)) return shared;
  if (!caller || caller.toLowerCase() !== user.toLowerCase()) return null;
  const fileId = await scriptStore.resolveFileIdByName(user, name);
  if (!fileId) return null;
  const versions = (await scriptStore.listVersions(user, fileId)).filter((v) => v.version);
  const found = version ? versions.find((v) => v.version === version) : versions[0];
  return found ? await scriptStore.getVersion(user, fileId, found.id) : null;
}

export async function registerComponentRoutes(fastify: FastifyInstance): Promise<void>
{
  fastify.get<{ Params: { user: string; scriptAndVersion: string }; Querystring: { preset?: string } }>(
    '/components/:user/:scriptAndVersion',
    async (request, reply) =>
    {
      const { user, scriptAndVersion } = request.params;
      const { scriptName, version } = parseScriptAndVersion(scriptAndVersion);
      if (version === 'dev')
      {
        reply.code(404);
        return { success: false, error: 'A :dev version publishes no parts: they are made when a version is published or shared' };
      }
      const resolved = version ? semver.valid(semver.coerce(version)) ?? undefined : undefined;
      const script = await readableVersion(user, scriptName, resolved, await optionalUser(request));
      if (!script?.id)
      {
        reply.code(404);
        return { success: false, error: `No version "${user}/${scriptName}:${version ?? 'latest'}" you may read` };
      }
      const data = await componentStore.forVersion(script.id, request.query.preset);
      return { success: true, data };
    },
  );
}
