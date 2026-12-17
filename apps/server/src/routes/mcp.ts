/**
 * routes/mcp.ts — the MCP endpoint: where a connected AI client calls the tools of mcp/server.ts.
 *
 * One address, POST only, nothing kept between requests (the 2026-07-28 revision of the
 * protocol; clients of the revision before are served the same way, without a session). Every
 * request carries an access token of the authorization server in routes/oauth.ts. Without a
 * valid one the answer is a 401 that says where to sign in, which is how a client that was
 * only given this address finds the rest by itself.
 */

import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  bearerAuthChallengeResponse, createMcpHandler, OAuthError, OAuthErrorCode, verifyBearerToken,
  type AuthInfo, type OAuthTokenVerifier,
} from '@modelcontextprotocol/server';

import { config } from '../config';
import { createMcpServer } from '../mcp/server';
import { mcpResource, oauthStore } from '../oauth/OAuthStore';
import { SCOPES, type Scope } from '../oauth/scopes';

import { RESOURCE_METADATA_PATH } from './oauth';

/** Access tokens are looked up, not decoded: ending a connection works at once. */
const verifier: OAuthTokenVerifier = {
  async verifyAccessToken(token: string): Promise<AuthInfo>
  {
    const grant = await oauthStore.verifyAccess(token);
    if (!grant) throw new OAuthError(OAuthErrorCode.InvalidToken, 'The access token is unknown, has expired, or its connection was ended');
    return {
      token,
      clientId: grant.clientId,
      scopes: [...grant.scopes],
      expiresAt: Math.floor(grant.expires.getTime() / 1000),
      resource: new URL(grant.resource),
      extra: { username: grant.username },
    };
  },
};

/** The response of the web-standard handler, sent through Fastify. */
async function sendResponse(reply: FastifyReply, response: Response): Promise<FastifyReply>
{
  reply.code(response.status);
  response.headers.forEach((value, key) => { reply.header(key, value); });
  // A stream when the handler streams (events), the whole body otherwise.
  return reply.send(response.body ? Readable.fromWeb(response.body as import('node:stream/web').ReadableStream) : null);
}

export async function registerMcpRoutes(fastify: FastifyInstance): Promise<void>
{
  const resourceMetadataUrl = `${config.ai.publicUrl}${RESOURCE_METADATA_PATH}`;

  const handler = createMcpHandler((ctx) =>
  {
    const auth = ctx.authInfo;
    // The route below never calls the handler without one.
    if (!auth) throw new Error('mcp: request without authentication');
    return createMcpServer({
      fastify,
      principal: { username: String(auth.extra?.username), scopes: auth.scopes as Scope[] },
    });
  }, { legacy: 'stateless' });
  fastify.addHook('onClose', async () => { await handler.close(); });

  const serve = async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> =>
  {
    let auth: AuthInfo;
    try
    {
      auth = await verifyBearerToken(request.headers.authorization, { verifier, expectedResource: new URL(mcpResource()), resourceMetadataUrl });
    }
    catch (err)
    {
      // Every scope in the challenge: a client asks for what it is told here, and the user
      // then chooses on the consent page what of it to give.
      return sendResponse(reply, bearerAuthChallengeResponse(err, { requiredScopes: [...SCOPES], resourceMetadataUrl }));
    }

    const headers = new Headers();
    Object.entries(request.headers).forEach(([key, value]) =>
    {
      if (value !== undefined && key !== 'content-length') headers.set(key, Array.isArray(value) ? value.join(', ') : value);
    });
    const hasBody = request.method === 'POST';
    const webRequest = new Request(mcpResource(), {
      method: request.method,
      headers,
      body: hasBody ? JSON.stringify(request.body ?? null) : undefined,
    });
    return sendResponse(reply, await handler.fetch(webRequest, { authInfo: auth, ...(hasBody ? { parsedBody: request.body } : {}) }));
  };

  // Limited per connection rather than per address: many users sit behind one address of
  // their assistant's servers. Before the token is checked, so by its hash; no token, by address.
  const limit = {
    ...config.ai.mcpRateLimit,
    keyGenerator: (request: FastifyRequest) =>
      (request.headers.authorization ? createHash('sha256').update(request.headers.authorization).digest('hex') : request.ip),
  };

  fastify.route({ method: ['GET', 'POST', 'DELETE'], url: '/mcp', config: { rateLimit: limit }, handler: serve });
}
