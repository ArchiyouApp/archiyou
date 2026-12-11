/**
 * routes/federation.ts — the fediverse's way in (services/federation): every request under
 *
 *   /.well-known/webfinger, /.well-known/nodeinfo, /ap/*
 *
 * goes to Fedify as a web Request, and its Response goes back. Fedify's own Fastify plugin
 * needs Fastify 5; this server runs 4, so this is that plugin's bridge, for these paths only.
 * The body is kept as the bytes that came in: HTTP signatures sign its digest, and parsed JSON
 * written out again would not match.
 *
 * The URLs are FRONTEND_URL's: the proxy forwards these paths unchanged (Caddyfile), and the
 * request's own host and path are what its signature covers. A browser that asks for the
 * actor or a post (HTML, not JSON) is sent to the page it is about.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Federation } from '@fedify/fedify';

import { config } from '../config';
import { communityFederation } from '../services/federation/federation';
import { postById } from '../services/federation/posts';

/** The largest activity taken in. */
const BODY_LIMIT = 256 * 1024;

export interface FederationRouteOptions
{
  /** Tests: their own federation. */
  federation?: Federation<void>;
}

function toWebRequest(request: FastifyRequest): Request
{
  const url = new URL(request.url, config.frontendUrl);
  const headers = new Headers();
  Object.entries(request.headers).forEach(([key, value]) =>
  {
    if (Array.isArray(value)) value.forEach((v) => headers.append(key, v));
    else if (value !== undefined) headers.set(key, String(value));
  });
  const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : (request.body as Buffer | undefined);
  return new Request(url, { method: request.method, headers, body: body?.length ? new Uint8Array(body) : undefined });
}

export async function registerFederationRoutes(fastify: FastifyInstance, options: FederationRouteOptions = {}): Promise<void>
{
  if (!config.activitypub.enabled) return;
  const federation = options.federation ?? communityFederation();
  const frontend = config.frontendUrl.replace(/\/+$/, '');

  // Only in this plugin: any body is taken as bytes
  fastify.removeAllContentTypeParsers();
  fastify.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: BODY_LIMIT }, (_request, body, done) => done(null, body));

  const handle = async (request: FastifyRequest, reply: FastifyReply) =>
  {
    const response = await federation.fetch(toWebRequest(request), {
      contextData: undefined,
      onNotFound: () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } }),
      // A person's browser: the page this is about
      onNotAcceptable: async (req) =>
      {
        const id = /^\/ap\/notes\/([A-Za-z0-9-]+)$/.exec(new URL(req.url).pathname)?.[1];
        const post = id ? await postById(id) : undefined;
        const page = post ? `/designs/${encodeURIComponent(post.scriptAuthor)}/${encodeURIComponent(post.scriptName)}` : '/community';
        return Response.redirect(`${frontend}${page}`, 302);
      },
    });
    reply.code(response.status);
    response.headers.forEach((value, key) => { reply.header(key, value); });
    return reply.send(Buffer.from(await response.arrayBuffer()));
  };

  const methods: Array<'GET' | 'HEAD' | 'POST'> = ['GET', 'HEAD', 'POST'];
  ['/.well-known/webfinger', '/.well-known/nodeinfo', '/ap/*'].forEach((url) =>
    fastify.route({ method: methods, url, handler: handle }));
}
