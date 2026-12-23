/**
 * services/PresetSnapshotStore.ts — what a script version gave at each of its presets when it
 * ran once at a publish or share (table `script_preset_snapshots`, see db/schema.ts), made by
 * services/PresetSnapshots.ts.
 *
 * A version's rows are replaced as a whole: publishing a version again makes all of its presets
 * again, so a preset the script no longer has is gone too. No rows: not made (yet).
 */

import { and, eq } from 'drizzle-orm';

import type { ComponentData, SnapshotStatus } from '@archiyou/core/src/make/parts/component';
import type { AnchorPlace } from '@archiyou/core/src/modeler/anchors';
import { uuid4 } from '@archiyou/core/src/utils';

import { db } from '../db/client';
import { scriptPresetSnapshots, type PresetSnapshotRow } from '../db/schema';

/** The version a snapshot is of */
export interface SnapshotVersion
{
  author: string;
  fileId: string;
  versionId: string;
  version: string | null;
  script: string;
  /** Mark of the code that ran (core's designCodeMark()) */
  code: string;
}

/** What one preset gave; `data` when the script is a component at that preset */
export interface PresetSnapshotInput
{
  /** '' for the script at its defaults */
  preset: string;
  status: SnapshotStatus;
  error?: string | null;
  label?: string;
  variantOf?: string;
  data?: ComponentData | null;
  bbox?: number[] | null;
  metrics?: Record<string, string | number> | null;
  anchors?: Record<string, AnchorPlace> | null;
}

/** A snapshot, as GET /snapshots hands it out */
export interface PresetSnapshot
{
  author: string;
  script: string;
  version: string | null;
  versionId: string;
  preset: string;
  status: SnapshotStatus;
  error: string | null;
  component: string | null;
  label: string;
  variantOf: string;
  unit: string | null;
  measures: Record<string, number> | null;
  makeDb: string | null;
  parts: Record<string, unknown> | null;
  summary: Record<string, unknown> | null;
  bbox: number[] | null;
  metrics: Record<string, string | number> | null;
  anchors: Record<string, AnchorPlace> | null;
  created: string;
}

export class PresetSnapshotStore
{
  /** Replace what a version has: its rows, one per preset */
  async replace(version: SnapshotVersion, snapshots: Array<PresetSnapshotInput>): Promise<Array<PresetSnapshotRow>>
  {
    const rows = snapshots.map(({ data, ...s }) => ({
      id: uuid4(),
      author: version.author.toLowerCase(),
      fileId: version.fileId,
      versionId: version.versionId,
      version: version.version,
      script: version.script,
      code: version.code,
      preset: s.preset,
      status: s.status,
      error: s.error ?? null,
      component: data?.component ?? null,
      label: data?.label || s.label || '',
      variantOf: data?.variantOf || s.variantOf || '',
      unit: data?.unit ?? null,
      measures: (data?.measures ?? null) as unknown as Record<string, number> | null,
      parts: (data?.parts ?? null) as unknown as Record<string, unknown> | null,
      summary: (data?.summary ?? null) as unknown as Record<string, unknown> | null,
      makeDb: data?.makeDb ?? null,
      bbox: s.bbox ?? null,
      metrics: s.metrics ?? null,
      anchors: s.anchors ?? null,
    }));
    return await db.transaction(async (tx) =>
    {
      await tx.delete(scriptPresetSnapshots).where(eq(scriptPresetSnapshots.versionId, version.versionId));
      return rows.length ? await tx.insert(scriptPresetSnapshots).values(rows).returning() : [];
    });
  }

  /** What a version has, every preset, or the one asked for ('' for the script at its defaults) */
  async forVersion(versionId: string, preset?: string): Promise<Array<PresetSnapshot>>
  {
    const ofVersion = eq(scriptPresetSnapshots.versionId, versionId);
    const where = preset === undefined ? ofVersion : and(ofVersion, eq(scriptPresetSnapshots.preset, preset));
    return (await db.select().from(scriptPresetSnapshots).where(where).orderBy(scriptPresetSnapshots.preset)).map(toSnapshot);
  }

  /** Whether a version has snapshots that were made, of this code */
  async hasMade(versionId: string, code: string): Promise<boolean>
  {
    const made = await db.select({ id: scriptPresetSnapshots.id }).from(scriptPresetSnapshots)
      .where(and(eq(scriptPresetSnapshots.versionId, versionId), eq(scriptPresetSnapshots.code, code), eq(scriptPresetSnapshots.status, 'made'))).limit(1);
    return made.length > 0;
  }

  /** Everything of a file, when it is deleted */
  async remove(author: string, fileId: string): Promise<void>
  {
    await db.delete(scriptPresetSnapshots)
      .where(and(eq(scriptPresetSnapshots.author, author.toLowerCase()), eq(scriptPresetSnapshots.fileId, fileId)));
  }
}

function toSnapshot(row: PresetSnapshotRow): PresetSnapshot
{
  return {
    author: row.author, script: row.script, version: row.version, versionId: row.versionId, preset: row.preset,
    status: row.status, error: row.error, component: row.component, label: row.label, variantOf: row.variantOf, unit: row.unit,
    measures: row.measures, makeDb: row.makeDb, parts: row.parts, summary: row.summary, bbox: row.bbox, metrics: row.metrics, anchors: row.anchors,
    created: row.created.toISOString(),
  };
}

export const presetSnapshotStore = new PresetSnapshotStore();
