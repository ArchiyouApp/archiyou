/**
 * routes/admin.ts — the operator surface. Every route here requires `users.is_admin`.
 *
 *   GET  /admin/configurators              every published configurator with its versions, all authors
 *   GET  /admin/configurators/:versionId   one version, INCLUDING its code
 *   PUT  /admin/configurators/:versionId/validated   { validated: boolean }
 *   GET  /admin/feedback                   visitor feedback (?q, ?starred, ?sort, ?limit, ?offset)
 *   PUT  /admin/feedback/:id/starred       { starred: boolean }
 *   DELETE /admin/feedback/:id
 *   GET  /admin/signals                    what went wrong, per problem (?range, ?q, ?type, ?source,
 *                                          ?severity, ?sort, ?limit, ?offset)
 *   GET  /admin/records                    every dataset: its size and when it last changed
 *   GET  /admin/records/:keeper/:dataset   who published what and when (not the values)
 *   GET  /admin/contributions              builds and talk on open designs, most reported first
 *                                          (?sort=reported|newest, ?status, ?limit, ?offset); hiding
 *                                          one is PATCH /contributions/:id (routes/contributions.ts)
 *
 * Its one power is `published.validated`, which clears a specific published version to
 * run SERVER-SIDE — unsandboxed, in the execution worker's Node process, for callers who
 * may be anonymous (see routes/execute.ts and SECURITY.md). Validating a script is
 * therefore a code-review decision, not a moderation one, which is why the single-version
 * route returns the source: the operator is vouching for exactly those bytes.
 *
 * Deliberately NOT mounted under /scripts/:user/*. Those routes carry `assertSelf`, which
 * hard-requires the path handle to equal the caller's own JWT `sub` — correct for an
 * owner-scoped API and exactly wrong here, where the whole point is acting on other
 * people's scripts.
 *
 * Granting admin is NOT here. It is `pnpm admin:users`, which needs a shell on the box —
 * so possessing admin never lets you hand it out, and the first operator can exist before
 * any admin UI does.
 */

import type { FastifyInstance } from 'fastify';
import { Type } from 'typebox';

import { scriptStore } from '../services/ScriptStore';
import { feedbackStore, type FeedbackSort } from '../services/FeedbackStore';
import { recordStore } from '../services/RecordStore';
import { contributionStore } from '../services/ContributionStore';
import { signalStore } from '../signals/SignalStore';
import {
  CONTRIBUTION_STATUSES, type ContributionStatus,
  SIGNAL_RANGES, SIGNAL_SEVERITIES, SIGNAL_SORTS, SIGNAL_SOURCES, SIGNAL_TYPES,
  type SignalRange, type SignalSeverity, type SignalSort, type SignalSource, type SignalType,
} from '@archiyou/types';
import { parse } from '../validate';

const SetValidatedSchema = Type.Object({
  validated: Type.Boolean(),
});

const SetStarredSchema = Type.Object({
  starred: Type.Boolean(),
});

const FEEDBACK_SORTS: FeedbackSort[] = ['newest', 'oldest', 'starred', 'script'];

/** `?validated=true|false`, absent meaning "either". Anything else is a bad request
 *  rather than a silent no-filter, which would quietly show the wrong list. */
function parseTristate(raw: string | undefined): boolean | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new Error(`Expected 'true' or 'false', got '${raw}'`);
}

interface FeedbackQuery {
  q?: string;
  starred?: string;
  sort?: string;
  limit?: string;
  offset?: string;
}

interface SignalQuery {
  range?: string;
  q?: string;
  type?: string;
  source?: string;
  severity?: string;
  sort?: string;
  limit?: string;
  offset?: string;
}

/** `value` if it is one of `allowed`; absent or empty is undefined; anything else throws, so a
 *  typo is a 400 rather than a list that silently ignores the filter. */
function oneOf<T extends string>(name: string, value: string | undefined, allowed: readonly T[]): T | undefined {
  if (value === undefined || value === '') return undefined;
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new Error(`Invalid '${name}'. Expected one of ${allowed.join(', ')}`);
}

interface ListQuery {
  author?: string;
  validated?: string;
  q?: string;
  limit?: string;
  offset?: string;
}

