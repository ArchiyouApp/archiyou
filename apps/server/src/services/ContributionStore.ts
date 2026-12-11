/**
 * ContributionStore — builds and talk on open designs: the `contributions` and
 * `contribution_photos` tables (plans/COMMUNITY.md, M2).
 *
 * Trust first, checks afterwards: a contribution is shown the moment it is stored. Three
 * people can hide it, and who hid it decides who may show it again: the operator over the
 * design's author, the author over the sender. Anyone can report one; the operator's list
 * puts the most reported first.
 *
 * The sender gets a token back (only its hash is kept). With it they add photos for a while
 * (config.contributions.photoWindowMs) and can hide what they sent at any time. The sender's
 * address, when they left one to hear an answer, is never served by anything here.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { and, asc, desc, eq, gt, inArray, isNull, sql, type SQL } from 'drizzle-orm';

import {
  CONTRIBUTION_MAX_PHOTOS, CONTRIBUTION_TEXT_MAX,
  type CommunityContribution, type CommunityDesign, type ContributionKind, type ContributionPhoto,
  type ContributionSource, type ContributionStatus, type ModeratedContribution,
} from '@archiyou/types';
import { uuid4 } from '@archiyou/core/src/utils';

import { db } from '../db/client';
import { contributionPhotos, contributions, type ContributionPhotoRow, type ContributionRow } from '../db/schema';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Who hid a contribution; a later name in this list outranks an earlier one. */
export const MODERATORS = ['sender', 'author', 'operator'] as const;
export type Moderator = typeof MODERATORS[number];

export class ContributionError extends Error
{
  constructor(public readonly code: 'not_found' | 'forbidden' | 'invalid' | 'too_many', message: string)
  {
    super(message);
  }
}

export interface NewContribution
{
  design: CommunityDesign;
  version?: string | null;
  kind: ContributionKind;
  parentId?: string | null;
  text?: string;
  rating?: number | null;
  displayName?: string | null;
  username?: string | null;
  email?: string | null;
  values?: Record<string, unknown>;
  source: ContributionSource;
  remoteUri?: string | null;
}

function hashToken(token: string): string
{
  return createHash('sha256').update(token).digest('hex');
}

function photoUrl(contributionId: string, photoId: string): string
{
  return `/contributions/${contributionId}/photos/${photoId}.jpg`;
}

function toPhoto(row: ContributionPhotoRow): ContributionPhoto
{
  return { id: row.id, width: row.width, height: row.height, url: photoUrl(row.contributionId, row.id) };
}

function toPublic(row: ContributionRow, photos: ContributionPhotoRow[]): CommunityContribution
{
  return {
    id: row.id,
    kind: row.kind,
    parentId: row.parentId,
    author: row.scriptAuthor,
    name: row.scriptName,
    version: row.scriptVersion,
    values: row.values ?? {},
    text: row.text,
    rating: row.rating,
    displayName: row.displayName ?? row.username,
    username: row.username,
    byAuthor: !!row.username && row.username === row.scriptAuthor,
    source: row.source,
    photos: photos.filter((p) => p.contributionId === row.id).sort((a, b) => a.position - b.position).map(toPhoto),
    created: row.created.toISOString(),
  };
}

function toModerated(row: ContributionRow, photos: ContributionPhotoRow[], answered: Set<string>): ModeratedContribution
{
  return {
    ...toPublic(row, photos),
    status: row.status,
    hiddenBy: (row.hiddenBy as Moderator | null) ?? null,
    reports: row.reports,
    wantsAnswer: !!row.email,
    answered: row.kind === 'talk' && !row.parentId ? answered.has(row.id) : null,
  };
}

/** What a design's card and page count of what was sent to it. */
export interface DesignStats
{
  builds: number;
  talk: number;
  /** Average of the ratings given, to one decimal, or null. */
  rating: number | null;
  ratings: number;
}

export const NO_STATS: DesignStats = { builds: 0, talk: 0, rating: null, ratings: 0 };

