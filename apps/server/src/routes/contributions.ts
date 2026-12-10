/**
 * routes/contributions.ts — builds and talk on open designs (plans/COMMUNITY.md, M2).
 *
 *   POST  /contributions                              a build, question or remark, or a reply (anyone)
 *   POST  /contributions/:id/photos                   a photo for one's build (image/jpeg|png|webp,
 *                                                     with the sender's X-Contribution-Token)
 *   GET   /contributions/:id/photos/:photo.jpg        a photo of a shown contribution
 *   GET   /community/designs/:author/:name/contributions?kind=&limit=&offset=   what is shown
 *   PATCH /contributions/:id                          { status }: hide or show again (the design's
 *                                                     author, the operator, or the sender's token)
 *   POST  /contributions/:id/report                   anyone, rate limited
 *   GET   /contributions/mine?fileId=&status=&limit=&offset=  everything on the caller's designs,
 *                                                     unanswered questions first
 *   GET   /unsubscribe?token=                         what a mail's unsubscribe link stops
 *   POST  /unsubscribe?token=                         stop it (also RFC 8058 one-click; the token
 *                                                     is in the query: it is longer than a path
 *                                                     parameter may be)
 *   GET   /community/notifications                    the signed-in author's community mail
 *   PUT   /community/notifications                    { scope: 'all' | fileId, on }
 *
 * Trust first: nothing waits for approval. Bots are kept out before storing: a limit per IP,
 * a cap per design and day, a field people do not see (`website`) and the time the form was
 * open (`startedAt`). A request that fails those two gets an ordinary answer and is dropped,
 * so a bot learns nothing.
 */

import { randomBytes } from 'node:crypto';

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Type } from 'typebox';

import {
  CONTRIBUTION_KINDS, CONTRIBUTION_STATUSES, CONTRIBUTION_TEXT_MAX,
  type CommunityNotificationSettings, type NewContributionResponse, type UnsubscribeInfo,
} from '@archiyou/types';
import { uuid4 } from '@archiyou/core/src/utils';

import { config } from '../config';
import { communityStore } from '../services/CommunityStore';
import { contributionNotifier } from '../services/ContributionNotifier';
import { contributionPhotoStore, encodePhoto } from '../services/ContributionPhotoStore';
import { ContributionError, contributionStore, type Moderator } from '../services/ContributionStore';
import { emailOptoutStore, readUnsubscribeToken, userRecipient } from '../services/EmailOptouts';
import { userService } from '../services/UserService';
import { parse } from '../validate';

/** The longest the params of a build may be, as JSON. */
const VALUES_MAX_BYTES = 16 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const nullable = <T extends ReturnType<typeof Type.String>>(schema: T) => Type.Optional(Type.Union([schema, Type.Null()]));

const NewContributionSchema = Type.Object({
  author: Type.String({ minLength: 1, maxLength: 100 }),
  name: Type.String({ minLength: 1, maxLength: 200 }),
  version: nullable(Type.String({ pattern: '^[0-9A-Za-z.+-]{1,50}$' })),
  kind: Type.Union(CONTRIBUTION_KINDS.map((k) => Type.Literal(k))),
  parentId: nullable(Type.String({ pattern: '^[A-Za-z0-9-]{1,64}$' })),
  text: Type.Optional(Type.String({ maxLength: CONTRIBUTION_TEXT_MAX })),
  rating: Type.Optional(Type.Union([Type.Integer({ minimum: 1, maximum: 5 }), Type.Null()])),
  displayName: nullable(Type.String({ maxLength: 80 })),
  email: nullable(Type.String({ maxLength: 254, pattern: '^$|^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$' })),
  values: Type.Optional(Type.Record(Type.String({ maxLength: 100 }), Type.Unknown(), { maxProperties: 200 })),
  source: Type.Optional(Type.Union([Type.Literal('qr'), Type.Literal('web')])),
  startedAt: Type.Number(),
  website: Type.Optional(Type.String({ maxLength: 500 })),
});

