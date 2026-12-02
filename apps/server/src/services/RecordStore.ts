/**
 * RecordStore — the `records` table: what signed-in visitors published through a
 * configurator's `record` fulfillment (POST /records), grouped into datasets.
 *
 * A dataset is (`keeper`, `dataset`): the keeper is the author of the script that defined it.
 * It holds one current record per owner and key: the highest `rev`. Publishing again adds a
 * revision; withdrawing adds one that says so. Nothing is updated or deleted here, so what a
 * run read at a dataset revision can be found again.
 *
 * Who reads a record is its owner's choice (core's RECORD_VISIBILITIES), applied to the
 * CURRENT record only: an owner who publishes again as private takes the earlier public
 * revision out of everyone else's view.
 *
 *   private   the owner
 *   keeper    the owner and the keeper
 *   public    everyone
 */

import { and, desc, eq, max, sql } from 'drizzle-orm';

import type { DatasetData, RecordData, RecordSummary } from '@archiyou/types';
import type { RecordVisibility } from '@archiyou/core/src/ScriptSchema';
import { uuid4 } from '@archiyou/core/src/utils';

import { db } from '../db/client';
import { records, type RecordRow } from '../db/schema';

export class RecordStoreError extends Error
{
  constructor(message: string, public status = 400)
  {
    super(message);
    this.name = 'RecordStoreError';
  }
}

export interface NewRecord
{
  keeper: string;
  dataset: string;
  owner: string;
  key: string;
  scriptFileId: string;
  scriptVersionId: string;
  scriptVersion: string | null;
  fulfillment: string;
  visibility: RecordVisibility;
  values: Record<string, unknown>;
  data: Record<string, unknown>;
  validUntil?: Date | null;
}

/** Publishing the same key at the same moment twice: the unique index refuses the second,
 *  which then takes the next revision. */
const PUBLISH_ATTEMPTS = 3;

export class RecordStore
{
  /** Add a revision of the owner's record for this key; the first is rev 1. */
  async publish(record: NewRecord): Promise<RecordData>
  {
    return this.addRevision({ ...record, withdrawn: false }, PUBLISH_ATTEMPTS);
  }

  /** Withdraw the owner's current record: a new revision without values, visible to no one
   *  else. Refused when `id` is not the current revision of a record of this owner. */
  async withdraw(owner: string, id: string): Promise<void>
  {
    const [row] = await db.select().from(records).where(and(eq(records.id, id), eq(records.owner, owner.toLowerCase()))).limit(1);
    if (!row) throw new RecordStoreError('Record not found', 404);
    const current = await this.currentOf(row.keeper, row.dataset, row.owner, row.key);
    if (!current || current.id !== row.id) throw new RecordStoreError('This is not the current revision of the record', 409);
    if (current.withdrawn) return;
    await this.addRevision({
      keeper: row.keeper, dataset: row.dataset, owner: row.owner, key: row.key,
      scriptFileId: row.scriptFileId, scriptVersionId: row.scriptVersionId, scriptVersion: row.scriptVersion,
      fulfillment: row.fulfillment, visibility: 'private', values: {}, data: {}, validUntil: null, withdrawn: true,
    }, PUBLISH_ATTEMPTS);
  }

  /** The owner's own current records in a dataset, whatever their visibility. */
  async mine(owner: string, keeper: string, dataset: string): Promise<RecordData[]>
  {
    const me = owner.toLowerCase();
    return (await this.current(keeper, dataset)).filter((r) => r.owner === me).map(toRecordData);
  }

  /** A dataset as `reader` may see it (null: someone not signed in), with its revision: the
   *  highest `seq` of the whole dataset, so it also moves when a record leaves the reader's view. */
  async dataset(keeper: string, dataset: string, reader: string | null): Promise<DatasetData>
  {
    const k = keeper.toLowerCase();
    const who = reader?.toLowerCase() ?? null;
    const [head] = await db.select({ seq: max(records.seq) }).from(records)
      .where(and(eq(records.keeper, k), eq(records.dataset, dataset)));
    const visible = (await this.current(k, dataset)).filter((r) =>
      r.visibility === 'public'
      || (!!who && r.owner === who)
      || (!!who && r.visibility === 'keeper' && who === k));
    return {
      keeper: k,
      dataset,
      revision: Number(head?.seq ?? 0),
      records: visible.map(toRecordData),
    };
  }

