/**
 * routes/oauth.ts — the authorization server an AI client signs a user in through
 * (plans/AI_CONNECT.md), and the user's list of connected apps.
 *
 * The flow is OAuth 2.1 for public clients, as the MCP authorization spec asks:
 *
 *   1. The client finds this server from the MCP endpoint's 401 and the two documents under
 *      /.well-known, and sends the user's browser to the consent page. That page is part of
 *      the editor (pages/oauth-authorize.ts), because that is where the user is signed in.
 *   2. The page asks GET /oauth/request what it is looking at, and posts the user's choice to
 *      POST /oauth/decision, both with the user's session token. The answer is the address to
 *      send the browser back to, with a one-use code.
 *   3. The client exchanges the code (with its PKCE proof) at POST /oauth/token for an access
 *      token and a refresh token.
 *
 * There are no client secrets and no cookies in any of this: the session token is a header
 * the editor adds, so another site cannot make the decision for the user, and what binds a
 * code to its client is the redirect URI and the PKCE proof.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import { config } from '../config';
import type { OAuthClientRow } from '../db/schema';
import { isClientDocumentUrl } from '../oauth/clients';
import { OAuthFlowError } from '../oauth/errors';
import { mcpResource, oauthStore, type AuthorizationParams } from '../oauth/OAuthStore';
import { SCOPES } from '../oauth/scopes';
import { userService } from '../services/UserService';

/** The issuer: where the documents and the token endpoint are reached. */
const issuer = () => config.ai.publicUrl;

export const RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource/mcp';

