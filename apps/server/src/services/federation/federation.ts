/**
 * federation — the site's one fediverse account, `@community@<host>` (plans/COMMUNITY.md, M5),
 * built on Fedify: WebFinger, NodeInfo, HTTP signatures and delivery are Fedify's; this file
 * says what the actor is and does.
 *
 *   /ap/actor/community             the actor: a Service, "Archiyou community"
 *   /ap/actor/community/inbox       Follow, Undo, Create (replies), Delete
 *   /ap/inbox                       the shared inbox, the same listeners
 *   /ap/actor/community/outbox      its posts, newest first
 *   /ap/actor/community/followers   who follows it (delivery goes to their shared inbox)
 *   /ap/notes/{id}                  one post (services/federation/posts)
 *   /ap/nodeinfo/2.1                what this server is
 *
 * Key pairs (RSA for HTTP signatures, Ed25519 for object proofs) are made the first time they
 * are needed and kept in `ap_keys`. Deliveries go through Fedify's in-process queue: they are
 * retried while the server runs, not across a restart.
 */

import {
  createFederation, exportJwk, generateCryptoKeyPair, importJwk, InProcessMessageQueue,
  type Federation, type FederationOptions,
} from '@fedify/fedify';
import { Accept, Create, Delete, Endpoints, Follow, Image, Note, Service, Undo } from '@fedify/vocab';
import { asc, count, eq } from 'drizzle-orm';

import { uuid4 } from '@archiyou/core/src/utils';

import { config } from '../../config';
import { db } from '../../db/client';
import { apFollowers, apKeys } from '../../db/schema';
import { communityStore } from '../CommunityStore';
import { DbKvStore } from './DbKvStore';
import { forgetNote, takeNote, type InboxOptions } from './inbox';
import { countPosts, createFor, noteFor, postById, postsPage } from './posts';

const ALGORITHMS = ['RSASSA-PKCS1-v1_5', 'Ed25519'] as const;
const OUTBOX_PAGE = 20;

export const AP_PATHS = {
  actor: '/ap/actor/{identifier}',
  inbox: '/ap/actor/{identifier}/inbox',
  sharedInbox: '/ap/inbox',
  outbox: '/ap/actor/{identifier}/outbox',
  followers: '/ap/actor/{identifier}/followers',
  note: '/ap/notes/{id}',
  nodeinfo: '/ap/nodeinfo/2.1',
} as const;

/** The actor's key pairs, made and stored the first time. */
async function keyPairs(identifier: string): Promise<CryptoKeyPair[]>
{
  const stored = await db.select().from(apKeys).where(eq(apKeys.identifier, identifier));
  const missing = ALGORITHMS.filter((a) => !stored.some((s) => s.algorithm === a));
  await Promise.all(missing.map(async (algorithm) =>
  {
    const pair = await generateCryptoKeyPair(algorithm);
    // Two first requests at once: the one that stored first wins, the other reads it back
    await db.insert(apKeys).values({
      identifier,
      algorithm,
      privateKey: await exportJwk(pair.privateKey),
      publicKey: await exportJwk(pair.publicKey),
    }).onConflictDoNothing();
  }));
  const rows = missing.length ? await db.select().from(apKeys).where(eq(apKeys.identifier, identifier)) : stored;
  return Promise.all(ALGORITHMS.map(async (algorithm) =>
  {
    const row = rows.find((r) => r.algorithm === algorithm)!;
    return {
      privateKey: await importJwk(row.privateKey as JsonWebKey, 'private'),
      publicKey: await importJwk(row.publicKey as JsonWebKey, 'public'),
    };
  }));
}

/** The site's fediverse account, with Fedify. `overrides` are for tests (their own store,
 *  no queue, local addresses). */
