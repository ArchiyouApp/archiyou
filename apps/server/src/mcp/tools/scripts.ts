/**
 * mcp/tools/scripts.ts — reading the library and the user's own scripts, and saving a script
 * to the user's account.
 *
 * Reading follows the library routes (routes/library.ts): published code is public, a shared
 * script is read by whoever it is shared with, and nobody but the author sees a fulfillment's
 * access secrets. Saving follows the editor: a save is a new version of the file, so what was
 * there before stays in its history.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import semver from 'semver';
import * as z from 'zod';

import type { ScriptData } from '@archiyou/core/src/execution/types';

import { publicScript, scriptStore } from '../../services/ScriptStore';
import { answer, day, firstLine, links, needScope, refuse, say, ToolRefusal, type ToolContext } from '../answers';

const READ_ONLY = { readOnlyHint: true, openWorldHint: false };

const NAME = z.string().min(1).max(100);

/** A version as the library looks one up ("0.3" → "0.3.0", as routes/library.ts does);
 *  undefined for none or "latest". */
export function storedVersion(version: string | undefined): string | undefined
{
  if (!version || version.toLowerCase() === 'latest') return undefined;
  const valid = semver.valid(semver.coerce(version));
  if (!valid) throw new ToolRefusal(`"${version}" is not a version like 0.3.`);
  return valid;
}

/** What a script is to the outside world, in a few words. */
function standing(script: ScriptData): string
{
  if (!script.version) return 'working copy';
  return `version ${script.version}${script.published ? ', published' : ''}${script.shared ? ', shared' : ''}`;
}

/** The parameters set in the editor, one line each. Those a script declares itself are in its code. */
function paramLines(script: ScriptData): string[]
{
  return Object.entries(script.params ?? {}).map(([name, raw]) =>
  {
    const p = raw as Record<string, unknown>;
    const range = (p.min ?? p.minimum) !== undefined || (p.max ?? p.maximum) !== undefined
      ? `, ${p.min ?? p.minimum ?? ''}–${p.max ?? p.maximum ?? ''}` : '';
    const options = Array.isArray(p.options) ? `, one of ${JSON.stringify(p.options)}` : '';
    return `  ${name}: ${String(p.type ?? 'value')}${p.default !== undefined ? `, default ${JSON.stringify(p.default)}` : ''}${range}${options}`;
  });
}

function scriptText(script: ScriptData, mine: boolean): string[]
{
  const params = paramLines(script);
  return [
    `${script.author}/${script.name}  (${standing(script)})`,
    script.description ? `Description: ${script.description.trim()}` : null,
    script.updated ? `Updated: ${day(script.updated)}` : null,
    script.published?.url ? `Configurator: ${script.published.url}` : null,
    `Editor: ${mine && !script.version ? links.editor(script.name ?? '') : links.editorOf(script.author ?? '', script.name ?? '', script.version)}`,
    params.length ? `Parameters set in the editor:\n${params.join('\n')}` : null,
    '',
    '```js',
    script.code ?? '',
    '```',
  ].filter((line): line is string => line !== null);
}

/** The script a name (and author, and version) points at, as this user may read it. */
export async function readScript(username: string, name: string, author?: string, version?: string): Promise<{ script: ScriptData; mine: boolean }>
{
  const owner = (author ?? username).trim().toLowerCase();
  const mine = owner === username;
  const wanted = storedVersion(version);
  if (mine && !wanted) return { script: await scriptStore.getFileByName(username, name), mine };

  const published = await scriptStore.getPublished(owner, name, wanted);
  const shared = published ? null : await scriptStore.getShared(owner, name, wanted);
  const found = published ?? (shared && scriptStore.canAccessShared(shared, username) ? shared : null);
  if (!found)
  {
    throw new ToolRefusal(mine
      ? `You have no released version ${version} of "${name}". list_my_scripts shows what there is.`
      : `No published or shared script "${owner}/${name}"${version ? ` in version ${version}` : ''} that this user may read. search_library finds what there is.`);
  }
  return { script: mine ? found : publicScript(found), mine };
}

const matches = (script: ScriptData, query: string): boolean =>
  [script.name, script.author, script.description, script.published?.title, script.published?.description, ...(script.tags ?? [])]
    .some((field) => (field ?? '').toLowerCase().includes(query));

