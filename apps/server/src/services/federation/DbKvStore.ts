/**
 * DbKvStore — Fedify's key-value store (KvStore) on the `ap_kv` table: the remote keys and
 * documents it caches, and the activities it already handled. In the database rather than in
 * memory so that a restart does not handle an activity twice.
 *
 * A key is a list of strings; it is kept as its JSON, so a prefix of the list is a prefix of
 * the text up to the closing bracket. A row past `expires` reads as absent;
 * `deleteExpired()` clears them out now and then (services/federation/sweep).
 */

import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import type { KvKey, KvStore, KvStoreListEntry, KvStoreSetOptions } from '@fedify/fedify';

import { db } from '../../db/client';
import { apKv } from '../../db/schema';

const keyText = (key: KvKey): string => JSON.stringify(key);

/** Rows that have not expired. */
const live = () => or(isNull(apKv.expires), sql`${apKv.expires} > now()`);

export class DbKvStore implements KvStore
{
  async get<T = unknown>(key: KvKey): Promise<T | undefined>
  {
    const [row] = await db.select({ value: apKv.value }).from(apKv)
      .where(and(eq(apKv.key, keyText(key)), live()))
      .limit(1);
    return row ? (row.value as T) : undefined;
  }

  async set(key: KvKey, value: unknown, options?: KvStoreSetOptions): Promise<void>
  {
    const expires = options?.ttl ? new Date(Date.now() + options.ttl.total({ unit: 'milliseconds' })) : null;
    await db.insert(apKv)
      .values({ key: keyText(key), value: value as object, expires })
      .onConflictDoUpdate({ target: apKv.key, set: { value: value as object, expires } });
  }

  async delete(key: KvKey): Promise<void>
  {
    await db.delete(apKv).where(eq(apKv.key, keyText(key)));
  }

  async *list(prefix?: KvKey): AsyncIterable<KvStoreListEntry>
  {
    const exact = prefix ? keyText(prefix) : null;
    // '["a","b"]' → '["a","b",': what every longer key under it starts with
    const under = exact ? `${exact.slice(0, -1)},` : null;
    const rows = await db.select().from(apKv).where(and(
      live(),
      exact && under ? or(eq(apKv.key, exact), sql`starts_with(${apKv.key}, ${under})`) : undefined,
    ));
    yield* rows.map((row) => ({ key: JSON.parse(row.key) as KvKey, value: row.value }));
  }

  /** Drop what expired. */
  async deleteExpired(): Promise<number>
  {
    const gone = await db.delete(apKv).where(lt(apKv.expires, new Date())).returning({ key: apKv.key });
    return gone.length;
  }
}
