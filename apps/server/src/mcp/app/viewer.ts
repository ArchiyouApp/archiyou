/**
 * mcp/app/viewer.ts — the model inside the conversation (plans/MCP_APP.md, stage B).
 *
 * `show_model` hands a script to a page the host shows in the chat: Archiyou's configurator
 * (apps/editor/src/apps/mcp-app), which runs it with the mesh kernel in the user's own browser,
 * so the user turns the model and changes its parameters there. Nothing runs on this server.
 * How a run went reaches the model through the page (updateModelContext), with the user's
 * next message; and after every run the page sends a sheet of views of the model, with what
 * the run said (`report_views`, the page's own tool), which the assistant takes in its own
 * turn with `look_at_model`: how it checks a model against a photo from the conversation.
 *
 * The user's own components ($component('./wall')) come with the script: the page holds no
 * login to fetch them. Other authors' shared ones it reads from the public library.
 *
 * The page itself is a small loader written here: where our files are, and the app's module
 * from this server. Everything else it loads, it loads from us too (routes/mcpApp.ts). Its
 * <base> is our server, so the root-relative addresses of shared code (/img/…, /api/…)
 * reach us and not the host's sandbox origin.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';

import { randomUUID } from 'node:crypto';

import { config } from '../../config';
import { scriptStore } from '../../services/ScriptStore';
import { answer, links, needScope, say, ToolRefusal, type ToolAnswer, type ToolContext } from '../answers';
import { readScript, storedVersion } from '../tools/scripts';
import type { ScriptData } from '@archiyou/core/src/execution/types';
import { collectComponentDependencies } from '@archiyou/core/src/runner/componentRefs';

import { viewerFiles } from './files';

export const VIEWER_URI = 'ui://archiyou/viewer.html';

/** Where the configurator's fonts and icons come from (the editor's index.html and icons.ts). */
const FONTS_CSS = 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&family=Outfit:wght@400;600;700&display=swap';
const THIRD_PARTY = { fonts: ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'], icons: ['https://cdn.jsdelivr.net'] };

/** What the page may load and fetch: our server, the fonts and the icon set. */
export function viewerCsp(): { connectDomains: string[]; resourceDomains: string[] }
{
  return {
    connectDomains: [config.ai.publicUrl, ...THIRD_PARTY.icons],
    resourceDomains: [config.ai.publicUrl, ...THIRD_PARTY.fonts, ...THIRD_PARTY.icons],
  };
}

const escapeAttribute = (value: string): string => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The loader page: our files' addresses, the app's module, and room for the model. */
export function viewerPage(): string
{
  const files = viewerFiles();
  const base = config.ai.publicUrl;
  // `<` written as an escape: the JSON sits in a <script>.
  const boot = JSON.stringify({ base, ...files }).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Archiyou</title>
${files ? `<base href="${escapeAttribute(`${base}/`)}">` : ''}
<link rel="stylesheet" href="${escapeAttribute(FONTS_CSS)}">
<style>
  html, body { margin: 0; background: transparent; font-family: 'Plus Jakarta Sans', system-ui, sans-serif; }
  #archiyou-frame { position: relative; height: 560px; border-radius: 8px; overflow: hidden; }
  #archiyou-frame > page-configurator { height: 100%; }
  .archiyou-loading, .archiyou-failed { margin: 0; padding: 24px; color: #777; font-size: 14px; }
  .archiyou-failed { color: #c62828; }
  mcp-app-bar { padding: 0 4px; }
</style>
</head>
<body>
<div id="archiyou-frame"><p class="archiyou-loading">${files ? 'Loading Archiyou…' : 'Archiyou is not set up to show models here yet.'}</p></div>
<mcp-app-bar></mcp-app-bar>
${files ? `<script>window.__ARCHIYOU_MCP_APP__ = ${boot}; window.__ARCHIYOU_API__ = ${JSON.stringify(`${base}/api`).replace(/</g, '\\u003c')};</script>
<script type="module" src="${escapeAttribute(`${base}${files.module}`)}"></script>` : ''}
</body>
</html>
`;
}

/** A name for code the assistant wrote, from its title: what it is saved under from the page. */
function nameFrom(title: string | undefined): string
{
  const name = (title ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return name || 'model';
}

const VALUE = z.union([z.string().max(10_000), z.number(), z.boolean()]);

/** How much of the user's own components goes along with a script, at most. */
const COMPONENT_LIMITS = { scripts: 40, codeChars: 1_500_000 };

/** The user's own scripts a script uses as components, directly or through others, as the
 *  page needs them: what the Runner links in (componentScripts), and the names found nowhere. */
async function ownComponents(me: string, script: { name?: string; code?: string }): Promise<{ scripts: Array<Partial<ScriptData>>; missing: string[]; dropped: number }>
{
  if (!/\$component\s*\(/.test(script.code ?? '')) return { scripts: [], missing: [], dropped: 0 };
  const workspace = await scriptStore.listForUser(me);
  const { found, missing } = collectComponentDependencies({ name: script.name, code: script.code, author: me }, workspace);
  const slim = found.map(({ id, fileId, name, author, code, params, version }) => ({ id, fileId, name, author, code, params, version }));
  const kept = slim.reduce<{ list: typeof slim; chars: number }>((acc, s) =>
  {
    const chars = acc.chars + (s.code?.length ?? 0);
    return acc.list.length < COMPONENT_LIMITS.scripts && chars <= COMPONENT_LIMITS.codeChars ? { list: [...acc.list, s], chars } : acc;
  }, { list: [], chars: 0 }).list;
  return { scripts: kept, missing, dropped: slim.length - kept.length };
}

//// THE VIEWS THE PAGE SENDS ////

interface Report
{
  received: Date;
  summary: string;
  values: Record<string, unknown>;
  /** The sheet of views as a PNG in base64; none when the run failed or drew nothing. */
  image?: string;
  /** What each view on the sheet is, left to right and then down. */
  views?: string[];
}

interface Shown
{
  id: string;
  label: string;
  shown: Date;
  report?: Report;
  /** Who waits for the next report (look_at_model). */
  waiting: Set<() => void>;
}

/** Per user, the models shown lately, newest first. In memory: a view is for the turn at hand. */
const shownModels = new Map<string, Shown[]>();
const KEEP_SHOWN = 10;
const MAX_IMAGE_CHARS = 3_000_000;

function remember(user: string, shown: Shown): void
{
  shownModels.set(user, [shown, ...(shownModels.get(user) ?? [])].slice(0, KEEP_SHOWN));
}

function findShown(user: string, id?: string): Shown | undefined
{
  const list = shownModels.get(user) ?? [];
  return id ? list.find((s) => s.id === id) : list[0];
}

/** The report of a shown model, waiting for it when the page has not sent one yet. */
async function reportOf(shown: Shown, waitMs: number): Promise<Report | undefined>
{
  if (shown.report) return shown.report;
  await new Promise<void>((resolve) =>
  {
    const done = (): void => { clearTimeout(timer); shown.waiting.delete(done); resolve(); };
    const timer = setTimeout(done, waitMs);
    shown.waiting.add(done);
  });
  return shown.report;
}

export function registerViewer(server: McpServer, context: ToolContext): void
{
  const { principal } = context;
  const me = principal.username;

  registerAppResource(server, 'Archiyou model', VIEWER_URI, {
    description: 'An Archiyou script as a 3D model with its parameters, run in the browser.',
    mimeType: RESOURCE_MIME_TYPE,
  }, async () => ({
    contents: [{ uri: VIEWER_URI, mimeType: RESOURCE_MIME_TYPE, text: viewerPage(), _meta: { ui: { csp: viewerCsp(), prefersBorder: false } } }],
  }));

  registerAppTool(server, 'show_model', {
    title: 'Show a model',
    description: [
      'Shows an Archiyou script as an interactive 3D model in the chat, with its parameters as controls: the user turns it and changes values there.',
      'Give either a saved script (name; author for one from the library; version for a released one) or code you wrote (code, and a short title).',
      'It runs in the user\'s browser. To see the result yourself (views of the model, or the line where it failed), call look_at_model next.',
      'Use it after writing or changing a script, so the user sees the result. In an app without pages (Claude Code) nothing is shown: give the link instead.',
    ].join(' '),
    inputSchema: z.object({
      name: z.string().min(1).max(100).optional().describe('A saved script: its name'),
      author: z.string().max(100).optional().describe("The author's handle; leave out for the user's own script"),
      version: z.string().max(40).optional().describe('A released version like "0.3"; leave out for the latest'),
      code: z.string().min(1).max(90_000).optional().describe('Code to show instead of a saved script: the complete script'),
      title: z.string().max(100).optional().describe('With code: what it is, e.g. "Garden shed"'),
      values: z.record(z.string(), VALUE).optional().describe('Parameter values to open on, by parameter name, e.g. { "WIDTH": 1200 }'),
      views: z.string().max(200).optional().describe('The views look_at_model gets, as the command line takes them: "iso,front,right,top" (default), "around" (eight directions 30° up, to find the one a photo was taken from), or cam:x,y,z (from the model towards the camera, z up), e.g. "iso,cam:-1,-0.4,0.3"'),
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    _meta: { ui: { resourceUri: VIEWER_URI } },
  }, ({ name, author, version, code, title, values, views }) => answer(context, 'show_model', async () =>
  {
    needScope(principal, 'scripts:read');
    if ((name ? 1 : 0) + (code ? 1 : 0) !== 1) throw new ToolRefusal('Give either name (a saved script) or code (a script you wrote), not both and not neither.');

    let script: ScriptData;
    let label: string;
    let editorUrl: string | null;
    let own: boolean;
    if (name)
    {
      const found = await readScript(me, name.trim(), author, version);
      script = found.script;
      own = found.mine;
      const shownVersion = storedVersion(version) ?? null;
      label = found.mine && !shownVersion ? `${me}/${script.name} (working copy)` : `${script.author}/${script.name}:${script.version}`;
      editorUrl = found.mine && !shownVersion ? links.editor(script.name) : links.editorOf(script.author ?? me, script.name, script.version);
    }
    else
    {
      const scriptName = nameFrom(title);
      script = { name: scriptName, author: me, code: code as string, params: {}, ...(title ? { description: title } : {}) } as unknown as ScriptData;
      label = title ? `"${title}" (not saved)` : 'the script (not saved)';
      editorUrl = null;
      own = true;
    }

    // Another author's script uses their components: shared ones, which the page reads itself
    const components = own ? await ownComponents(me, script) : { scripts: [], missing: [], dropped: 0 };
    const shown: Shown = { id: randomUUID(), label, shown: new Date(), waiting: new Set() };
    remember(me, shown);

    const canSave = !name && principal.scopes.includes('scripts:write');
    return {
      ...say(
        `Showing ${label} in the chat, run in the user's browser.`,
        editorUrl ? `In Archiyou: ${editorUrl}` : (canSave ? 'The user can save it from the page, or you can with save_script.' : null),
        components.scripts.length > 0 ? `With ${components.scripts.length} of the user's scripts as its components: ${components.scripts.map((c) => c.name).join(', ')}.` : null,
        components.missing.length > 0 ? `Not among the user's scripts, so $component() fails on: ${components.missing.join(', ')}.` : null,
        components.dropped > 0 ? `${components.dropped} more components were left out (too many or too large): the run may fail on them.` : null,
        'Call look_at_model to see it (views of the model, or the line where it failed).',
        'If no model appears (an app without pages, like Claude Code), say so and give the link, or save the script first.',
      ),
      structuredContent: {
        script, values: values ?? {}, editorUrl, label, canSave,
        shownId: shown.id, views: views ?? null, componentScripts: components.scripts,
      },
    };
  }));

  registerAppTool(server, 'report_views', {
    title: 'Views of the model (from the page)',
    description: 'Called by the model page after every run: what the run said, and a sheet of views of the model.',
    inputSchema: z.object({
      shownId: z.string().uuid(),
      summary: z.string().max(8000),
      values: z.record(z.string(), z.unknown()),
      image: z.string().max(MAX_IMAGE_CHARS).regex(/^[A-Za-z0-9+/=]+$/).optional(),
      views: z.array(z.string().max(40)).max(8).optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { visibility: ['app'] } },
  }, ({ shownId, summary, values, image, views }) => answer(context, 'report_views', async () =>
  {
    needScope(principal, 'scripts:read');
    const shown = findShown(me, shownId);
    if (!shown) throw new ToolRefusal('That model is no longer shown here.');
    // Kept small: what a page says about one run, not whatever it chooses to send
    const small = JSON.stringify(values).length <= 8000;
    shown.report = { received: new Date(), summary, values: small ? values : {}, ...(image ? { image, views } : {}) };
    [...shown.waiting].forEach((wake) => wake());
    return say('Received.');
  }));

  server.registerTool('look_at_model', {
    title: 'Look at the model',
    description: [
      'After show_model: how the model came out in the user\'s browser, as a sheet of views (the ones show_model asked for), with the run\'s result, or the line where it failed.',
      'Use it to check a model against what was asked: compare the views with a photo or sketch in the conversation, fix the script, show it again, look again.',
      'It waits up to wait_seconds for the page; it also shows what the user set with the controls since.',
    ].join(' '),
    inputSchema: z.object({
      shownId: z.string().uuid().optional().describe('The model to look at, from show_model\'s result; leave out for the last one shown'),
      wait_seconds: z.number().int().min(0).max(50).optional().describe('How long to wait for the page (default 30)'),
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, ({ shownId, wait_seconds }) => answer(context, 'look_at_model', async (): Promise<ToolAnswer> =>
  {
    needScope(principal, 'scripts:read');
    const shown = findShown(me, shownId);
    if (!shown) throw new ToolRefusal(shownId ? 'No such model shown lately (shown models are kept for a while only): show it again.' : 'Nothing has been shown yet: call show_model first.');
    const report = await reportOf(shown, (wait_seconds ?? 30) * 1000);
    if (!report)
    {
      return say(
        `The page has not reported on ${shown.label} yet.`,
        'It may still be loading (the first time takes longer), not be on screen, or this app may not show pages (Claude Code).',
        'Call look_at_model again in a moment, or ask the user what they see.',
      );
    }
    const values = Object.entries(report.values).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(', ');
    const text = say(
      report.summary,
      values ? `Values: ${values}.` : null,
      report.image
        ? `The views follow on one sheet, left to right and then down: ${(report.views ?? []).join(', ') || 'as asked'}. Z is up; front looks from -y, right from +x; the angles of "around" go from the front towards the right, 30° up.`
        : 'There is no picture: the run failed, or it drew nothing.',
    );
    return { content: [...text.content, ...(report.image ? [{ type: 'image' as const, data: report.image, mimeType: 'image/png' }] : [])] };
  }));
}