export function registerScriptTools(server: McpServer, context: ToolContext): void
{
  const { principal } = context;
  const me = principal.username;

  server.registerTool('whoami', {
    title: 'Who is connected',
    description: 'The Archiyou account this connection acts for, and what it may do (read, save, publish).',
    inputSchema: z.object({}),
    annotations: READ_ONLY,
  }, () => answer(context, 'whoami', async () => say(
    `Connected to Archiyou as ${me}.`,
    `This connection may: ${principal.scopes.map((s) => ({ 'scripts:read': 'read', 'scripts:write': 'save scripts', 'scripts:publish': 'publish and share' }[s])).join(', ')}.`,
    `The user's scripts: ${links.browser()}`,
  )));

  server.registerTool('list_my_scripts', {
    title: 'My scripts',
    description: "The user's own scripts, newest first: name, whether a version is published, and a line of description.",
    inputSchema: z.object({ query: z.string().max(100).optional().describe('Only scripts whose name, description or tags contain this') }),
    annotations: READ_ONLY,
  }, ({ query }) => answer(context, 'list_my_scripts', async () =>
  {
    const q = query?.trim().toLowerCase();
    const scripts = (await scriptStore.listForUser(me)).filter((s) => !q || matches(s, q));
    const published = await scriptStore.listPublishedVersionsForAuthor(me);
    // newest first, so the first one seen per file is its newest
    const newest = published.reduce((seen, v) => (seen.has(v.fileId as string) ? seen : seen.set(v.fileId as string, v)), new Map<string, ScriptData>());
    if (scripts.length === 0) return say(q ? `No script of yours matches "${query}".` : 'No scripts yet. save_script makes the first.');
    return say(
      `${scripts.length} script(s) of ${me}:`,
      ...scripts.map((s) =>
      {
        const live = newest.get(s.fileId as string);
        return `  ${s.name}  —  ${live ? `published ${live.version}` : 'not published'}  —  updated ${day(s.updated)}${s.description ? `  —  ${firstLine(s.description)}` : ''}`;
      }),
      '',
      'get_script reads one.',
    );
  }));

  server.registerTool('get_script', {
    title: 'Read a script',
    description: "A script's code and details. Without an author: one of the user's own (the working copy, or a released version). With an author: a published or shared script from the library.",
    inputSchema: z.object({
      name: NAME.describe('The script name'),
      author: z.string().max(100).optional().describe("The author's handle; leave out for the user's own script"),
      version: z.string().max(40).optional().describe('A released version like "0.3"; leave out for the latest'),
    }),
    annotations: READ_ONLY,
  }, ({ name, author, version }) => answer(context, 'get_script', async () =>
  {
    const { script, mine } = await readScript(me, name.trim(), author, version);
    return say(...scriptText(script, mine));
  }));

  server.registerTool('search_library', {
    title: 'Search the library',
    description: 'Published configurators and shared scripts of all users: to find a model to start from, or a component to use. Gives author/name, a line of description and the link.',
    inputSchema: z.object({
      query: z.string().max(100).optional().describe('Words in the name, author, description or tags; leave out for the newest'),
      limit: z.number().int().min(1).max(50).optional().describe('How many at most (default 20)'),
    }),
    annotations: READ_ONLY,
  }, ({ query, limit }) => answer(context, 'search_library', async () =>
  {
    const q = query?.trim().toLowerCase();
    // What is listed for everyone: configurators published as public, and scripts shared with all.
    const listed = [
      ...(await scriptStore.listPublished()).filter((s) => s.published?.public === true),
      ...(await scriptStore.listSharedPublic()).filter((s) => !s.published),
    ];
    const found = listed
      .filter((s) => !q || matches(s, q))
      .sort((a, b) => (b.updated ?? '').localeCompare(a.updated ?? ''))
      .slice(0, limit ?? 20);
    if (found.length === 0) return say(q ? `Nothing in the library matches "${query}".` : 'The library is empty.');
    return say(
      ...found.map((s) =>
        `${s.author}/${s.name}:${s.version}  —  ${s.published ? `configurator ${s.published.url ?? ''}` : 'shared script'}`
        + `${(s.published?.description ?? s.description) ? `  —  ${firstLine(s.published?.description ?? s.description)}` : ''}`),
      '',
      'get_script with author and name reads the code.',
    );
  }));

  server.registerTool('save_script', {
    title: 'Save a script',
    description: [
      "Save a script to the user's Archiyou account: a new script, or a new version of one of theirs.",
      'The code is the whole script. Parameters belong in the code ($PARAMS.define, see modelling_guide).',
      'Nothing is run or checked here: give the user the editor link from the answer, where it runs.',
      'Saving does not publish; nobody else sees the script.',
    ].join(' '),
    inputSchema: z.object({
      name: NAME.regex(/^[^/:\s][^/:]*$/, 'no "/" or ":" in a name').describe('The script name, e.g. "bookshelf"'),
      code: z.string().min(1).max(500_000).describe('The complete script'),
      mode: z.enum(['create', 'update']).describe('"create" for a new script (refused when the name is taken), "update" for a new version of an existing one (refused when there is none)'),
      description: z.string().max(2000).optional().describe('What the script makes, in a sentence or two; on update, leave out to keep it'),
      tags: z.array(z.string().max(40)).max(20).optional().describe('On update, leave out to keep them'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, ({ name, code, mode, description, tags }) => answer(context, 'save_script', async () =>
  {
    needScope(principal, 'scripts:write');
    const clean = name.trim();
    const fileId = await scriptStore.resolveFileIdByName(me, clean);
    if (mode === 'create')
    {
      if (fileId) return refuse(`You already have a script named "${clean}". Use mode "update" to save a new version of it, or pick another name.`);
      const stored = await scriptStore.create(me, { name: clean, author: me, code, description, tags });
      return say(`Created "${stored.name}".`, `Open it in the editor to run it: ${links.editor(stored.name ?? clean)}`);
    }
    if (!fileId) return refuse(`You have no script named "${clean}". Use mode "create" to make it; list_my_scripts shows the names there are.`);
    const current = await scriptStore.getFile(me, fileId);
    if (current.code === code && (description ?? current.description) === current.description && (tags === undefined || JSON.stringify(tags) === JSON.stringify(current.tags ?? [])))
    {
      return say(`"${current.name}" already is exactly this; nothing was saved.`, `Editor: ${links.editor(current.name ?? clean)}`);
    }
    // Always a row of its own, never merged into the editor's last autosave: what a
    // connected app writes over is then one step back in the script's history.
    const stored = await scriptStore.saveVersion(me, fileId, {
      ...current,
      id: undefined,
      version: null,
      code,
      description: description ?? current.description,
      tags: tags ?? current.tags,
    }, { checkpoint: true });
    return say(
      `Saved a new version of "${stored.name}" (the one before is in its history).`,
      `Open it in the editor to run it: ${links.editor(stored.name ?? clean)}`,
    );
  }));
}
