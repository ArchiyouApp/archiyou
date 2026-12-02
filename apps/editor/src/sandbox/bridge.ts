/**
 * bridge.ts — what a sandboxed run may ask the editor to fetch for it.
 *
 * The sandbox can make no request of its own (its CSP), so core's fetch() there ends up
 * here (core: runner/bridge.ts). This is the trusted side, and the request comes from a
 * script: every rule is checked here, on values the script chose.
 *
 * A sandboxed run is of someone else's script, so it gets what anybody gets:
 *  - reading only (GET), never with the visitor's login, cookies or referrer;
 *  - on our own server, only the routes a run needs: shared components, the asset proxy
 *    ($import) and module bundles;
 *  - elsewhere, https only (a font, a texture): what any page may fetch from this one;
 *  - an answer of at most MAX_RESPONSE_BYTES.
 *
 * What a script can still do is tell the outside world what it knows, through the proxy
 * or an address of its own. It knows its own code and the parameter values of this run.
 */
import * as Comlink from 'comlink';
import type { RunnerBridge, BridgeFetchRequest, BridgeFetchResponse } from '@archiyou/core/src/runner/bridge';

/** The most one answer may weigh */
export const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;

/** Routes of our server a foreign run may read, under the API base */
const API_ROUTES = ['/scripts/shared/', '/proxy', '/modules/'];

/** Request headers a run may set; everything else (Authorization, Cookie) is dropped */
const HEADERS_PASSED = ['accept', 'accept-language'];

export interface BridgePolicy
{
  /** The API base as an absolute URL, without a trailing slash */
  apiBase: string;
  /** The editor's own origin */
  pageOrigin: string;
}

const refused = (why: string): BridgeFetchResponse => ({ status: 0, statusText: why });

/** Why this request is not made, or null when it may be. */
export function refusal(request: BridgeFetchRequest, policy: BridgePolicy): string | null
{
  if ((request.method ?? 'GET').toUpperCase() !== 'GET') return 'a sandboxed run can only read';
  if (request.body !== undefined) return 'a sandboxed run can send nothing';

  let url: URL;
  try { url = new URL(request.url); }
  catch { return 'not an address'; }
  if (url.username || url.password) return 'an address with a login in it';

  const api = new URL(policy.apiBase);
  const ours = url.origin === api.origin || url.origin === policy.pageOrigin;
  if (ours)
  {
    const base = api.pathname.replace(/\/+$/, '');
    // the path as the server will read it: no `..` left to climb out of a route with
    const allowed = url.origin === api.origin
      && API_ROUTES.some((route) => url.pathname === `${base}${route}` || url.pathname.startsWith(`${base}${route.endsWith('/') ? route : `${route}/`}`));
    return allowed ? null : 'not a route a sandboxed run may read';
  }

  if (url.protocol !== 'https:') return 'only https addresses';
  return null;
}

/** The bridge for the run of someone else's script. */
export function createForeignBridge(policy: BridgePolicy): RunnerBridge
{
  return {
    async fetch(request: BridgeFetchRequest): Promise<BridgeFetchResponse>
    {
      const why = refusal(request ?? ({} as BridgeFetchRequest), policy);
      if (why) return refused(`${why} (${String(request?.url).slice(0, 200)})`);

      const headers = Object.fromEntries(
        Object.entries(request.headers ?? {}).filter(([name]) => HEADERS_PASSED.includes(name.toLowerCase())),
      );

      try
      {
        const response = await fetch(request.url, {
          method: 'GET',
          headers,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          cache: 'default',
        });

        const declared = Number(response.headers.get('content-length') ?? 0);
        if (declared > MAX_RESPONSE_BYTES) return refused('the answer is too large');
        const body = await response.arrayBuffer();
        if (body.byteLength > MAX_RESPONSE_BYTES) return refused('the answer is too large');

        const type = response.headers.get('content-type');
        const answer: BridgeFetchResponse = {
          status: response.status,
          statusText: response.statusText,
          headers: type ? { 'content-type': type } : {},
          body,
        };
        return Comlink.transfer(answer, [body]);
      }
      catch (err)
      {
        return refused((err as Error)?.message ?? 'the request failed');
      }
    },
  };
}
