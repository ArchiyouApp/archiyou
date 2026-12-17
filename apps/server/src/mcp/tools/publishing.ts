/**
 * mcp/tools/publishing.ts — putting a script in front of other people, as the editor's
 * Publish and Share dialogs do: publish a version as a configurator, share a script, edit
 * or take down what is published, and see what a link to it looks like when it is posted.
 *
 * The writes go through services/Publishing.ts, the same code the editor's routes use, so a
 * version published from here has its address, its translations and its components like any
 * other. Two things only a browser can do stay with the browser, and the answers say so:
 *
 *   - Running the script. Nothing here runs code, so a publish is not preceded by the test
 *     run the dialog does. The assistant is told to have it run first, and the user gets the
 *     link to look.
 *   - Drawing the model. The preview picture and the picture on the social card are drawn in
 *     the author's browser; the app adds them the next time the author opens their scripts.
 *     Until then the card carries the title and description alone.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod';

import { Script } from '@archiyou/core/src/Script';
import type { ScriptData } from '@archiyou/core/src/execution/types';
import { decodeParamValues, encodeParamValues } from '@archiyou/core/src/execution/ScriptParam';
import { CC_LICENCES, DEFAULT_PUBLISH_FULFILLMENTS, DEFAULT_PUBLISH_LICENCE } from '@archiyou/core/src/ScriptSchema';

import { configuratorUrl } from '../../routes/scriptUrl';
import { cardPictures } from '../../services/CardPictures';
import { publishFile, releaseVersion, shareComponentsOf, shareFile, updatePublished, type ComponentShare } from '../../services/Publishing';
import { publicScript, scriptStore } from '../../services/ScriptStore';
import { cardContent, renderCard, socialUrls } from '../../services/SocialCard';
import { userService } from '../../services/UserService';
import { answer, firstLine, links, needScope, needVerified, refuse, say, ToolRefusal, type ToolContext } from '../answers';

import { storedVersion } from './scripts';

const NAME = z.string().min(1).max(100);
const LICENCE = z.enum(CC_LICENCES);
const READ_ONLY = { readOnlyHint: true, openWorldHint: false };
/** Seen by people outside the account. */
const OUTWARD = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

const PICTURES_NOTE = (name: string) =>
  `Its pictures (the preview, and the picture on the card shown when the link is posted) are drawn in the user's browser: `
  + `they are added when the user next opens their scripts in Archiyou (${links.browser()}). Until then the card shows title and description. `
  + `Nothing was test-run here: ask the user to open the link and check "${name}" works.`;

function componentLines(components: ComponentShare[]): string[]
{
  const shared = components.filter((c) => c.action === 'shared');
  return shared.length
    ? [`Shared so the configurator can read them: ${shared.map((c) => `${c.name} ${c.version ?? ''}`.trim()).join(', ')}.`]
    : [];
}

/** One of the user's published versions, by name and version. */
async function publishedVersion(username: string, name: string, version: string | undefined): Promise<ScriptData>
{
  const wanted = storedVersion(version);
  const versions = (await scriptStore.listPublishedVersionsForAuthor(username)).filter((v) => v.name === name.trim().toLowerCase());
  // newest first
  const found = wanted ? versions.find((v) => storedVersion(v.version ?? undefined) === wanted) : versions[0];
  if (!found)
  {
    throw new ToolRefusal(`You have no published configurator "${name}"${version ? ` in version ${version}` : ''}. list_my_configurators shows what is published.`);
  }
  return found;
}

/** A published configurator this user may see: their own, or anyone's by author. */
async function readPublished(username: string, name: string, author: string | undefined, version: string | undefined): Promise<ScriptData>
{
  const owner = (author ?? username).trim().toLowerCase();
  const found = await scriptStore.getPublished(owner, name.trim(), storedVersion(version));
  if (!found) throw new ToolRefusal(`No published configurator "${owner}/${name}"${version ? ` in version ${version}` : ''}.`);
  return owner === username ? found : publicScript(found);
}

