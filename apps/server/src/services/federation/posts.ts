/**
 * posts — what the community actor posts (plans/COMMUNITY.md, M5): one Note per version of an
 * open design that appears on /community, with the design's card as its picture, the
 * description, the author, the tags as hashtags and the link to the design page. A later
 * version's Note answers the design's first one, so a design reads as one thread.
 *
 * Posting is a sweep, not a hook on publishing: every so often the open designs are compared
 * with what was posted (`ap_posts`), and a version not posted yet goes out once it has been
 * quiet for a few minutes. That leaves the browser time to upload its preview, which the card
 * shows, and nothing is lost when the server restarts in between.
 */

import type { Context } from '@fedify/fedify';
import { Create, Hashtag, Image, Note, PUBLIC_COLLECTION } from '@fedify/vocab';
import { asc, count, desc, eq } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';

import type { CommunityDesign } from '@archiyou/types';
import { uuid4 } from '@archiyou/core/src/utils';

import { config } from '../../config';
import { db } from '../../db/client';
import { apPosts, type ApPostRow } from '../../db/schema';
import { communityStore } from '../CommunityStore';
import { socialUrls } from '../SocialCard';

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[c] as string);

/** 'garden shed' → 'GardenShed': a tag as a hashtag can be written. */
export function hashtag(tag: string): string
{
  return tag.split(/\s+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('').replace(/[^\p{L}\p{N}_]/gu, '');
}

const frontend = (): string => config.frontendUrl.replace(/\/+$/, '');

function designUrl(design: CommunityDesign): URL
{
  return new URL(`${frontend()}/designs/${encodeURIComponent(design.author)}/${encodeURIComponent(design.name)}`);
}

function tagUrl(tag: string): URL
{
  return new URL(`${frontend()}/community?tag=${encodeURIComponent(tag)}`);
}

/** The design's card, as the server draws it for link previews. */
function cardUrl(design: CommunityDesign, version: string): URL
{
  const file = `${design.name}:${version}`;
  return new URL(socialUrls(`/configurators/${design.author}/${file}`, design.author, file).image);
}

/** The Note of one post. */
export function noteFor(ctx: Context<void>, post: ApPostRow, design: CommunityDesign): Note
{
  const handle = config.activitypub.handle;
  const link = designUrl(design);
  const title = escapeHtml(design.title);
  const author = escapeHtml(design.author);
  const tags = design.tags.map((t) => ({ tag: t, name: hashtag(t) })).filter((t) => t.name);

  const heading = post.firstPostId
    ? `<p>New version ${escapeHtml(post.version)} of <a href="${link.href}">${title}</a> by ${author}.</p>`
    : `<p><a href="${link.href}">${title}</a>, an open design by ${author}.</p>`;
  const content = [
    heading,
    design.description ? `<p>${escapeHtml(design.description).replace(/\n+/g, '<br>')}</p>` : '',
    `<p>Change it to your size and build it: <a href="${link.href}">${escapeHtml(link.href)}</a><br>`
      + 'Built it? Reply with photos, or ask the author something.</p>',
    tags.length
      ? `<p>${tags.map((t) => `<a href="${tagUrl(t.tag).href}" class="mention hashtag" rel="tag">#<span>${escapeHtml(t.name)}</span></a>`).join(' ')}</p>`
      : '',
  ].join('');

  return new Note({
    id: ctx.getObjectUri(Note, { id: post.id }),
    attribution: ctx.getActorUri(handle),
    to: PUBLIC_COLLECTION,
    cc: ctx.getFollowersUri(handle),
    content,
    url: link,
    published: Temporal.Instant.fromEpochMilliseconds(post.published.getTime()),
    replyTarget: post.firstPostId ? ctx.getObjectUri(Note, { id: post.firstPostId }) : null,
    attachments: [new Image({ url: cardUrl(design, post.version), mediaType: 'image/png', name: design.title })],
    tags: tags.map((t) => new Hashtag({ href: tagUrl(t.tag), name: `#${t.name}` })),
  });
}

/** The Create that put a post out. */
export function createFor(ctx: Context<void>, post: ApPostRow, design: CommunityDesign): Create
{
  const handle = config.activitypub.handle;
  const note = noteFor(ctx, post, design);
  return new Create({
    id: new URL(`${note.id!.href}#create`),
    actor: ctx.getActorUri(handle),
    object: note,
    to: PUBLIC_COLLECTION,
    cc: ctx.getFollowersUri(handle),
    published: note.published,
  });
}

export async function postById(id: string): Promise<ApPostRow | undefined>
{
  const [row] = await db.select().from(apPosts).where(eq(apPosts.id, id)).limit(1);
  return row;
}

/** The newest posts first, a page at a time, with their designs (posts of designs that are no
 *  longer open are left out). */
export async function postsPage(offset: number, limit: number): Promise<Array<{ post: ApPostRow; design: CommunityDesign }>>
{
  const rows = await db.select().from(apPosts).orderBy(desc(apPosts.published), asc(apPosts.id)).limit(limit).offset(offset);
  const designs = await Promise.all(rows.map((r) => communityStore.getDesignByFile(r.scriptFileId)));
  return rows.flatMap((post, i) => (designs[i] ? [{ post, design: designs[i] as CommunityDesign }] : []));
}

export async function countPosts(): Promise<number>
{
  const [res] = await db.select({ n: count() }).from(apPosts);
  return Number(res?.n ?? 0);
}

/** Put out the versions on /community that were not posted yet and have been quiet for
 *  `postDelayMs`. Returns what was posted. */
export async function postNewVersions(ctx: Context<void>, now = Date.now()): Promise<ApPostRow[]>
{
  const [designs, posted] = await Promise.all([
    communityStore.all(),
    db.select({ fileId: apPosts.scriptFileId, version: apPosts.version, id: apPosts.id, published: apPosts.published }).from(apPosts),
  ]);
  const done = new Set(posted.map((p) => `${p.fileId}@${p.version}`));
  const due = designs
    .filter((d) => !done.has(`${d.fileId}@${d.version}`))
    .filter((d) => Date.parse(d.updated) <= now - config.activitypub.postDelayMs)
    .sort((a, b) => a.updated.localeCompare(b.updated));

  // One by one, oldest first, so the outbox keeps their order
  return due.reduce(async (previous, design) =>
  {
    const list = await previous;
    const first = posted
      .filter((p) => p.fileId === design.fileId)
      .sort((a, b) => a.published.getTime() - b.published.getTime())[0];
    const [post] = await db.insert(apPosts).values({
      id: uuid4(),
      scriptFileId: design.fileId,
      scriptAuthor: design.author,
      scriptName: design.name,
      version: design.version,
      firstPostId: first?.id ?? null,
      published: new Date(),
    }).onConflictDoNothing().returning();
    if (!post) return list;
    await ctx.sendActivity({ identifier: config.activitypub.handle }, 'followers', createFor(ctx, post, design), { preferSharedInbox: true });
    return [...list, post];
  }, Promise.resolve([] as ApPostRow[]));
}
