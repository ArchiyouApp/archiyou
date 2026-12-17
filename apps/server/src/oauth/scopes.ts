/**
 * oauth/scopes.ts — what a connected app can be allowed to do.
 *
 * Three steps, each a wider circle of who is affected: reading (nobody), saving (the user's
 * own scripts), publishing (everyone the configurator is shown to). The consent page shows
 * them as separate choices; `scripts:read` is the floor of every grant.
 */

export const SCOPES = ['scripts:read', 'scripts:write', 'scripts:publish'] as const;

export type Scope = typeof SCOPES[number];

export const BASE_SCOPE: Scope = 'scripts:read';

const isScope = (s: string): s is Scope => (SCOPES as readonly string[]).includes(s);

/**
 * The scopes of a `scope` parameter that mean something here, in the fixed order above and
 * always with the base scope. Unknown ones are dropped instead of refused: clients add their
 * own (`offline_access`, `openid`), and refusing those would refuse the client. No parameter
 * at all asks for everything, for the user to narrow down.
 */
export function parseScopes(raw: string | undefined | null): Scope[]
{
  const asked = (raw ?? '').split(/\s+/).filter(Boolean);
  if (asked.length === 0) return [...SCOPES];
  const known = new Set<string>([BASE_SCOPE, ...asked.filter(isScope)]);
  return SCOPES.filter((s) => known.has(s));
}

/** `chosen` narrowed to what was `offered`, always with the base scope. */
export function narrowScopes(offered: readonly Scope[], chosen: readonly string[]): Scope[]
{
  const keep = new Set<string>([BASE_SCOPE, ...chosen]);
  return offered.filter((s) => keep.has(s));
}