/** A shown reply by the design's own author to this row: the row is answered. */
const AUTHOR_REPLIED = sql`exists (select 1 from contributions r where r.parent_id = ${contributions.id}
  and r.username = ${contributions.scriptAuthor} and r.status = 'shown')`;

/** A shown question or remark the design's author has not answered yet. */
const UNANSWERED = sql`(${contributions.kind} = 'talk' and ${contributions.parentId} is null
  and ${contributions.status} = 'shown' and not ${AUTHOR_REPLIED})`;

export class ContributionStore
{
  /** Store a contribution, shown at once. Returns it and the sender's token. */
  async create(input: NewContribution): Promise<{ row: ContributionRow; token: string }>
  {
    const { design } = input;
    let kind = input.kind;
    if (input.parentId)
    {
      const parent = await this.row(input.parentId);
      if (!parent || parent.scriptFileId !== design.fileId || parent.status !== 'shown')
      {
        throw new ContributionError('not_found', 'The conversation you answer is not there (any more)');
      }
      if (parent.kind !== 'talk' || parent.parentId) throw new ContributionError('invalid', 'Only a question or remark can be answered');
      kind = 'talk';
    }
    const text = (input.text ?? '').trim().slice(0, CONTRIBUTION_TEXT_MAX);
    if (kind === 'talk' && !text) throw new ContributionError('invalid', 'Write a question or remark');

    const token = randomBytes(24).toString('base64url');
    const [row] = await db.insert(contributions).values({
      id: uuid4(),
      kind,
      parentId: input.parentId ?? null,
      scriptAuthor: design.author,
      scriptName: design.name,
      scriptFileId: design.fileId,
      scriptVersion: input.version || design.version,
      values: input.values ?? {},
      text,
      rating: kind === 'build' ? input.rating ?? null : null,
      displayName: input.displayName?.trim() || null,
      username: input.username ?? null,
      // Only a question or remark is answered: a build's sender leaves no address
      email: kind === 'talk' && !input.parentId && input.email ? input.email.trim().toLowerCase() : null,
      status: 'shown',
      source: input.source,
      remoteUri: input.remoteUri ?? null,
      editToken: hashToken(token),
      created: new Date(),
    }).returning();
    return { row, token };
  }

  async row(id: string): Promise<ContributionRow | undefined>
  {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return undefined;
    const [row] = await db.select().from(contributions).where(eq(contributions.id, id)).limit(1);
    return row;
  }

  /** How many one design took in the last 24 hours. */
  async countToday(fileId: string): Promise<number>
  {
    const [res] = await db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(contributions)
      .where(and(eq(contributions.scriptFileId, fileId), gt(contributions.created, new Date(Date.now() - DAY_MS))));
    return res?.n ?? 0;
  }

  /** Whether `token` is the one its sender got. */
  tokenMatches(row: ContributionRow, token: string | undefined): boolean
  {
    if (!token || !row.editToken) return false;
    const given = Buffer.from(hashToken(token));
    const kept = Buffer.from(row.editToken);
    return given.length === kept.length && timingSafeEqual(given, kept);
  }

  /** A design's shown contributions, newest first, each thread with its shown replies. */
  async listForDesign(fileId: string, opts: { kind?: ContributionKind; limit?: number; offset?: number } = {}):
    Promise<{ total: number; contributions: CommunityContribution[] }>
  {
    const where = and(
      eq(contributions.scriptFileId, fileId),
      eq(contributions.status, 'shown'),
      isNull(contributions.parentId),
      opts.kind ? eq(contributions.kind, opts.kind) : undefined,
    );
    const [count] = await db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(contributions).where(where);
    const top = await db.select().from(contributions).where(where)
      .orderBy(desc(contributions.created), asc(contributions.id))
      .limit(opts.limit ?? 24)
      .offset(opts.offset ?? 0);
    const replies = top.length
      ? await db.select().from(contributions)
        .where(and(inArray(contributions.parentId, top.map((r) => r.id)), eq(contributions.status, 'shown')))
        .orderBy(asc(contributions.created))
      : [];
    const photos = await this.photosOf([...top, ...replies].map((r) => r.id));
    return {
      total: count?.n ?? 0,
      contributions: top.map((row) => ({
        ...toPublic(row, photos),
        ...(row.kind === 'talk' ? { replies: replies.filter((r) => r.parentId === row.id).map((r) => toPublic(r, photos)) } : {}),
      })),
    };
  }