export function createCommunityFederation(overrides: Partial<FederationOptions<void>> = {}, inbox: InboxOptions = {}): Federation<void>
{
  const handle = config.activitypub.handle;
  const frontend = config.frontendUrl.replace(/\/+$/, '');

  const federation = createFederation<void>({
    kv: new DbKvStore(),
    queue: new InProcessMessageQueue(),
    origin: frontend,
    userAgent: { software: 'Archiyou', url: frontend },
    ...overrides,
  });

  federation
    .setActorDispatcher(AP_PATHS.actor, async (ctx, identifier) =>
    {
      if (identifier !== handle) return null;
      const keys = await ctx.getActorKeyPairs(identifier);
      return new Service({
        id: ctx.getActorUri(identifier),
        preferredUsername: identifier,
        name: 'Archiyou community',
        summary: '<p>Open designs from Archiyou: change them to your size, build them, and show what you made. '
          + 'Every new design and version is posted here; reply to a post to ask its author something, or with photos of your build.</p>',
        url: new URL(`${frontend}/community`),
        icon: new Image({ url: new URL(`${frontend}/img/archiyou_logo_header.png`), mediaType: 'image/png' }),
        inbox: ctx.getInboxUri(identifier),
        outbox: ctx.getOutboxUri(identifier),
        followers: ctx.getFollowersUri(identifier),
        endpoints: new Endpoints({ sharedInbox: ctx.getInboxUri() }),
        publicKey: keys[0]?.cryptographicKey,
        assertionMethods: keys.map((k) => k.multikey),
        manuallyApprovesFollowers: false,
        discoverable: true,
      });
    })
    .setKeyPairsDispatcher(async (_ctx, identifier) => (identifier === handle ? keyPairs(identifier) : []));

  federation
    .setFollowersDispatcher(AP_PATHS.followers, async (_ctx, identifier) =>
    {
      if (identifier !== handle) return null;
      const rows = await db.select().from(apFollowers).orderBy(asc(apFollowers.created));
      return {
        items: rows.map((r) => ({
          id: new URL(r.actorId),
          inboxId: new URL(r.inbox),
          endpoints: r.sharedInbox ? { sharedInbox: new URL(r.sharedInbox) } : null,
        })),
      };
    })
    .setCounter(async (_ctx, identifier) =>
    {
      if (identifier !== handle) return null;
      const [res] = await db.select({ n: count() }).from(apFollowers);
      return Number(res?.n ?? 0);
    });

  federation
    .setOutboxDispatcher(AP_PATHS.outbox, async (ctx, identifier, cursor) =>
    {
      if (identifier !== handle || cursor === null) return null;
      const offset = Math.max(Number(cursor) || 0, 0);
      const page = await postsPage(offset, OUTBOX_PAGE);
      const total = await countPosts();
      return {
        items: page.map(({ post, design }) => createFor(ctx, post, design)),
        nextCursor: offset + OUTBOX_PAGE < total ? String(offset + OUTBOX_PAGE) : null,
      };
    })
    .setFirstCursor(() => '0')
    .setCounter(async (_ctx, identifier) => (identifier === handle ? countPosts() : null));

  federation.setObjectDispatcher(Note, AP_PATHS.note, async (ctx, values) =>
  {
    const post = await postById(values.id);
    const design = post ? await communityStore.getDesignByFile(post.scriptFileId) : null;
    return post && design ? noteFor(ctx, post, design) : null;
  });

  federation.setNodeInfoDispatcher(AP_PATHS.nodeinfo, async () => ({
    software: { name: 'archiyou', version: '1.0.0', homepage: new URL(frontend) },
    protocols: ['activitypub'],
    openRegistrations: true,
    usage: { users: { total: 1 }, localPosts: await countPosts(), localComments: 0 },
  }));

  federation
    .setInboxListeners(AP_PATHS.inbox, AP_PATHS.sharedInbox)
    .on(Follow, async (ctx, follow) =>
    {
      if (!follow.id || !follow.objectId) return;
      const target = ctx.parseUri(follow.objectId);
      if (target?.type !== 'actor' || target.identifier !== handle) return;
      const follower = await follow.getActor(ctx);
      if (!follower?.id || !follower.inboxId) return;
      const values = {
        inbox: follower.inboxId.href,
        sharedInbox: follower.endpoints?.sharedInbox?.href ?? null,
        followId: follow.id.href,
      };
      await db.insert(apFollowers).values({ actorId: follower.id.href, ...values })
        .onConflictDoUpdate({ target: apFollowers.actorId, set: values });
      await ctx.sendActivity({ identifier: handle }, follower, new Accept({
        id: new URL(`#accepts/${uuid4()}`, ctx.getActorUri(handle)),
        actor: ctx.getActorUri(handle),
        object: follow,
      }));
    })
    .on(Undo, async (ctx, undo) =>
    {
      const object = await undo.getObject(ctx);
      if (!(object instanceof Follow) || !undo.actorId || object.actorId?.href !== undo.actorId.href) return;
      await db.delete(apFollowers).where(eq(apFollowers.actorId, undo.actorId.href));
    })
    .on(Create, async (ctx, create) =>
    {
      const object = await create.getObject(ctx);
      if (object instanceof Note) await takeNote(ctx, object, create.actorId, inbox);
    })
    .on(Delete, async (_ctx, del) =>
    {
      if (!del.objectId || !del.actorId) return;
      // The account itself is gone: it follows no more
      if (del.objectId.href === del.actorId.href)
      {
        await db.delete(apFollowers).where(eq(apFollowers.actorId, del.actorId.href));
        return;
      }
      await forgetNote(del.objectId, del.actorId);
    });

  return federation;
}

let instance: Federation<void> | null = null;

/** The server's federation, made once. */
export function communityFederation(): Federation<void>
{
  instance ??= createCommunityFederation();
  return instance;
}
