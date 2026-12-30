/**
 * EmailOptouts — who does not want the community's mail, and the links that say so
 * (plans/COMMUNITY.md, decision 2).
 *
 * Every community mail carries an unsubscribe link and the List-Unsubscribe headers
 * (RFC 8058), so a mail app shows its own button. The link holds a token: the recipient and
 * the scope, signed with an HMAC. It works without signing in and does not expire, so it
 * still works in an old mail; a token cannot be made for anyone else without the secret.
 *
 * A recipient is 'user:<handle>' for an author (the choice stays when the address changes)
 * or 'email:<address>' for a maker without an account. A scope is 'all', or one design's
 * script file id.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

import { and, eq, inArray } from 'drizzle-orm';

import { config } from '../config';
import { db } from '../db/client';
import { emailOptouts } from '../db/schema';

export type OptoutScope = 'all' | string;

export interface Unsubscribe
{
  recipient: string;
  scope: OptoutScope;
}

export function userRecipient(username: string): string
{
  return `user:${username.toLowerCase()}`;
}

export function emailRecipient(email: string): string
{
  return `email:${email.trim().toLowerCase()}`;
}

/** The key for unsubscribe tokens: derived from the API secret, for this use only. */
function key(): Buffer
{
  return createHmac('sha256', config.jwtSecret).update('archiyou:unsubscribe:v1').digest();
}

function sign(payload: string): string
{
  return createHmac('sha256', key()).update(payload).digest('base64url');
}

/** The token of an unsubscribe link. */
export function unsubscribeToken(recipient: string, scope: OptoutScope): string
{
  const payload = Buffer.from(JSON.stringify([recipient, scope])).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

/** What a token stops, or null when it was not made here. */
export function readUnsubscribeToken(token: string): Unsubscribe | null
{
  const [payload, signature, ...rest] = token.split('.');
  if (!payload || !signature || rest.length) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try
  {
    const [recipient, scope] = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as unknown[];
    if (typeof recipient !== 'string' || typeof scope !== 'string' || !recipient || !scope) return null;
    return { recipient, scope };
  }
  catch
  {
    return null;
  }
}

/** The link in a mail's footer (the editor's confirmation page) and the one in its
 *  List-Unsubscribe header (the API, which a mail app posts to). */
export function unsubscribeLinks(recipient: string, scope: OptoutScope): { page: string; oneClick: string }
{
  const query = `?token=${unsubscribeToken(recipient, scope)}`;
  const api = new URL(`${config.social.apiBaseUrl.replace(/\/$/, '')}/unsubscribe${query}`, config.frontendUrl);
  return { page: new URL(`/unsubscribe${query}`, config.frontendUrl).toString(), oneClick: api.toString() };
}

export class EmailOptoutStore
{
  async add(recipient: string, scope: OptoutScope): Promise<void>
  {
    await db.insert(emailOptouts).values({ recipient, scope, created: new Date() }).onConflictDoNothing();
  }

  async remove(recipient: string, scope: OptoutScope): Promise<void>
  {
    await db.delete(emailOptouts).where(and(eq(emailOptouts.recipient, recipient), eq(emailOptouts.scope, scope)));
  }

  /** Whether this mail may go: not when the recipient left everything, or this design. */
  async allows(recipient: string, fileId: string): Promise<boolean>
  {
    const rows = await db.select({ scope: emailOptouts.scope }).from(emailOptouts)
      .where(and(eq(emailOptouts.recipient, recipient), inArray(emailOptouts.scope, ['all', fileId])))
      .limit(1);
    return rows.length === 0;
  }

  async has(recipient: string, scope: OptoutScope): Promise<boolean>
  {
    const rows = await db.select({ scope: emailOptouts.scope }).from(emailOptouts)
      .where(and(eq(emailOptouts.recipient, recipient), eq(emailOptouts.scope, scope)))
      .limit(1);
    return rows.length > 0;
  }

  /** Every scope the recipient left. */
  async scopes(recipient: string): Promise<string[]>
  {
    const rows = await db.select({ scope: emailOptouts.scope }).from(emailOptouts).where(eq(emailOptouts.recipient, recipient));
    return rows.map((r) => r.scope);
  }
}

export const emailOptoutStore = new EmailOptoutStore();
