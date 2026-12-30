/**
 * inbox — what the community actor does with replies from the fediverse (plans/COMMUNITY.md,
 * M5): a reply to one of its posts becomes talk on that design, at once, like the rest; one
 * with photos becomes a build. A reply to such a reply joins its thread. A post that only
 * mentions the actor counts when it links to an open design. Deleting the post on its own
 * server deletes it here.
 *
 * Photos are copied: fetched once (public addresses only, at most a few MB, a few redirects),
 * re-encoded like any build's, and served from here. The sender's server is not asked again.
 */

import type { Context } from '@fedify/fedify';
import { Document, Image, Note } from '@fedify/vocab';
import { validatePublicUrl } from '@fedify/vocab-runtime';
import { eq } from 'drizzle-orm';

import { CONTRIBUTION_MAX_PHOTOS, type CommunityDesign } from '@archiyou/types';

import { config } from '../../config';
import { db } from '../../db/client';
import { apPosts, type ContributionRow } from '../../db/schema';
import { communityStore } from '../CommunityStore';
import { contributionNotifier } from '../ContributionNotifier';
import { contributionPhotoStore, encodePhoto } from '../ContributionPhotoStore';
import { contributionStore } from '../ContributionStore';

const PHOTO_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;

export interface InboxOptions
{
  /** Tests only: fetch photos from the local test server. */
  allowPrivateAddress?: boolean;
}

/** The text of a post's HTML: paragraphs and line breaks kept, tags and entities gone, the
 *  mentions it starts with ("@community@archiyou.com …") left out. */
export function htmlToText(html: string): string
{
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ' };
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, code: string) =>
    {
      if (code[0] !== '#') return entities[code.toLowerCase()] ?? whole;
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    })
    .replace(/^(\s*@[\w.-]+(@[\w.-]+)?)+\s*/, '')
    .trim();
}

/** Read a body, refusing it once it passes `max` bytes. */
async function readLimited(response: Response, max: number): Promise<Buffer | null>
{
  if (Number(response.headers.get('content-length') ?? 0) > max) return null;
  const reader = response.body?.getReader();
  if (!reader) return null;
  const read = async (chunks: Uint8Array[], total: number): Promise<Buffer | null> =>
  {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    if (total + value.length > max)
    {
      await reader.cancel();
      return null;
    }
    return read([...chunks, value], total + value.length);
  };
  return read([], 0);
}

/** A photo from someone else's server: only from public addresses, checked again at every
 *  redirect; null when it is not there, too big or not an image. */
export async function fetchRemotePhoto(url: URL, options: InboxOptions = {}, hops = 0): Promise<Buffer | null>
{
  if (hops > MAX_REDIRECTS) return null;
  if (!options.allowPrivateAddress)
  {
    if (url.protocol !== 'https:') return null;
    await validatePublicUrl(url.href);
  }
  const response = await fetch(url, {
    redirect: 'manual',
    headers: { accept: 'image/*' },
    signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS),
  });
  if (response.status >= 300 && response.status < 400)
  {
    const next = response.headers.get('location');
    return next ? fetchRemotePhoto(new URL(next, url), options, hops + 1) : null;
  }
  if (!response.ok || !(response.headers.get('content-type') ?? '').startsWith('image/')) return null;
  return readLimited(response, config.activitypub.maxRemotePhotoBytes);
}

/** Everything an async iterable gives. */
async function collect<T>(items: AsyncIterable<T>): Promise<T[]>
{
  const all: T[] = [];
  for await (const item of items) all.push(item);
  return all;
}

/** The images a post carries, at most as many as a build takes. */
function imageUrls(attachments: unknown[]): URL[]
{
  return attachments
    .filter((a): a is Document => a instanceof Document || a instanceof Image)
    .filter((a) => (a.mediaType ?? '').startsWith('image/') || a instanceof Image)
    .flatMap((a) => (a.url instanceof URL ? [a.url] : a.url?.href ? [a.url.href] : []))
    .slice(0, CONTRIBUTION_MAX_PHOTOS);
}

