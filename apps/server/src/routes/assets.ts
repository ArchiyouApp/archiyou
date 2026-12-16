/**
 * routes/assets.ts — an author's script assets (services/ScriptAssetStore.ts).
 *
 *   POST   /assets/:name             application/octet-stream: keep a file as an asset (signed in,
 *                                     verified); answers { success, data: asset with `href` }
 *   GET    /assets                   the caller's assets (signed in)
 *   DELETE /assets/:author/:file     remove one of the caller's own
 *   GET    /assets/:author/:file     the file itself (public, immutable)
 *
 * `url` is relative to this API; `href` is the absolute URL a script names:
 * `doc.image('https://…/api/assets/archiyou/urtiny-buildup-3fa9c2d1e0b4.svg')`.
 */

import type { FastifyInstance, FastifyReply } from 'fastify';

import { config } from '../config';
import { ScriptAssetError, scriptAssetStore, type ScriptAsset } from '../services/ScriptAssetStore';

/** The absolute URL of an asset, as the browser reaches this API (like the social cards') */
export function assetHref(url: string): string
{
  const frontend = config.frontendUrl.replace(/\/+$/, '');
  const api = new URL(config.social.apiBaseUrl, `${frontend}/`).href.replace(/\/+$/, '');
  return `${api}${url}`;
}

const withHref = (asset: ScriptAsset) => ({ ...asset, href: assetHref(asset.url) });

function fail(reply: FastifyReply, error: unknown)
{
  if (error instanceof ScriptAssetError)
  {
    reply.code(error.statusCode);
    return { success: false, error: error.message };
  }
  throw error;
}

export async function registerAssetRoutes(fastify: FastifyInstance): Promise<void>
{
  const signedIn = { preHandler: [fastify.authenticate] };
  // what is kept is public by URL: only for a confirmed email address, like publishing
  const verified = { preHandler: [fastify.authenticate, fastify.requireVerified] };
  const prefix = config.scriptAssets.urlPrefix.replace(/\/+$/, '');

  fastify.post<{ Params: { name: string } }>(`${prefix}/:name`, { ...verified, bodyLimit: config.scriptAssets.maxFileBytes + 1024 }, async (request, reply) =>
  {
    try
    {
      const asset = await scriptAssetStore.write(request.user.sub, request.params.name, request.body);
      reply.code(201);
      return { success: true, data: withHref(asset) };
    }
    catch (error)
    {
      return fail(reply, error);
    }
  });

  fastify.get(prefix, signedIn, async (request, reply) =>
  {
    try
    {
      return { success: true, data: (await scriptAssetStore.list(request.user.sub)).map(withHref) };
    }
    catch (error)
    {
      return fail(reply, error);
    }
  });

  fastify.delete<{ Params: { author: string; file: string } }>(`${prefix}/:author/:file`, signedIn, async (request, reply) =>
  {
    if (request.params.author.toLowerCase() !== request.user.sub.toLowerCase())
    {
      reply.code(403);
      return { success: false, error: 'You can only remove your own assets' };
    }
    const removed = await scriptAssetStore.remove(request.user.sub, request.params.file);
    if (!removed) reply.code(404);
    return { success: removed };
  });

  fastify.get<{ Params: { author: string; file: string } }>(`${prefix}/:author/:file`, async (request, reply) =>
  {
    const found = await scriptAssetStore.open(request.params.author, request.params.file);
    if (!found)
    {
      reply.code(404);
      return { success: false, error: 'No such asset' };
    }
    return reply
      .type(found.type)
      .header('Content-Length', found.bytes)
      // the URL holds the content hash: what it names never changes
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .header('X-Content-Type-Options', 'nosniff')
      // nothing in it runs, even when opened on its own; its embedded images show
      .header('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox")
      // documents and configurators on other origins embed them
      .header('Cross-Origin-Resource-Policy', 'cross-origin')
      .send(found.stream);
  });
}
