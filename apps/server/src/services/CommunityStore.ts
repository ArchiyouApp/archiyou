/**
 * CommunityStore — the catalogue of open designs at /community (routes/community.ts).
 *
 * A design is a script file with at least one published version its author made public
 * (`published.public`). It is shown as its newest such version; `created` is when the
 * first one appeared, `updated` when the newest one last changed. Each carries the builds,
 * talk and average rating people sent to it (ContributionStore.stats).
 *
 * Read straight from `script_versions`, but without the `code` column: the catalogue needs
 * none of it, and code is most of a row. The rows are grouped, filtered and paged here
 * rather than in SQL because "newest" is a semver comparison, which Postgres cannot do on
 * a text column. That is one row per published version of a public design: fine for the
 * hundreds there are; a materialised `designs` table is the step after that.
 */

import { and, eq, isNotNull, sql } from 'drizzle-orm';
import semver from 'semver';

import type { CommunityDesign, CommunityDesignsPage, CommunitySort, CommunityTag } from '@archiyou/types';

import { db } from '../db/client';
import { scriptVersions } from '../db/schema';
import { contributionStore, NO_STATS, type DesignStats } from './ContributionStore';

/** Longest page a client may ask for. */
export const COMMUNITY_PAGE_MAX = 100;
const COMMUNITY_PAGE_DEFAULT = 24;

export interface CommunityQuery
{
  /** Only designs with this tag (any case). */
  tag?: string;
  /** Words to find in the title, name, description, author or tags. */
  q?: string;
  /** Only this author's designs (their handle). */
  author?: string;
  sort?: CommunitySort;
  limit?: number;
  offset?: number;
}

/** The columns a design is made of: a published row without its code. */
const COLUMNS = {
  fileId: scriptVersions.fileId,
  author: scriptVersions.author,
  name: scriptVersions.name,
  description: scriptVersions.description,
  version: scriptVersions.version,
  tags: scriptVersions.tags,
  published: scriptVersions.published,
  thumbnail: scriptVersions.thumbnail,
  created: scriptVersions.created,
  updated: scriptVersions.updated,
};

type PublishedRow = {
  fileId: string;
  author: string | null;
  name: string | null;
  description: string | null;
  version: string | null;
  tags: string[];
  published: { title?: string; description?: string; licence?: string } | null;
  thumbnail: string | null;
  created: Date;
  updated: Date;
};

/** Newest semver first, then the most recently changed. */
function newestFirst(a: PublishedRow, b: PublishedRow): number
{
  const cmp = semver.rcompare(semver.coerce(a.version ?? '') ?? '0.0.0', semver.coerce(b.version ?? '') ?? '0.0.0');
  return cmp !== 0 ? cmp : b.updated.getTime() - a.updated.getTime();
}

/** One design from all its public versions (at least one), with what was sent to it. */
function toDesign(versions: PublishedRow[], stats: Map<string, DesignStats>): CommunityDesign
{
  const newest = [...versions].sort(newestFirst)[0];
  const first = versions.reduce((min, v) => (v.created < min ? v.created : min), newest.created);
  return {
    fileId: newest.fileId,
    author: newest.author ?? '',
    name: newest.name ?? '',
    version: newest.version ?? '',
    title: newest.published?.title?.trim() || newest.name || '',
    description: newest.published?.description?.trim() || newest.description?.trim() || '',
    tags: (newest.tags ?? []).map((t) => t.trim()).filter(Boolean),
    licence: newest.published?.licence ?? null,
    thumbnail: newest.thumbnail,
    created: first.toISOString(),
    updated: newest.updated.toISOString(),
    ...(stats.get(newest.fileId) ?? NO_STATS),
  };
}

/** Whether every word of the query is somewhere in the design's text (any case). */
function matches(design: CommunityDesign, q: string): boolean
{
  const text = [design.title, design.name, design.description, design.author, ...design.tags].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word));
}

const SORTS: Record<CommunitySort, (a: CommunityDesign, b: CommunityDesign) => number> = {
  newest: (a, b) => b.created.localeCompare(a.created),
  updated: (a, b) => b.updated.localeCompare(a.updated),
  built: (a, b) => b.builds - a.builds || (b.rating ?? 0) - (a.rating ?? 0) || b.created.localeCompare(a.created),
};

