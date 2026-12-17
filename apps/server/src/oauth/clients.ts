/**
 * oauth/clients.ts — who is asking: reading a client's metadata document, and the rules a
 * redirect URI must meet.
 *
 * A client names itself in one of two ways. Its `client_id` is the https URL of a JSON
 * document it publishes (Client ID Metadata Documents: nothing is stored up front, and the
 * host of that URL is something the consent page can show as a fact), or it registered itself
 * here first (RFC 7591) and got an id back; then its name is only what it said it was.
 *
 * Either way the redirect URIs are what an approval is bound to: the code only ever travels to
 * a URI the client listed. So those are checked hard, and the document is read with the same
 * care as anything the asset proxy fetches: public addresses only, no redirects, a small
 * answer within seconds.
 */

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

import { config } from '../config';
import { isBlockedIp } from '../routes/proxy';

import { OAuthFlowError } from './errors';

export interface ClientMetadata
{
  name: string | null;
  uri: string | null;
  redirectUris: string[];
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Schemes that are never an app's own callback: they run script or open local content. */
const REFUSED_SCHEMES = new Set(['javascript:', 'data:', 'vbscript:', 'file:', 'blob:', 'about:', 'ws:', 'wss:', 'ftp:', 'mailto:', 'tel:', 'sms:']);

const MAX_REDIRECT_URIS = 10;
const MAX_URI_LENGTH = 2000;
const MAX_NAME_LENGTH = 100;

function parseUrl(raw: unknown): URL | null
{
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_URI_LENGTH) return null;
  try { return new URL(raw); }
  catch { return null; }
}

const isLoopback = (url: URL) => url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);

/**
 * May a client list this as a redirect URI? https anywhere; http on this machine only (a
 * command-line client listens on a port of its own); or an app's own scheme (`cursor://…`).
 * Never a fragment, never credentials.
 */
export function isRedirectUriAllowed(raw: unknown): raw is string
{
  const url = parseUrl(raw);
  if (!url || url.hash || url.username || url.password) return false;
  if (url.protocol === 'https:') return true;
  if (url.protocol === 'http:') return isLoopback(url);
  return !REFUSED_SCHEMES.has(url.protocol);
}

/**
 * Does the redirect URI of a request belong to the client? The same string, except on the
 * loopback host, where the port is the client's to pick at the moment it starts listening
 * (RFC 8252 §7.3): there everything but the port must be the same.
 */
export function matchesRedirectUri(registered: readonly string[], requested: string): boolean
{
  if (registered.includes(requested)) return true;
  const asked = parseUrl(requested);
  if (!asked || !isLoopback(asked) || asked.hash || asked.username || asked.password) return false;
  return registered.some((entry) =>
  {
    const known = parseUrl(entry);
    return !!known && isLoopback(known)
      && known.hostname === asked.hostname
      && known.pathname === asked.pathname
      && known.search === asked.search;
  });
}

/**
 * Is this client id the URL of a metadata document? https, a path (the bare origin names a
 * site, not a client), and nothing in it that makes two spellings of one address.
 */
export function isClientDocumentUrl(clientId: string): boolean
{
  const url = parseUrl(clientId);
  if (!url || url.protocol !== 'https:') return false;
  if (url.hash || url.username || url.password || url.pathname === '/') return false;
  // Parsing folds `..` and odd spellings away; an id that changes by it is not one address.
  return url.href === clientId;
}

const text = (value: unknown, max: number): string | null =>
  (typeof value === 'string' && value.trim()) ? value.trim().slice(0, max) : null;

/**
 * The metadata a client gave, from its document or its registration, checked. Only public
 * clients: there is no secret here to keep, the PKCE proof and the redirect URI are what
 * ties a code to the client that asked for it.
 */
