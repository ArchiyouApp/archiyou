/**
 * routes/community.ts — the public catalogue of open designs (services/CommunityStore):
 *
 *   GET /community/designs?tag=&q=&author=&sort=newest|updated|built&limit=&offset=   a page of designs
 *   GET /community/tags                                                  the tags, most used first
 *   GET /community/designs/:author/:name                                 one design
 *
 * Anyone may read them; no code is sent, only what a card and the design page show.
 * The configurator itself is the published script, from the library routes.
 */

import type { FastifyInstance } from 'fastify';
import { Type } from 'typebox';

import { COMMUNITY_SORTS } from '@archiyou/types';

import { config } from '../config';
import { communityStore, COMMUNITY_PAGE_MAX } from '../services/CommunityStore';
import { parse } from '../validate';

/** Query strings arrive as text: numbers are checked as digits and read after. */
const ListQuerySchema = Type.Object({
  tag: Type.Optional(Type.String({ maxLength: 100 })),
  q: Type.Optional(Type.String({ maxLength: 200 })),
  author: Type.Optional(Type.String({ maxLength: 100 })),
  sort: Type.Optional(Type.Union(COMMUNITY_SORTS.map((s) => Type.Literal(s)))),
  limit: Type.Optional(Type.String({ pattern: '^[0-9]{1,3}$' })),
  offset: Type.Optional(Type.String({ pattern: '^[0-9]{1,6}$' })),
});

export async function registerCommunityRoutes(fastify: FastifyInstance): Promise<void>
{
  const read = { config: { rateLimit: config.community.readRateLimit } };

  fastify.get('/community/designs', read, async (request) =>
  {
    const query = parse(ListQuerySchema, request.query ?? {});
    const page = await communityStore.listDesigns({
      tag: query.tag,
      q: query.q,
      author: query.author,
      sort: query.sort,
      limit: query.limit ? Math.min(Number(query.limit), COMMUNITY_PAGE_MAX) : undefined,
      offset: query.offset ? Number(query.offset) : undefined,
    });
    return { success: true, data: page };
  });

  fastify.get('/community/tags', read, async () =>
  {
    return { success: true, data: await communityStore.listTags() };
  });

  fastify.get<{ Params: { author: string; name: string } }>('/community/designs/:author/:name', read, async (request, reply) =>
  {
    const design = await communityStore.getDesign(request.params.author, request.params.name);
    if (!design)
    {
      reply.code(404);
      return { success: false, error: 'This design is not available' };
    }
    return { success: true, data: design };
  });
}