/** The query string that opens a configurator on the given values, and those values as read back. */
function linkQuery(data: ScriptData, values: Record<string, string | number | boolean> | undefined, lang: string | undefined):
  { query: string; set: Record<string, unknown> }
{
  const script = Script.fromData(data);
  const params = script ? Object.values(script.params).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)) : [];
  const byName = new Map(params.map((p) => [p.name.toUpperCase(), p.name]));
  const given = Object.entries(values ?? {});
  const unknown = given.filter(([name]) => !byName.has(name.toUpperCase())).map(([name]) => name);
  if (unknown.length)
  {
    throw new ToolRefusal(params.length
      ? `Not a parameter of this configurator: ${unknown.join(', ')}. It has: ${params.map((p) => p.name).join(', ')}.`
      : 'This version lists no parameters (parameters a script declares in its code are known once it has been published from the editor), so a link cannot set values yet.');
  }
  const named = Object.fromEntries(given.map(([name, value]) => [byName.get(name.toUpperCase()) as string, value]));
  const query = encodeParamValues(lang ? `lang=${encodeURIComponent(lang)}` : '', params, named);
  return { query, set: decodeParamValues(query, params) };
}

/** The page and its card image for a published version, with a query string. */
function urlsOf(data: ScriptData, query: string): { page: string; image: string }
{
  const author = data.author ?? '';
  const path = new URL(configuratorUrl(author, data.name ?? '', data.version ?? '')).pathname;
  return socialUrls(`${path}${query ? `?${query}` : ''}`, author, `${data.name}:${data.version}`);
}

const PARAM_VALUES = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional()
  .describe('Parameter values the link opens on, by parameter name, e.g. {"WIDTH": 3000}');