export function checkClientMetadata(body: unknown, fault: 'invalid_client' | 'invalid_client_metadata'): ClientMetadata
{
  const data = (body && typeof body === 'object') ? body as Record<string, unknown> : {};
  const redirectUris = Array.isArray(data.redirect_uris) ? data.redirect_uris : [];
  if (redirectUris.length === 0 || redirectUris.length > MAX_REDIRECT_URIS)
  {
    throw new OAuthFlowError(fault === 'invalid_client' ? fault : 'invalid_redirect_uri', `redirect_uris must list 1 to ${MAX_REDIRECT_URIS} URIs.`);
  }
  const refused = redirectUris.find((uri) => !isRedirectUriAllowed(uri));
  if (refused !== undefined)
  {
    throw new OAuthFlowError(fault === 'invalid_client' ? fault : 'invalid_redirect_uri',
      `Redirect URI not allowed: '${String(refused).slice(0, 200)}'. Use https, http on localhost, or an app's own scheme.`);
  }
  const method = data.token_endpoint_auth_method;
  if (method !== undefined && method !== 'none')
  {
    throw new OAuthFlowError(fault, "Only public clients are supported: token_endpoint_auth_method must be 'none'.");
  }
  const uri = parseUrl(data.client_uri);
  return {
    name: text(data.client_name, MAX_NAME_LENGTH),
    uri: (uri && uri.protocol === 'https:') ? uri.href : null,
    redirectUris: redirectUris as string[],
  };
}

//// Reading a metadata document ////

/** Replaceable in tests: the network is the one part of this that cannot run offline. */
export const network = {
  fetch: (url: string, init: RequestInit) => fetch(url, init),
  resolve: async (host: string) => (await lookup(host, { all: true })).map((a) => a.address),
};

async function assertPublicHost(url: URL): Promise<void>
{
  const host = url.hostname.toLowerCase();
  // A literal address is checked as it is; a name by everything it resolves to.
  const addresses = isIP(host.replace(/^\[|\]$/g, '')) ? [host.replace(/^\[|\]$/g, '')] : await network.resolve(host).catch(() => []);
  if (addresses.length === 0 || addresses.some(isBlockedIp))
  {
    throw new OAuthFlowError('invalid_client', `The client's metadata document is not on a public address (${host}).`);
  }
}

async function readCapped(res: Response, max: number): Promise<string>
{
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;)
  {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max)
    {
      await reader.cancel().catch(() => undefined);
      throw new OAuthFlowError('invalid_client', "The client's metadata document is too large.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Read and check the metadata document a client id points at. The document has to name that
 * same URL as its `client_id`: otherwise any page that happens to serve JSON could be passed
 * off as a client.
 */
export async function readClientDocument(clientId: string): Promise<ClientMetadata>
{
  const { maxBytes, timeoutMs } = config.ai.clientDocument;
  const url = new URL(clientId);
  await assertPublicHost(url);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try
  {
    // No redirects: a redirect would be a second address nobody checked.
    const res = await network.fetch(url.href, {
      redirect: 'manual',
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'Archiyou-OAuth/1.0' },
    });
    if (res.status !== 200)
    {
      throw new OAuthFlowError('invalid_client', `The client's metadata document answered ${res.status}.`);
    }
    const declared = Number(res.headers.get('content-length') ?? '');
    if (Number.isFinite(declared) && declared > maxBytes)
    {
      throw new OAuthFlowError('invalid_client', "The client's metadata document is too large.");
    }
    const document = JSON.parse(await readCapped(res, maxBytes)) as Record<string, unknown>;
    if (document?.client_id !== clientId)
    {
      throw new OAuthFlowError('invalid_client', "The client's metadata document names another client_id than its own address.");
    }
    return checkClientMetadata(document, 'invalid_client');
  }
  catch (err)
  {
    if (err instanceof OAuthFlowError) throw err;
    const why = (err as Error)?.name === 'AbortError' ? 'took too long' : 'could not be read';
    throw new OAuthFlowError('invalid_client', `The client's metadata document ${why}.`);
  }
  finally
  {
    clearTimeout(timer);
  }
}
