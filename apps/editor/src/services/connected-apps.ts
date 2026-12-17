/**
 * Connected apps: AI clients the user let act for them (apps/server/src/routes/oauth.ts).
 *
 * Two screens use this: the consent page a client sends the browser to
 * (pages/oauth-authorize.ts) and the user's own list (pages/connections.ts). Both speak to
 * the server with the session token, so the decision can only be made from this app.
 */

import { api, ApiError } from './api.js';

/** The parameters of an authorization request, passed on to the server as they came. */
const AUTHORIZATION_PARAMS = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'] as const;

export type AuthorizationParams = Partial<Record<typeof AUTHORIZATION_PARAMS[number], string>>;

export type Scope = 'scripts:read' | 'scripts:write' | 'scripts:publish';

/** A client as the server vouches for it: `host` is checked, `name` is what the client said. */
export interface ConnectedClient
{
  name: string | null;
  uri: string | null;
  host: string | null;
  verified: boolean;
}

export interface ConsentRequest
{
  client: ConnectedClient;
  scopes: Scope[];
  account: { username: string; verified: boolean };
}

export interface Connection
{
  id: string;
  client: ConnectedClient;
  scopes: Scope[];
  created: string;
  lastUsed: string | null;
}

export function authorizationParams(search: string): AuthorizationParams
{
  const query = new URLSearchParams(search);
  return Object.fromEntries(AUTHORIZATION_PARAMS.filter((key) => query.has(key)).map((key) => [key, query.get(key) ?? '']));
}

/** The server's own words for what is wrong, when it gave any. */
export function errorText(err: unknown): string | null
{
  const body = err instanceof ApiError ? err.body as { error?: unknown } | null : null;
  return typeof body?.error === 'string' ? body.error : null;
}

export function errorCode(err: unknown): string | null
{
  const body = err instanceof ApiError ? err.body as { code?: unknown } | null : null;
  return typeof body?.code === 'string' ? body.code : null;
}

export async function readConsentRequest(params: AuthorizationParams): Promise<ConsentRequest>
{
  const query = new URLSearchParams(params as Record<string, string>).toString();
  return (await api.get<{ data: ConsentRequest }>(`/oauth/request?${query}`)).data;
}

/** Record the user's choice. Returns the address to send the browser back to. */
export async function decide(params: AuthorizationParams, approve: boolean, scopes: Scope[]): Promise<string>
{
  const { redirect } = (await api.post<{ data: { redirect: string } }>('/oauth/decision', { params, approve, scopes })).data;
  // The server only lists addresses it checked; this is the same check where it is acted on.
  if (/^\s*(javascript|data|vbscript|file|blob):/i.test(redirect)) throw new Error('Refused redirect address');
  return redirect;
}

export async function listConnections(): Promise<{ address: string; connections: Connection[] }>
{
  const res = await api.get<{ data: Connection[]; mcp: string }>('/oauth/grants');
  return { address: res.mcp, connections: res.data };
}

export async function disconnect(id: string): Promise<void>
{
  await api.delete(`/oauth/grants/${encodeURIComponent(id)}`);
}