  /** Shown builds and talk per design (top level only), for the catalogue and the design page.
   *  Every design when `fileIds` is left out. */
  async stats(fileIds?: string[]): Promise<Map<string, DesignStats>>
  {
    if (fileIds && fileIds.length === 0) return new Map();
    const rows = await db.select({
      fileId: contributions.scriptFileId,
      builds: sql<number>`count(*) filter (where ${contributions.kind} = 'build')`.mapWith(Number),
      talk: sql<number>`count(*) filter (where ${contributions.kind} = 'talk')`.mapWith(Number),
      ratings: sql<number>`count(${contributions.rating})`.mapWith(Number),
      average: sql<number | null>`avg(${contributions.rating})`.mapWith((v) => (v === null ? null : Number(v))),
    })
      .from(contributions)
      .where(and(
        eq(contributions.status, 'shown'),
        isNull(contributions.parentId),
        fileIds ? inArray(contributions.scriptFileId, fileIds) : undefined,
      ))
      .groupBy(contributions.scriptFileId);
    return new Map(rows.map((r) => [r.fileId, {
      builds: r.builds,
      talk: r.talk,
      ratings: r.ratings,
      rating: r.ratings && r.average !== null ? Math.round(r.average * 10) / 10 : null,
    }]));
  }

  /** Everything sent to one author's designs (or one of them), hidden ones too, to moderate:
   *  the questions they have not answered first, then the newest. */
  async listForAuthor(author: string,
    opts: { fileId?: string; status?: ContributionStatus; limit?: number; offset?: number } = {}):
    Promise<{ total: number; contributions: ModeratedContribution[] }>
  {
    return this.moderated(
      and(
        eq(contributions.scriptAuthor, author.toLowerCase()),
        opts.fileId ? eq(contributions.scriptFileId, opts.fileId) : undefined,
        opts.status ? eq(contributions.status, opts.status) : undefined,
      ),
      [desc(UNANSWERED), desc(contributions.created)],
      opts,
    );
  }

  /** All contributions for the operator: the most reported first, or the newest. */
  async listForOperator(opts: { sort?: 'reported' | 'newest'; status?: ContributionStatus; limit?: number; offset?: number } = {}):
    Promise<{ total: number; contributions: ModeratedContribution[] }>
  {
    const order = opts.sort === 'newest'
      ? [desc(contributions.created)]
      : [desc(contributions.reports), desc(sql`coalesce(${contributions.lastReported}, ${contributions.created})`)];
    return this.moderated(opts.status ? eq(contributions.status, opts.status) : undefined, order, opts);
  }

  private async moderated(where: SQL | undefined, order: SQL[], opts: { limit?: number; offset?: number }):
    Promise<{ total: number; contributions: ModeratedContribution[] }>
  {
    const [count] = await db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(contributions).where(where);
    const rows = await db.select().from(contributions).where(where)
      .orderBy(...order, asc(contributions.id))
      .limit(opts.limit ?? 50)
      .offset(opts.offset ?? 0);
    const ids = rows.map((r) => r.id);
    const [photos, answered] = await Promise.all([this.photosOf(ids), this.answeredOf(ids)]);
    return { total: count?.n ?? 0, contributions: rows.map((r) => toModerated(r, photos, answered)) };
  }