  /** Every dataset there is, for the operator: its size and when it last changed. */
  async datasets(): Promise<Array<{ keeper: string; dataset: string; records: number; owners: number; updated: string | null }>>
  {
    const rows = await db.select({
      keeper: records.keeper,
      dataset: records.dataset,
      records: sql<number>`count(distinct (${records.owner}, ${records.key}))`,
      owners: sql<number>`count(distinct ${records.owner})`,
      updated: max(records.created),
    }).from(records).groupBy(records.keeper, records.dataset).orderBy(records.keeper, records.dataset);
    return rows.map((r) => ({
      keeper: r.keeper, dataset: r.dataset, records: Number(r.records), owners: Number(r.owners),
      updated: r.updated ? new Date(r.updated).toISOString() : null,
    }));
  }

  /** The current record of every owner and key of a dataset, withdrawn ones too, for the
   *  operator: who published what and when. Not the values: a private record stays its owner's. */
  async overview(keeper: string, dataset: string): Promise<RecordSummary[]>
  {
    return (await this.latest(keeper, dataset)).map((r) => ({
      id: r.id,
      owner: r.owner,
      key: r.key,
      rev: r.rev,
      version: r.scriptVersion,
      fulfillment: r.fulfillment,
      visibility: r.visibility,
      withdrawn: r.withdrawn,
      tables: Object.keys(r.data ?? {}),
      created: r.created.toISOString(),
    }));
  }

  /** The current, not withdrawn record of every (owner, key) of a dataset. */
  private async current(keeper: string, dataset: string): Promise<RecordRow[]>
  {
    return (await this.latest(keeper, dataset)).filter((r) => !r.withdrawn);
  }

  /** The newest revision of every (owner, key) of a dataset, in the order they came. */
  private async latest(keeper: string, dataset: string): Promise<RecordRow[]>
  {
    const rows = await db.select().from(records)
      .where(and(eq(records.keeper, keeper.toLowerCase()), eq(records.dataset, dataset)))
      .orderBy(desc(records.rev));
    // Newest first: the first row seen per (owner, key) is the current one
    const latest = rows.reduce((found, row) =>
    {
      const id = `${row.owner}\u0000${row.key}`;
      return found.has(id) ? found : found.set(id, row);
    }, new Map<string, RecordRow>());
    return [...latest.values()].sort((a, b) => a.seq - b.seq);
  }

  private async currentOf(keeper: string, dataset: string, owner: string, key: string): Promise<RecordRow | null>
  {
    const [row] = await db.select().from(records)
      .where(and(eq(records.keeper, keeper), eq(records.dataset, dataset), eq(records.owner, owner), eq(records.key, key)))
      .orderBy(desc(records.rev)).limit(1);
    return row ?? null;
  }

  private async addRevision(record: NewRecord & { withdrawn: boolean }, attempts: number): Promise<RecordData>
  {
    const keeper = record.keeper.toLowerCase();
    const owner = record.owner.toLowerCase();
    const current = await this.currentOf(keeper, record.dataset, owner, record.key);
    try
    {
      const [row] = await db.insert(records).values({
        id: uuid4(),
        keeper,
        dataset: record.dataset,
        owner,
        key: record.key,
        rev: (current?.rev ?? 0) + 1,
        scriptFileId: record.scriptFileId,
        scriptVersionId: record.scriptVersionId,
        scriptVersion: record.scriptVersion,
        fulfillment: record.fulfillment,
        visibility: record.visibility,
        withdrawn: record.withdrawn,
        values: record.values,
        data: record.data,
        validUntil: record.validUntil ?? null,
        created: new Date(),
      }).returning();
      return toRecordData(row);
    }
    catch (err)
    {
      // Someone took this revision in the meantime (the unique index): take the next
      if (attempts > 1 && /records_revision|unique/i.test(String((err as Error)?.message ?? err)))
      {
        return this.addRevision(record, attempts - 1);
      }
      throw err;
    }
  }
}

function toRecordData(row: RecordRow): RecordData
{
  return {
    id: row.id,
    owner: row.owner,
    key: row.key,
    rev: row.rev,
    version: row.scriptVersion,
    versionId: row.scriptVersionId,
    fulfillment: row.fulfillment,
    visibility: row.visibility,
    validUntil: row.validUntil ? row.validUntil.toISOString() : null,
    created: row.created.toISOString(),
    values: row.values ?? {},
    data: row.data ?? {},
  };
}

export const recordStore = new RecordStore();