/** The open design a link in the post points at: `{frontend}/designs/{author}/{name}`. */
async function linkedDesign(text: string): Promise<CommunityDesign | null>
{
  const origin = new URL(config.frontendUrl).origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`${origin}/designs/([^/\\s"'<>?#]+)/([^/\\s"'<>?#]+)`).exec(text);
  return match ? communityStore.getDesign(decodeURIComponent(match[1]), decodeURIComponent(match[2])) : null;
}

/** Where a post belongs: the design, and the thread when it answers a reply from here. */
async function placeOf(ctx: Context<void>, note: Note, html: string):
  Promise<{ design: CommunityDesign; parent: ContributionRow | null } | null>
{
  const target = note.replyTargetId;
  const parsed = target ? ctx.parseUri(target) : null;
  if (parsed?.type === 'object' && parsed.class === Note)
  {
    const [post] = await db.select().from(apPosts).where(eq(apPosts.id, parsed.values.id ?? '')).limit(1);
    const design = post ? await communityStore.getDesignByFile(post.scriptFileId) : null;
    return design ? { design, parent: null } : null;
  }
  if (target)
  {
    // A reply to a fediverse reply that is talk here: the same thread
    const parent = await contributionStore.byRemoteUri(target.href);
    const thread = parent?.parentId ? await contributionStore.row(parent.parentId) : parent;
    const design = thread ? await communityStore.getDesignByFile(thread.scriptFileId) : null;
    return thread && design && thread.kind === 'talk' && thread.status === 'shown' ? { design, parent: thread } : null;
  }
  const design = await linkedDesign(html);
  return design ? { design, parent: null } : null;
}

/** A post from the fediverse that answers the community, as a contribution. */
export async function takeNote(ctx: Context<void>, note: Note, actorId: URL | null, options: InboxOptions = {}): Promise<ContributionRow | null>
{
  if (!note.id || !actorId || note.attributionId?.href !== actorId.href) return null;
  if (note.id.origin !== actorId.origin) return null;
  if (await contributionStore.byRemoteUri(note.id.href)) return null;

  const html = note.content?.toString() ?? '';
  const place = await placeOf(ctx, note, html);
  if (!place) return null;
  const { design, parent } = place;
  if (await contributionStore.countToday(design.fileId) >= config.contributions.perDesignPerDay) return null;

  const text = htmlToText(html);
  const photos = parent ? [] : imageUrls(await collect(note.getAttachments(ctx)));
  if (!text && photos.length === 0) return null;

  const actor = await note.getAttribution(ctx);
  const handle = actor?.preferredUsername ? `@${actor.preferredUsername}@${actorId.host}` : actorId.host;
  const name = (actor?.name?.toString().trim() || handle).slice(0, 80);

  const { row } = await contributionStore.create({
    design,
    kind: photos.length ? 'build' : 'talk',
    parentId: parent?.id ?? null,
    text,
    displayName: name,
    source: 'fediverse',
    remoteUri: note.id.href,
  });

  // One at a time, and a photo that fails is left out
  const stored = await photos.reduce(async (count, url) =>
  {
    const done = await count;
    try
    {
      const bytes = await fetchRemotePhoto(url, options);
      if (!bytes) return done;
      const photo = await encodePhoto(bytes);
      await contributionStore.addPhoto(row, { width: photo.width, height: photo.height, bytes: photo.data.length },
        (photoId) => contributionPhotoStore.write(row.scriptAuthor, row.id, photoId, photo.data));
      return done + 1;
    }
    catch
    {
      return done;
    }
  }, Promise.resolve(0));

  await contributionNotifier.created(row, design, stored);
  return row;
}

/** Its sender deleted the post on their own server: delete it here too. */
export async function forgetNote(objectId: URL, actorId: URL | null): Promise<boolean>
{
  if (!actorId || objectId.origin !== actorId.origin) return false;
  const row = await contributionStore.byRemoteUri(objectId.href);
  if (!row) return false;
  const photos = await contributionStore.remove(row.id);
  await Promise.all(photos.map((p) => contributionPhotoStore.remove(row.scriptAuthor, p.contributionId, p.id).catch(() => undefined)));
  return true;
}
