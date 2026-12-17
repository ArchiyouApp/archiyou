/**
 * mcp/answers.ts — who a tool call is for, and how a tool answers.
 *
 * Every tool answers in text a model reads and passes on: what happened, and what to do next
 * when something did not. A refusal (a scope the user did not give, a script that does not
 * exist) is an answer with `isError`, not a protocol error: the assistant can then tell the
 * user what to change, which an HTTP status cannot.
 */

import type { FastifyInstance } from 'fastify';

import { config } from '../config';
import type { Scope } from '../oauth/scopes';
import { ScriptStoreError } from '../services/ScriptStore';
import { userService } from '../services/UserService';

/** The user a connected app acts for, and what they allowed it. */
export interface Principal
{
  username: string;
  scopes: readonly Scope[];
}

/** What every group of tools is handed. */
export interface ToolContext
{
  fastify: FastifyInstance;
  principal: Principal;
}

export interface ToolAnswer
{
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>;
  isError?: boolean;
}

/** Something the caller can act on: said to the assistant as it is. */
export class ToolRefusal extends Error {}

/** Long texts (a script, a docs page) are cut at a size a context can take, and say so. */
export function clip(value: string): string
{
  const max = config.ai.maxResultChars;
  return value.length <= max ? value : `${value.slice(0, max)}\n\n[cut off after ${max} characters of ${value.length}]`;
}

export const say = (...lines: Array<string | null | undefined | false>): ToolAnswer =>
  ({ content: [{ type: 'text', text: clip(lines.filter((line): line is string => typeof line === 'string').join('\n')) }] });

export const refuse = (message: string): ToolAnswer => ({ content: [{ type: 'text', text: message }], isError: true });

const WHAT: Record<Scope, string> = {
  'scripts:read': 'read scripts',
  'scripts:write': 'save scripts',
  'scripts:publish': 'publish or share scripts',
};

/** Refuse unless the user gave this connection the scope. */
export function needScope(principal: Principal, scope: Scope): void
{
  if (principal.scopes.includes(scope)) return;
  throw new ToolRefusal(
    `This connection may not ${WHAT[scope]}: the user did not allow that when connecting. `
    + `To change it they connect again (disconnect Archiyou in this assistant and add it once more, `
    + `or end the connection under "Connected apps" in Archiyou) and tick that permission.`);
}

/** Refuse unless the user's email address is confirmed: the bar for what others get to see. */
export async function needVerified(principal: Principal): Promise<void>
{
  const user = await userService.findByUsername(principal.username);
  if (!user || user.emailVerifiedAt === null)
  {
    throw new ToolRefusal('The user has to confirm their email address in Archiyou before anything can be published or shared.');
  }
}

/**
 * Run a tool's body and turn what it throws into an answer. What the caller can act on is
 * said; anything else is logged here and answered without its details, which come from deep
 * inside (SQL, paths) and are nobody's business outside.
 */
export async function answer(context: ToolContext, tool: string, body: () => Promise<ToolAnswer>): Promise<ToolAnswer>
{
  try
  {
    return await body();
  }
  catch (err)
  {
    if (err instanceof ToolRefusal || err instanceof ScriptStoreError) return refuse(err.message);
    context.fastify.log.error({ err, tool, user: context.principal.username }, 'mcp: tool failed');
    return refuse('Something went wrong on the Archiyou server. Try again; if it keeps happening, tell the user.');
  }
}

const day = (value: string | number | Date | null | undefined): string =>
  value ? new Date(value).toISOString().slice(0, 10) : '';

export { day };

/** The first line of a description, for lists. */
export const firstLine = (value: string | null | undefined, max = 120): string =>
{
  const line = (value ?? '').split('\n')[0].trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** Links into the app, for the user to click. */
export const links = {
  editor: (name: string) => `${config.frontendUrl}/editor/${encodeURIComponent(name)}`,
  editorOf: (author: string, name: string, version?: string | null) =>
    `${config.frontendUrl}/editor/${encodeURIComponent(author)}/${encodeURIComponent(name)}${version ? `:${encodeURIComponent(version)}` : ''}`,
  browser: () => `${config.frontendUrl}/browser`,
};