export function registerPublishingTools(server: McpServer, context: ToolContext): void
{
  const { principal, fastify } = context;
  const me = principal.username;

  server.registerTool('publish_script', {
    title: 'Publish as configurator',
    description: [
      "Publish one of the user's scripts as a configurator: a public page where anyone with the link sets its parameters and downloads the result.",
      'This makes the script and its code visible to others, so only on an explicit request of the user, and after the script was run without errors (in the editor, or with the Archiyou command line).',
      'Ask the user whether it should be listed in the public library (`listed`); the title and description are what people see when the link is shared.',
      'A new version is made each time; the versions before stay online.',
    ].join(' '),
    inputSchema: z.object({
      name: NAME.describe("The user's script to publish (its saved working copy)"),
      listed: z.boolean().describe('true: also shown in the public library of configurators. false: only reachable by its link.'),
      title: z.string().max(120).optional().describe("Shown on the page and on the link's card; default: the script name"),
      description: z.string().max(2000).optional().describe("What it is and what one can do with it; default: the script's description"),
      version: z.string().max(20).optional().describe('Like "0.3"; leave out for the next free one'),
      licence: LICENCE.optional().describe(`Default: as the version before, else ${DEFAULT_PUBLISH_LICENCE}`),
    }),
    annotations: OUTWARD,
  }, ({ name, listed, title, description, version, licence }) => answer(context, 'publish_script', async () =>
  {
    needScope(principal, 'scripts:publish');
    await needVerified(principal);
    const file = await scriptStore.getFileByName(me, name.trim());
    const fileId = file.fileId as string;
    const release = await releaseVersion(me, fileId, version);
    // What the version before was published with stays, unless said otherwise now.
    const before = (await scriptStore.listPublishedVersionsForAuthor(me)).find((v) => v.fileId === fileId)?.published;
    const chosenLicence = licence ?? before?.licence ?? DEFAULT_PUBLISH_LICENCE;

    // Components first: published before they are readable, the configurator would be broken.
    const components = await shareComponentsOf(fastify, me, file, chosenLicence);
    const missing = components.filter((c) => c.action === 'not-found').map((c) => c.name);
    if (missing.length)
    {
      return refuse(`Not published: the script uses component(s) that are not among the user's scripts: ${missing.join(', ')}. Save them first, or fix the $component() reference.`);
    }

    const stored = await publishFile(fastify, me, fileId, {
      ...file,
      id: undefined,
      version: release,
      published: {
        title: title?.trim() || file.name || undefined,
        description: (description ?? file.description)?.trim() || undefined,
        public: listed,
        licence: chosenLicence,
        fulfillments: before?.fulfillments ?? DEFAULT_PUBLISH_FULFILLMENTS,
      },
    } as ScriptData);

    return say(
      `Published ${me}/${stored.name} as version ${stored.version}.`,
      `Configurator: ${stored.published?.url}`,
      listed ? 'It is listed in the public library.' : 'It is not listed in the public library; anyone with the link can use it.',
      `Licence ${chosenLicence}; downloads offered: ${(stored.published?.fulfillments ?? []).map((f) => f.name).join(', ') || 'none'} (the user changes these in the editor's Publish dialog).`,
      ...componentLines(components),
      PICTURES_NOTE(stored.name ?? name),
      'preview_social_card shows what the link looks like when it is posted.',
    );
  }));

  server.registerTool('share_script', {
    title: 'Share a script',
    description: [
      "Share one of the user's scripts as a script: others can open its code in the editor, copy it, and use it as a component. It gets no configurator page.",
      'Only on an explicit request of the user. With `only_users` it is readable by those users alone; without, by everyone.',
    ].join(' '),
    inputSchema: z.object({
      name: NAME.describe("The user's script to share (its saved working copy)"),
      only_users: z.array(z.string().max(100)).max(50).optional().describe('Handles of the users who may read it; leave out to share with everyone'),
      version: z.string().max(20).optional().describe('Like "0.3"; leave out for the next free one'),
      licence: LICENCE.optional().describe(`Default ${DEFAULT_PUBLISH_LICENCE}`),
    }),
    annotations: OUTWARD,
  }, ({ name, only_users, version, licence }) => answer(context, 'share_script', async () =>
  {
    needScope(principal, 'scripts:publish');
    await needVerified(principal);
    const handles = [...new Set((only_users ?? []).map((u) => u.trim().toLowerCase()).filter(Boolean))];
    const known = await Promise.all(handles.map((handle) => userService.findByUsername(handle)));
    const unknown = handles.filter((_, i) => !known[i]);
    if (unknown.length) return refuse(`Not shared: no such user(s): ${unknown.join(', ')}.`);

    const file = await scriptStore.getFileByName(me, name.trim());
    const fileId = file.fileId as string;
    const stored = await shareFile(fastify, me, fileId, {
      ...file,
      id: undefined,
      version: await releaseVersion(me, fileId, version),
      shared: {
        created: new Date().toISOString(),
        licence: licence ?? DEFAULT_PUBLISH_LICENCE,
        ...(handles.length ? { onlyUsers: handles } : {}),
      },
    });
    return say(
      `Shared ${me}/${stored.name} as version ${stored.version}, ${handles.length ? `with ${handles.join(', ')}` : 'with everyone'}.`,
      `Link: ${links.editorOf(me, stored.name ?? name, stored.version)}`,
    );
  }));

  server.registerTool('list_my_configurators', {
    title: 'My configurators',
    description: "Every published version of the user's scripts: its link, whether it is listed in the public library, and whether it has its pictures yet.",
    inputSchema: z.object({}),
    annotations: READ_ONLY,
  }, () => answer(context, 'list_my_configurators', async () =>
  {
    const versions = await scriptStore.listPublishedVersionsForAuthor(me);
    if (versions.length === 0) return say('Nothing is published yet.');
    const pictured = new Set(await cardPictures.versionsOf(me));
    return say(
      ...versions.map((v) =>
        `${v.name}:${v.version}  —  ${v.published?.public ? 'listed' : 'by link only'}  —  ${pictured.has(v.id as string) ? 'card picture' : (v.thumbnail ? 'preview picture' : 'no picture yet')}`
        + `  —  ${v.published?.url ?? ''}${v.published?.title && v.published.title !== v.name ? `  —  ${firstLine(v.published.title, 60)}` : ''}`),
    );
  }));

  server.registerTool('update_configurator', {
    title: 'Edit a published configurator',
    description: 'Change what a published version says or where it shows: its title, description, licence, and whether it is listed in the public library. The version and its code stay as they are; for new code, publish a new version.',
    inputSchema: z.object({
      name: NAME,
      version: z.string().max(20).optional().describe('Leave out for the newest published version'),
      title: z.string().max(120).optional(),
      description: z.string().max(2000).optional(),
      listed: z.boolean().optional(),
      licence: LICENCE.optional(),
    }),
    annotations: { ...OUTWARD, idempotentHint: true },
  }, ({ name, version, title, description, listed, licence }) => answer(context, 'update_configurator', async () =>
  {
    needScope(principal, 'scripts:publish');
    await needVerified(principal);
    const current = await publishedVersion(me, name, version);
    const stored = await updatePublished(me, current.id as string, {
      name: current.name,
      version: current.version,
      published: {
        ...current.published,
        ...(title !== undefined ? { title: title.trim() || undefined } : {}),
        ...(description !== undefined ? { description: description.trim() || undefined } : {}),
        ...(listed !== undefined ? { public: listed } : {}),
        ...(licence !== undefined ? { licence } : {}),
      },
    } as ScriptData);
    return say(
      `Updated ${me}/${stored.name}:${stored.version}.`,
      `Title: ${stored.published?.title ?? stored.name}`,
      stored.published?.description ? `Description: ${stored.published.description}` : null,
      stored.published?.public ? 'Listed in the public library.' : 'Not listed; reachable by its link.',
      `Configurator: ${stored.published?.url}`,
      'Sites that already showed the link may keep their old card for a while.',
    );
  }));

  server.registerTool('unpublish_configurator', {
    title: 'Take a configurator offline',
    description: "Take one published version offline: its link stops working for everyone. The script and its history stay in the user's account, and it can be published again as a new version. Only on an explicit request of the user, naming the version.",
    inputSchema: z.object({
      name: NAME,
      version: z.string().max(20).describe('The published version to take offline, like "0.3"'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  }, ({ name, version }) => answer(context, 'unpublish_configurator', async () =>
  {
    needScope(principal, 'scripts:publish');
    const current = await publishedVersion(me, name, version);
    await scriptStore.unpublishVersion(me, current.id as string);
    return say(`${me}/${current.name}:${current.version} is offline. Other published versions of it are untouched; list_my_configurators shows them.`);
  }));

  server.registerTool('configurator_link', {
    title: 'Link to a configurator',
    description: 'The link to a published configurator, opened on parameter values of your choice (a width, a colour): for the user to post or send. Without values: the plain link.',
    inputSchema: z.object({
      name: NAME,
      author: z.string().max(100).optional().describe("Leave out for the user's own"),
      version: z.string().max(20).optional().describe('Leave out for the newest'),
      values: PARAM_VALUES,
      lang: z.string().max(10).optional().describe('Open it in this language, e.g. "nl"'),
    }),
    annotations: READ_ONLY,
  }, ({ name, author, version, values, lang }) => answer(context, 'configurator_link', async () =>
  {
    const data = await readPublished(me, name, author, version);
    const { query, set } = linkQuery(data, values, lang);
    const { page } = urlsOf(data, query);
    const shown = Object.entries(set).filter(([key]) => values && Object.keys(values).some((k) => k.toUpperCase() === key.toUpperCase()));
    return say(page, shown.length ? `Opens on: ${shown.map(([key, value]) => `${key} = ${JSON.stringify(value)}`).join(', ')}` : null);
  }));

  server.registerTool('preview_social_card', {
    title: 'Preview the social card',
    description: 'What a link to a published configurator looks like when it is posted (chat apps, LinkedIn, X): the card picture, and the title and description that go with it. Use it to check a publish, or after changing title or description.',
    inputSchema: z.object({
      name: NAME,
      author: z.string().max(100).optional().describe("Leave out for the user's own"),
      version: z.string().max(20).optional().describe('Leave out for the newest'),
      values: PARAM_VALUES,
      lang: z.string().max(10).optional().describe('The language of the card, e.g. "nl"'),
    }),
    annotations: READ_ONLY,
  }, ({ name, author, version, values, lang }) => answer(context, 'preview_social_card', async () =>
  {
    const data = await readPublished(me, name, author, version);
    const { query } = linkQuery(data, values, lang);
    const content = cardContent(data, query);
    const urls = urlsOf(data, query);
    const png = await renderCard(data, content);
    const pictured = (await cardPictures.versionsOf(data.author ?? me)).includes(data.id as string) || !!data.thumbnail;
    return {
      content: [
        { type: 'image' as const, data: png.toString('base64'), mimeType: 'image/png' },
        {
          type: 'text' as const,
          text: [
            `Title: ${content.title}`,
            `Description: ${content.description || '(none)'}`,
            content.chips.length ? `Values shown: ${content.chips.map((c) => `${c.label} ${c.value}`).join(', ')}` : null,
            `Link: ${urls.page}`,
            `Card image: ${urls.image}`,
            pictured ? null : `No picture of the model yet: it is drawn in the author's browser and added when they next open their scripts in Archiyou (${links.browser()}).`,
          ].filter((line): line is string => line !== null).join('\n'),
        },
      ],
    };
  }));
}