const ListQuerySchema = Type.Object({
  kind: Type.Optional(Type.Union(CONTRIBUTION_KINDS.map((k) => Type.Literal(k)))),
  limit: Type.Optional(Type.String({ pattern: '^[0-9]{1,3}$' })),
  offset: Type.Optional(Type.String({ pattern: '^[0-9]{1,6}$' })),
});

const MineQuerySchema = Type.Object({
  /** One design's (its script file). */
  fileId: Type.Optional(Type.String({ pattern: '^[A-Za-z0-9-]{1,64}$' })),
  status: Type.Optional(Type.Union(CONTRIBUTION_STATUSES.map((s) => Type.Literal(s)))),
  limit: Type.Optional(Type.String({ pattern: '^[0-9]{1,3}$' })),
  offset: Type.Optional(Type.String({ pattern: '^[0-9]{1,6}$' })),
});

const StatusSchema = Type.Object({
  status: Type.Union(CONTRIBUTION_STATUSES.map((s) => Type.Literal(s))),
});

const TokenQuerySchema = Type.Object({
  token: Type.String({ minLength: 1, maxLength: 1000 }),
});

const NotificationSchema = Type.Object({
  scope: Type.String({ pattern: '^(all|[A-Za-z0-9_-]{1,100})$' }),
  on: Type.Boolean(),
});

/** The caller's handle when a valid token came along, else null (as in routes/feedback.ts). */
async function optionalUser(request: FastifyRequest): Promise<string | null>
{
  try
  {
    await request.jwtVerify();
    return request.user.sub;
  }
  catch
  {
    return null;
  }
}

function page(query: { limit?: string; offset?: string }, fallback: number, max: number): { limit: number; offset: number }
{
  return {
    limit: Math.min(Number(query.limit ?? fallback) || fallback, max),
    offset: Number(query.offset ?? 0) || 0,
  };
}

/** 'ma…@example.com', '@handle': enough to recognise, not enough to collect. */
function maskRecipient(recipient: string): string
{
  if (recipient.startsWith('user:')) return `@${recipient.slice(5)}`;
  const [local, domain] = recipient.replace(/^email:/, '').split('@');
  return `${local.slice(0, 2)}…@${domain ?? ''}`;
}