  /** Hide or show again. A moderator cannot undo what one above them decided. */
  async setStatus(id: string, status: ContributionStatus, by: Moderator): Promise<ModeratedContribution>
  {
    const row = await this.row(id);
    if (!row) throw new ContributionError('not_found', 'This contribution is not there');
    const rank = (m: string | null) => (m ? MODERATORS.indexOf(m as Moderator) : -1);
    if (row.status === 'hidden' && rank(row.hiddenBy) > rank(by))
    {
      throw new ContributionError('forbidden', `Hidden by the ${row.hiddenBy}: only they can show it again`);
    }
    const [updated] = await db.update(contributions)
      .set({ status, hiddenBy: status === 'hidden' ? by : null })
      .where(eq(contributions.id, id))
      .returning();
    return toModerated(updated, await this.photosOf([id]), await this.answeredOf([id]));
  }

  /** Someone reports it: counted, for the operator's list. Returns the new count. */
  async report(id: string): Promise<{ row: ContributionRow; reports: number }>
  {
    const [row] = await db.update(contributions)
      .set({ reports: sql`${contributions.reports} + 1`, lastReported: new Date() })
      .where(and(eq(contributions.id, id), eq(contributions.status, 'shown')))
      .returning();
    if (!row) throw new ContributionError('not_found', 'This contribution is not there');
    return { row, reports: row.reports };
  }

  /** Add a photo's row; `write` stores the bytes under its id before the row counts. */
  async addPhoto(row: ContributionRow, photo: { width: number; height: number; bytes: number },
    write: (photoId: string) => Promise<void>): Promise<ContributionPhoto>
  {
    const existing = await this.photosOf([row.id]);
    if (existing.length >= CONTRIBUTION_MAX_PHOTOS)
    {
      throw new ContributionError('too_many', `A build takes at most ${CONTRIBUTION_MAX_PHOTOS} photos`);
    }
    const id = uuid4();
    await write(id);
    const [stored] = await db.insert(contributionPhotos).values({
      id,
      contributionId: row.id,
      position: existing.reduce((max, p) => Math.max(max, p.position + 1), 0),
      width: photo.width,
      height: photo.height,
      bytes: photo.bytes,
      created: new Date(),
    }).returning();
    return toPhoto(stored);
  }

  async photo(contributionId: string, photoId: string): Promise<ContributionPhotoRow | undefined>
  {
    const [row] = await db.select().from(contributionPhotos)
      .where(and(eq(contributionPhotos.contributionId, contributionId), eq(contributionPhotos.id, photoId)))
      .limit(1);
    return row;
  }

  /** The contribution that came from this fediverse object, if any. */
  async byRemoteUri(uri: string): Promise<ContributionRow | undefined>
  {
    const [row] = await db.select().from(contributions).where(eq(contributions.remoteUri, uri)).limit(1);
    return row;
  }

  /** Delete a contribution and its replies for good (its sender deleted it on their server).
   *  Returns the photos that were on them, for the caller to delete their files. */
  async remove(id: string): Promise<ContributionPhotoRow[]>
  {
    const replies = await db.select({ id: contributions.id }).from(contributions).where(eq(contributions.parentId, id));
    const ids = [id, ...replies.map((r) => r.id)];
    const photos = await this.photosOf(ids);
    await db.delete(contributionPhotos).where(inArray(contributionPhotos.contributionId, ids));
    await db.delete(contributions).where(inArray(contributions.id, ids));
    return photos;
  }

  /** Of these ids, the ones the design's author answered. */
  private async answeredOf(ids: string[]): Promise<Set<string>>
  {
    if (ids.length === 0) return new Set();
    const rows = await db.select({ id: contributions.id }).from(contributions)
      .where(and(inArray(contributions.id, ids), AUTHOR_REPLIED));
    return new Set(rows.map((r) => r.id));
  }

  private async photosOf(ids: string[]): Promise<ContributionPhotoRow[]>
  {
    if (ids.length === 0) return [];
    return db.select().from(contributionPhotos).where(inArray(contributionPhotos.contributionId, ids));
  }
}

export const contributionStore = new ContributionStore();