export async function registerAdminRoutes(fastify: FastifyInstance): Promise<void> {
  const adminOnly = { preHandler: [fastify.requireAdmin] };

  /**
   * The review queue: one entry per configurator, carrying its published versions, paged
   * by configurator. Spans every author — the only list in the API that does.
   * `code` rides along on each version (the library list routes already carry it), so the
   * table can show size and a quick preview without a request per row; the full-fidelity
   * read is the single-version route below.
   */
  fastify.get<{ Querystring: ListQuery }>('/admin/configurators', adminOnly, async (request, reply) => {
    const { author, q } = request.query;
    let validated: boolean | undefined;
    try {
      validated = parseTristate(request.query.validated);
    } catch (error) {
      reply.code(400);
      return { success: false, error: `Invalid 'validated' filter. ${(error as Error).message}` };
    }

    const limit = Math.min(Number(request.query.limit ?? 50) || 50, 200);
    const offset = Math.max(Number(request.query.offset ?? 0) || 0, 0);

    const { total, configurators } = await scriptStore.listPublishedConfigurators({ author, validated, q, limit, offset });
    return { success: true, total, limit, offset, data: configurators };
  });

  /** One published version in full, code included — what the operator reads before
   *  validating. Not author-scoped: that is the point of this file. */
  fastify.get<{ Params: { versionId: string } }>(
    '/admin/configurators/:versionId',
    adminOnly,
    async (request, reply) => {
      const script = await scriptStore.findAnyVersionById(request.params.versionId);
      if (!script) {
        reply.code(404);
        return { success: false, error: `Version ${request.params.versionId} not found` };
      }
      return { success: true, data: script };
    },
  );

  /** Turn server-side execution on or off for one published version. */
  fastify.put<{ Params: { versionId: string } }>(
    '/admin/configurators/:versionId/validated',
    adminOnly,
    async (request, reply) => {
      const { validated } = parse(SetValidatedSchema, request.body);
      const stored = await scriptStore.setValidated(request.params.versionId, validated);
      request.log.info(
        { versionId: request.params.versionId, script: `${stored.author}/${stored.name}:${stored.version}`,
          validated, by: request.user.sub },
        'admin: validated flag changed',
      );
      return { success: true, data: stored };
    },
  );

  /** Visitor feedback from configurators (routes/feedback.ts), newest first by default. */
  fastify.get<{ Querystring: FeedbackQuery }>('/admin/feedback', adminOnly, async (request, reply) => {
    const { q, sort } = request.query;
    let starred: boolean | undefined;
    try {
      starred = parseTristate(request.query.starred);
    } catch (error) {
      reply.code(400);
      return { success: false, error: `Invalid 'starred' filter. ${(error as Error).message}` };
    }
    if (sort !== undefined && sort !== '' && !FEEDBACK_SORTS.includes(sort as FeedbackSort)) {
      reply.code(400);
      return { success: false, error: `Invalid 'sort'. Expected one of ${FEEDBACK_SORTS.join(', ')}` };
    }

    const limit = Math.min(Number(request.query.limit ?? 50) || 50, 200);
    const offset = Math.max(Number(request.query.offset ?? 0) || 0, 0);

    const { total, items } = await feedbackStore.list({ q, starred, sort: (sort || undefined) as FeedbackSort | undefined, limit, offset });
    return { success: true, total, limit, offset, data: items };
  });

  /** Signals (src/signals), one row per problem over the range, newest first by default. */
  fastify.get<{ Querystring: SignalQuery }>('/admin/signals', adminOnly, async (request, reply) => {
    const query = request.query;
    let filter;
    try {
      filter = {
        range: oneOf<SignalRange>('range', query.range, SIGNAL_RANGES),
        type: oneOf<SignalType>('type', query.type, SIGNAL_TYPES),
        source: oneOf<SignalSource>('source', query.source, SIGNAL_SOURCES),
        severity: oneOf<SignalSeverity>('severity', query.severity, SIGNAL_SEVERITIES),
        sort: oneOf<SignalSort>('sort', query.sort, SIGNAL_SORTS),
      };
    } catch (error) {
      reply.code(400);
      return { success: false, error: (error as Error).message };
    }
    const limit = Math.min(Number(query.limit ?? 50) || 50, 200);
    const offset = Math.max(Number(query.offset ?? 0) || 0, 0);
    const list = await signalStore.list({ ...filter, q: query.q?.slice(0, 200), limit, offset });
    return { success: true, limit, offset, data: list };
  });

  /** Contributions (routes/contributions.ts): trust first, so this is where checks happen
   *  afterwards — the most reported on top. */
  fastify.get<{ Querystring: { sort?: string; status?: string; limit?: string; offset?: string } }>(
    '/admin/contributions', adminOnly, async (request, reply) =>
    {
      const query = request.query;
      let filter;
      try
      {
        filter = {
          sort: oneOf<'reported' | 'newest'>('sort', query.sort, ['reported', 'newest']),
          status: oneOf<ContributionStatus>('status', query.status, CONTRIBUTION_STATUSES),
        };
      }
      catch (error)
      {
        reply.code(400);
        return { success: false, error: (error as Error).message };
      }
      const limit = Math.min(Number(query.limit ?? 50) || 50, 200);
      const offset = Math.max(Number(query.offset ?? 0) || 0, 0);
      return { success: true, limit, offset, data: await contributionStore.listForOperator({ ...filter, limit, offset }) };
    },
  );

  /** Records (routes/records.ts): the datasets there are. */
  fastify.get('/admin/records', adminOnly, async () => ({ success: true, data: await recordStore.datasets() }));

  /** One dataset: the current record of every owner and key, without what it says. A record
   *  an owner kept private is not the operator's to read here. */
  fastify.get<{ Params: { keeper: string; dataset: string } }>('/admin/records/:keeper/:dataset', adminOnly, async (request) =>
    ({ success: true, data: await recordStore.overview(request.params.keeper, request.params.dataset) }));

  fastify.put<{ Params: { id: string } }>('/admin/feedback/:id/starred', adminOnly, async (request) => {
    const { starred } = parse(SetStarredSchema, request.body);
    return { success: true, data: await feedbackStore.setStarred(request.params.id, starred) };
  });

  fastify.delete<{ Params: { id: string } }>('/admin/feedback/:id', adminOnly, async (request) => {
    await feedbackStore.delete(request.params.id);
    request.log.info({ feedbackId: request.params.id, by: request.user.sub }, 'admin: feedback deleted');
    return { success: true };
  });
}