export async function registerContributionRoutes(fastify: FastifyInstance): Promise<void>
{
  // A photo is the raw body: no base64 in JSON. The server has a PNG parser already
  // (thumbnails); the route's bodyLimit is what counts for all three.
  PHOTO_TYPES.filter((type) => !fastify.hasContentTypeParser(type)).forEach((type) =>
    fastify.addContentTypeParser(type, { parseAs: 'buffer' }, (_request, body, done) => done(null, body)));
  // A mail app's one-click unsubscribe posts `List-Unsubscribe=One-Click` as a form (RFC 8058):
  // the token in the path is all that counts, so the body is read and ignored.
  fastify.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_request, body, done) => done(null, body));

  const read = { config: { rateLimit: config.community.readRateLimit } };

  //// CONTRIBUTE ////

  fastify.post('/contributions', { config: { rateLimit: config.contributions.rateLimit } }, async (request, reply) =>
  {
    const body = parse(NewContributionSchema, request.body);
    const now = Date.now();
    const bot = !!body.website || now - body.startedAt < config.contributions.minFormMs || body.startedAt > now + 60_000;
    if (bot)
    {
      request.log.info({ author: body.author, name: body.name }, 'contributions: dropped (honeypot or too fast)');
      reply.code(201);
      return { success: true, data: { id: uuid4(), token: randomBytes(24).toString('base64url') } satisfies NewContributionResponse };
    }
    if (body.values && Buffer.byteLength(JSON.stringify(body.values)) > VALUES_MAX_BYTES)
    {
      reply.code(422);
      return { success: false, error: 'Too many values' };
    }

    const design = await communityStore.getDesign(body.author, body.name);
    if (!design)
    {
      reply.code(404);
      return { success: false, error: 'This design is not available' };
    }
    if (await contributionStore.countToday(design.fileId) >= config.contributions.perDesignPerDay)
    {
      reply.code(429);
      return { success: false, error: 'This design took many contributions today. Please try again tomorrow.' };
    }

    const username = await optionalUser(request);
    const { row, token } = await contributionStore.create({
      design,
      version: body.version,
      kind: body.kind,
      parentId: body.parentId,
      text: body.text,
      rating: body.rating,
      displayName: body.displayName,
      username,
      email: body.email || null,
      values: body.values,
      source: body.source ?? 'web',
    });
    await contributionNotifier.created(row, design);
    reply.code(201);
    return { success: true, data: { id: row.id, token } satisfies NewContributionResponse };
  });

  fastify.post<{ Params: { id: string }; Body: Buffer }>(
    '/contributions/:id/photos',
    { config: { rateLimit: config.contributions.photoRateLimit }, bodyLimit: config.contributions.maxPhotoBytes },
    async (request, reply) =>
    {
      const row = await contributionStore.row(request.params.id);
      const token = request.headers['x-contribution-token'];
      if (!row || !contributionStore.tokenMatches(row, typeof token === 'string' ? token : undefined))
      {
        reply.code(404);
        return { success: false, error: 'This contribution is not there' };
      }
      if (row.kind !== 'build' || row.status !== 'shown' || Date.now() - row.created.getTime() > config.contributions.photoWindowMs)
      {
        reply.code(409);
        return { success: false, error: 'Photos can no longer be added to this' };
      }
      if (!PHOTO_TYPES.includes(String(request.headers['content-type'] ?? '').split(';')[0].trim()) || !Buffer.isBuffer(request.body))
      {
        reply.code(415);
        return { success: false, error: 'Send a JPEG, PNG or WebP photo' };
      }
      const photo = await encodePhoto(request.body);
      const stored = await contributionStore.addPhoto(row, { width: photo.width, height: photo.height, bytes: photo.data.length },
        (photoId) => contributionPhotoStore.write(row.scriptAuthor, row.id, photoId, photo.data));
      reply.code(201);
      return { success: true, data: stored };
    },
  );

  fastify.get<{ Params: { id: string; photo: string } }>('/contributions/:id/photos/:photo', read, async (request, reply) =>
  {
    const photoId = request.params.photo.replace(/\.jpg$/, '');
    const row = await contributionStore.row(request.params.id);
    const photo = row?.status === 'shown' ? await contributionStore.photo(row.id, photoId) : undefined;
    const file = row && photo ? await contributionPhotoStore.read(row.scriptAuthor, row.id, photo.id) : null;
    if (!file)
    {
      reply.code(404);
      return { success: false, error: 'This photo is not available' };
    }
    return reply
      .header('Content-Type', 'image/jpeg')
      .header('Content-Length', String(file.bytes))
      .header('Cache-Control', 'public, max-age=3600')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      // Shown on the editor's origin, which need not be this one (as thumbnails)
      .header('Cross-Origin-Resource-Policy', 'cross-origin')
      .send(file.stream);
  });

  //// READ ////

  fastify.get<{ Params: { author: string; name: string } }>('/community/designs/:author/:name/contributions', read, async (request, reply) =>
  {
    const query = parse(ListQuerySchema, request.query ?? {});
    const design = await communityStore.getDesign(request.params.author, request.params.name);
    if (!design)
    {
      reply.code(404);
      return { success: false, error: 'This design is not available' };
    }
    const data = await contributionStore.listForDesign(design.fileId, { kind: query.kind, ...page(query, 24, 100) });
    return { success: true, data };
  });

  fastify.get('/contributions/mine', { preHandler: [fastify.authenticate] }, async (request) =>
  {
    const query = parse(MineQuerySchema, request.query ?? {});
    const data = await contributionStore.listForAuthor(request.user.sub, { fileId: query.fileId, status: query.status, ...page(query, 50, 200) });
    return { success: true, data };
  });

  //// MODERATE ////

  fastify.patch<{ Params: { id: string } }>('/contributions/:id', async (request, reply) =>
  {
    const { status } = parse(StatusSchema, request.body);
    const row = await contributionStore.row(request.params.id);
    if (!row) throw new ContributionError('not_found', 'This contribution is not there');

    const username = await optionalUser(request);
    const token = request.headers['x-contribution-token'];
    const by: Moderator | null =
      username && await userService.isAdmin(username) ? 'operator' :
      username && username === row.scriptAuthor ? 'author' :
      contributionStore.tokenMatches(row, typeof token === 'string' ? token : undefined) ? 'sender' :
      null;
    if (!by)
    {
      reply.code(username ? 403 : 401);
      return { success: false, error: 'Only the design\'s author or the sender can change this' };
    }
    const updated = await contributionStore.setStatus(row.id, status, by);
    request.log.info({ contributionId: row.id, status, by, user: username }, 'contributions: status changed');
    return { success: true, data: updated };
  });

  fastify.post<{ Params: { id: string } }>('/contributions/:id/report', { config: { rateLimit: config.contributions.reportRateLimit } },
    async (request) =>
    {
      const { row, reports } = await contributionStore.report(request.params.id);
      await contributionNotifier.reported(row, reports);
      return { success: true };
    });

  //// UNSUBSCRIBE ////

  const unsubscribeInfo = async (token: string): Promise<UnsubscribeInfo | null> =>
  {
    const unsubscribe = readUnsubscribeToken(token);
    if (!unsubscribe) return null;
    const design = unsubscribe.scope === 'all' ? null : await communityStore.getDesignByFile(unsubscribe.scope);
    return {
      recipient: maskRecipient(unsubscribe.recipient),
      scope: unsubscribe.scope === 'all' ? 'all' : 'design',
      design: design ? { author: design.author, name: design.name, title: design.title } : null,
      done: await emailOptoutStore.has(unsubscribe.recipient, unsubscribe.scope),
    };
  };

  fastify.get('/unsubscribe', read, async (request, reply) =>
  {
    const { token } = parse(TokenQuerySchema, request.query ?? {});
    const info = await unsubscribeInfo(token);
    if (!info)
    {
      reply.code(404);
      return { success: false, error: 'This link is not valid' };
    }
    return { success: true, data: info };
  });

  fastify.post('/unsubscribe', read, async (request, reply) =>
  {
    const { token } = parse(TokenQuerySchema, request.query ?? {});
    const unsubscribe = readUnsubscribeToken(token);
    if (!unsubscribe)
    {
      reply.code(404);
      return { success: false, error: 'This link is not valid' };
    }
    await emailOptoutStore.add(unsubscribe.recipient, unsubscribe.scope);
    request.log.info({ scope: unsubscribe.scope }, 'unsubscribe: recorded');
    return { success: true, data: await unsubscribeInfo(token) };
  });

  //// THE AUTHOR'S MAIL ////

  const settings = async (username: string): Promise<CommunityNotificationSettings> =>
  {
    const scopes = await emailOptoutStore.scopes(userRecipient(username));
    return { all: !scopes.includes('all'), mutedDesigns: scopes.filter((s) => s !== 'all') };
  };

  fastify.get('/community/notifications', { preHandler: [fastify.authenticate] }, async (request) =>
    ({ success: true, data: await settings(request.user.sub) }));

  fastify.put('/community/notifications', { preHandler: [fastify.authenticate] }, async (request) =>
  {
    const { scope, on } = parse(NotificationSchema, request.body);
    const recipient = userRecipient(request.user.sub);
    await (on ? emailOptoutStore.remove(recipient, scope) : emailOptoutStore.add(recipient, scope));
    return { success: true, data: await settings(request.user.sub) };
  });
}
