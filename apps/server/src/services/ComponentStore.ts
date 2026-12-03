/**
 * services/ComponentStore.ts — the parts a component script published per preset (table
 * `components`, see db/schema.ts), made by services/ComponentParts.ts.
 *
 * A version's rows are replaced as a whole: publishing a version again makes all of its presets
 * again, so a preset the script no longer has is gone too.
 */

import { and, eq } from 'drizzle-orm';

import type { ComponentData } from '@archiyou/core/src/make/parts/component';
import { uuid4 } from '@archiyou/core/src/utils';

import { db } from '../db/client';
import { components, type ComponentRow } from '../db/schema';

/** The version a component's data belongs to */
export interface ComponentVersion
{
  author: string;
  fileId: string;
  versionId: string;
  version: string | null;
  script: string;
}

/** A published component, as GET /components hands it out */
export interface PublishedComponent
{
  author: string;
  script: string;
  version: string | null;
  versionId: string;
  preset: string;
  component: string;
  label: string;
  variantOf: string;
  unit: string;
  measures: Record<string, number>;
  makeDb: string;
  parts: Record<string, unknown>;
  summary: Record<string, unknown>;
  created: string;
}

export class ComponentStore
{
  /** Replace what a version published: its rows, one per preset */
  async replace(version: ComponentVersion, data: Array<ComponentData>): Promise<Array<ComponentRow>>
  {
    const rows = data.filter((d) => d.component).map((d) => ({
      id: uuid4(),
      author: version.author.toLowerCase(),
      fileId: version.fileId,
      versionId: version.versionId,
      version: version.version,
      script: version.script,
      preset: d.preset ?? '',
      component: d.component!,
      label: d.label ?? '',
      variantOf: d.variantOf ?? '',
      unit: d.unit,
      measures: d.measures as unknown as Record<string, number>,
      parts: d.parts as unknown as Record<string, unknown>,
      summary: d.summary as unknown as Record<string, unknown>,
      makeDb: d.makeDb,
    }));
    return await db.transaction(async (tx) =>
    {
      await tx.delete(components).where(eq(components.versionId, version.versionId));
      return rows.length ? await tx.insert(components).values(rows).returning() : [];
    });
  }

  /** What a version published, every preset, or the one asked for ('' for none) */
  async forVersion(versionId: string, preset?: string): Promise<Array<PublishedComponent>>
  {
    const where = preset === undefined ? eq(components.versionId, versionId) : and(eq(components.versionId, versionId), eq(components.preset, preset));
    return (await db.select().from(components).where(where).orderBy(components.preset)).map(toPublished);
  }
}

export function toPublished(row: ComponentRow): PublishedComponent
{
  return {
    author: row.author, script: row.script, version: row.version, versionId: row.versionId, preset: row.preset,
    component: row.component, label: row.label, variantOf: row.variantOf, unit: row.unit, measures: row.measures,
    makeDb: row.makeDb, parts: row.parts, summary: row.summary, created: row.created.toISOString(),
  };
}

export const componentStore = new ComponentStore();