export function authorizationServerMetadata(): Record<string, unknown>
{
  return {
    issuer: issuer(),
    // In the editor, where the user is signed in; everything else is this server.
    authorization_endpoint: `${config.frontendUrl}/oauth/authorize`,
    token_endpoint: `${issuer()}/oauth/token`,
    registration_endpoint: `${issuer()}/oauth/register`,
    revocation_endpoint: `${issuer()}/oauth/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [...SCOPES],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

export function protectedResourceMetadata(): Record<string, unknown>
{
  return {
    resource: mcpResource(),
    authorization_servers: [issuer()],
    scopes_supported: [...SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'Archiyou',
  };
}

/**
 * A client as the consent page and "Connected apps" name it. `host` is the one thing here
 * that is checked rather than claimed: where the client's own document lives, or, for a
 * client that registered itself, where the code is sent.
 */
function describeClient(client: OAuthClientRow | undefined, redirectUri?: string)
{
  const address = client && isClientDocumentUrl(client.id) ? client.id : (redirectUri ?? client?.redirectUris[0]);
  let host: string | null = null;
  try { host = address ? new URL(address).host || new URL(address).protocol : null; }
  catch { host = null; }
  return {
    name: client?.name ?? null,
    uri: client?.uri ?? null,
    host,
    /** The host is the client's own published address, not only where it asked to be sent. */
    verified: client?.kind === 'cimd',
  };
}

function redirectWith(redirectUri: string, params: Record<string, string | null>): string
{
  const url = new URL(redirectUri);
  Object.entries(params).forEach(([key, value]) => { if (value !== null) url.searchParams.set(key, value); });
  return url.toString();
}

/** OAuth errors in the shape clients parse; anything else goes to the shared handler. */
function answerOAuthError(reply: FastifyReply, err: unknown): FastifyReply
{
  if (!(err instanceof OAuthFlowError)) throw err;
  return reply.code(err.status).header('Cache-Control', 'no-store').send({ error: err.code, error_description: err.message });
}

const fields = (body: unknown): Record<string, string | undefined> =>
  (body && typeof body === 'object') ? body as Record<string, string | undefined> : {};

export async function registerOAuthRoutes(fastify: FastifyInstance): Promise<void>
{
  // The token endpoint takes a form, as OAuth says; only the routes in here.
  await fastify.register(import('@fastify/formbody'));

  const open = { config: { rateLimit: config.ai.rateLimit } };
  const signedIn = { preHandler: [fastify.authenticate], config: { rateLimit: config.ai.rateLimit } };

  //// Discovery ////

  const serveAuthorizationServer = async (_request: FastifyRequest, reply: FastifyReply) =>
    reply.header('Cache-Control', 'public, max-age=3600').send(authorizationServerMetadata());
  fastify.get('/.well-known/oauth-authorization-server', open, serveAuthorizationServer);
  // Some clients only look where OpenID Connect puts it.
  fastify.get('/.well-known/openid-configuration', open, serveAuthorizationServer);

  const serveProtectedResource = async (_request: FastifyRequest, reply: FastifyReply) =>
    reply.header('Cache-Control', 'public, max-age=3600').send(protectedResourceMetadata());
  fastify.get(RESOURCE_METADATA_PATH, open, serveProtectedResource);
  fastify.get('/.well-known/oauth-protected-resource', open, serveProtectedResource);

  //// Consent (the editor's page, with the user's session) ////

  fastify.get<{ Querystring: AuthorizationParams }>('/oauth/request', signedIn, async (request, reply) =>
  {
    try
    {
      const checked = await oauthStore.checkAuthorization(request.query);
      const user = await userService.findByUsername(request.user.sub);
      return {
        success: true,
        data: {
          client: describeClient(checked.client, checked.redirectUri),
          scopes: checked.scopes,
          account: { username: request.user.sub, verified: !!user && user.emailVerifiedAt !== null },
        },
      };
    }
    catch (err)
    {
      if (!(err instanceof OAuthFlowError)) throw err;
      return reply.code(400).send({ success: false, error: err.message, code: err.code });
    }
  });

  fastify.post<{ Body: { params?: AuthorizationParams; approve?: boolean; scopes?: string[] } }>(
    '/oauth/decision', signedIn, async (request, reply) =>
    {
      try
      {
        const checked = await oauthStore.checkAuthorization(request.body?.params ?? {});
        const back = { state: checked.state, iss: issuer() };
        if (request.body?.approve !== true)
        {
          return { success: true, data: { redirect: redirectWith(checked.redirectUri, { error: 'access_denied', ...back }) } };
        }
        // What a connected app does is done in the user's name: the same bar as publishing.
        const user = await userService.findByUsername(request.user.sub);
        if (!user || user.emailVerifiedAt === null)
        {
          return reply.code(403).send({ success: false, error: 'Please confirm your email address first.', code: 'email_not_verified' });
        }
        const chosen = Array.isArray(request.body.scopes) ? request.body.scopes.filter((s) => typeof s === 'string') : checked.scopes;
        const code = await oauthStore.approve(user.username, checked, chosen);
        return { success: true, data: { redirect: redirectWith(checked.redirectUri, { code, ...back }) } };
      }
      catch (err)
      {
        if (!(err instanceof OAuthFlowError)) throw err;
        return reply.code(400).send({ success: false, error: err.message, code: err.code });
      }
    });

  //// The client's endpoints ////

  fastify.post('/oauth/token', open, async (request, reply) =>
  {
    const body = fields(request.body);
    try
    {
      const tokens =
        body.grant_type === 'authorization_code' ? await oauthStore.exchangeCode(body) :
        body.grant_type === 'refresh_token' ? await oauthStore.refresh(body) :
        null;
      if (!tokens) throw new OAuthFlowError('unsupported_grant_type', "grant_type must be 'authorization_code' or 'refresh_token'.");
      return reply.header('Cache-Control', 'no-store').header('Pragma', 'no-cache').send(tokens);
    }
    catch (err) { return answerOAuthError(reply, err); }
  });

  fastify.post('/oauth/revoke', open, async (request, reply) =>
  {
    await oauthStore.revokeToken(fields(request.body).token);
    return reply.code(200).header('Cache-Control', 'no-store').send({});
  });

  fastify.post('/oauth/register', { config: { rateLimit: config.ai.registerRateLimit } }, async (request, reply) =>
  {
    try
    {
      const client = await oauthStore.registerClient(request.body);
      return reply.code(201).header('Cache-Control', 'no-store').send({
        client_id: client.id,
        client_id_issued_at: Math.floor(client.created.getTime() / 1000),
        redirect_uris: client.redirectUris,
        ...(client.name ? { client_name: client.name } : {}),
        ...(client.uri ? { client_uri: client.uri } : {}),
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      });
    }
    catch (err) { return answerOAuthError(reply, err); }
  });

  //// Connected apps (the user's own list) ////

  fastify.get('/oauth/grants', signedIn, async (request) =>
  {
    const grants = await oauthStore.listGrants(request.user.sub);
    const clients = await oauthStore.clientsById(grants.map((g) => g.clientId));
    return {
      success: true,
      /** What the user gives a client to connect: shown next to the list. */
      mcp: mcpResource(),
      data: grants.map((grant) => ({
        id: grant.id,
        client: { ...describeClient(clients.get(grant.clientId)), name: grant.clientName },
        scopes: grant.scopes,
        created: grant.created.toISOString(),
        lastUsed: grant.lastUsed?.toISOString() ?? null,
      })),
    };
  });

  fastify.delete<{ Params: { id: string } }>('/oauth/grants/:id', signedIn, async (request, reply) =>
  {
    const ended = await oauthStore.revokeGrant(request.user.sub, request.params.id);
    if (!ended) return reply.code(404).send({ success: false, error: 'No such connection.' });
    return { success: true };
  });
}