export class CommunityStore
{
  /** A page of the catalogue, and how many designs match in all. */
  async listDesigns(query: CommunityQuery = {}): Promise<CommunityDesignsPage>
  {
    const tag = query.tag?.trim().toLowerCase();
    const q = query.q?.trim();
    const author = query.author?.trim().toLowerCase();
    const matching = (await this.allDesigns())
      .filter((d) => !author || d.author === author)
      .filter((d) => !tag || d.tags.some((t) => t.toLowerCase() === tag))
      .filter((d) => !q || matches(d, q))
      .sort(SORTS[query.sort ?? 'newest']);

    const limit = Math.min(Math.max(query.limit ?? COMMUNITY_PAGE_DEFAULT, 1), COMMUNITY_PAGE_MAX);
    const offset = Math.max(query.offset ?? 0, 0);
    return { total: matching.length, designs: matching.slice(offset, offset + limit) };
  }

  /** The tags of all designs, most used first, then alphabetically. A tag is counted
   *  once per design and shown as most designs write it. */
  async listTags(): Promise<CommunityTag[]>
  {
    const byKey = (await this.allDesigns())
      .flatMap((d) => [...new Set(d.tags)])
      .reduce((acc, tag) =>
      {
        const key = tag.toLowerCase();
        const entry = acc.get(key) ?? { count: 0, spellings: new Map<string, number>() };
        entry.count += 1;
        entry.spellings.set(tag, (entry.spellings.get(tag) ?? 0) + 1);
        return acc.set(key, entry);
      }, new Map<string, { count: number; spellings: Map<string, number> }>());

    return [...byKey.values()]
      .map(({ count, spellings }) => ({ tag: [...spellings.entries()].sort((a, b) => b[1] - a[1])[0][0], count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }

  /** One design by its address, or null when there is no public one. */
  async getDesign(author: string, name: string): Promise<CommunityDesign | null>
  {
    const rows = await this.publicRows(and(
      eq(scriptVersions.author, author.toLowerCase()),
      sql`lower(${scriptVersions.name}) = ${name.toLowerCase()}`,
    ));
    if (rows.length === 0) return null;
    // A name may have moved to another file; the most recently changed one has it now.
    const fileId = [...rows].sort((a, b) => b.updated.getTime() - a.updated.getTime())[0].fileId;
    return toDesign(rows.filter((r) => r.fileId === fileId), await contributionStore.stats([fileId]));
  }

  /** One design by its script file, or null when it is not (or no longer) public. */
  async getDesignByFile(fileId: string): Promise<CommunityDesign | null>
  {
    const rows = await this.publicRows(eq(scriptVersions.fileId, fileId));
    return rows.length ? toDesign(rows, await contributionStore.stats([fileId])) : null;
  }

  /** Every open design, in no particular order (the fediverse posts each new version). */
  async all(): Promise<CommunityDesign[]>
  {
    return this.allDesigns();
  }

  private async allDesigns(): Promise<CommunityDesign[]>
  {
    const [rows, stats] = await Promise.all([this.publicRows(), contributionStore.stats()]);
    const byFile = rows.reduce(
      (acc, row) => acc.set(row.fileId, [...(acc.get(row.fileId) ?? []), row]),
      new Map<string, PublishedRow[]>(),
    );
    return [...byFile.values()].map((versions) => toDesign(versions, stats));
  }

  /** The published, versioned rows that are public, without their code. */
  private async publicRows(where?: ReturnType<typeof and>): Promise<PublishedRow[]>
  {
    const rows = await db
      .select(COLUMNS)
      .from(scriptVersions)
      .where(and(
        isNotNull(scriptVersions.published),
        isNotNull(scriptVersions.version),
        isNotNull(scriptVersions.author),
        sql`(${scriptVersions.published}->>'public')::boolean IS TRUE`,
        where,
      ));
    return rows as PublishedRow[];
  }
}

export const communityStore = new CommunityStore();
