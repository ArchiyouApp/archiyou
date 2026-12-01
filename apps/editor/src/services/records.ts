/**
 * records.ts — a configurator's `record` fulfillments: publishing what the signed-in visitor
 * entered to the author's dataset (POST /records, apps/server/src/routes/records.ts), and
 * getting it back to fill the form again.
 *
 * The run never writes. Publishing runs the script here for the tables the fulfillment
 * exports, and sends the visitor's param values with those tables' rows. Loading puts a
 * record's values back as param values; the script runs again like after any change.
 */

import type { DatasetData, RecordData, RecordVisibilityName } from '@archiyou/types';
import type { ScriptPublishedFulfillmentData } from '@archiyou/core/src/ScriptSchema';
import type { ScriptData, ScriptOutputData } from '@archiyou/core/src/execution/types';
import { fulfillmentExports, recordDataset, recordKey } from '@archiyou/core/src/execution/fulfillment';

import { editorScript } from '../state/core.js';
import { buildConfiguratorRequest, configuratorValues } from '../state/configurator.js';
import { api } from './api.js';
import { runScript } from './execution-service.js';
import { forgetRecords } from './records-content.js';

type Envelope<T> = { success: boolean; data: T; error?: string };

export interface PublishRecordOptions
{
  visibility: RecordVisibilityName;
  /** For a fulfillment with access 'code'. */
  code?: string | null;
}

/** The tables of a run, by name: the rows of every JSON table output. A record keeps data,
 *  not files, so other formats the fulfillment lists are left out. */
export function tablesOf(outputs: ScriptOutputData[]): Record<string, unknown>
{
  return Object.fromEntries(outputs
    .filter((o) => o.path.category === 'tables' && o.path.format === 'json' && o.output !== undefined && o.output !== null)
    .map((o) => [o.path.entityName ?? 'table', o.output]));
}

/** Run the script for the fulfillment's tables and publish the configuration on screen. */
export async function publishRecord(fulfillment: ScriptPublishedFulfillmentData, options: PublishRecordOptions): Promise<RecordData>
{
  const paths = fulfillmentExports(fulfillment).map((e) => e.path)
    .filter((p, i, all) => all.indexOf(p) === i);
  const request = buildConfiguratorRequest(paths);
  const script = request.script as ScriptData | undefined;
  if (!script?.id) throw new Error('This configurator is not published yet');

  const result = paths.length ? await runScript(request) : null;
  if (paths.length && (!result || result.status === 'error'))
  {
    const detail = result?.errors?.[0]?.message ?? result?.messages?.[0]?.message;
    throw new Error(detail ? `The model could not be generated: ${detail}` : 'The model could not be generated.');
  }

  const response = await api.post<Envelope<RecordData>>('/records', {
    versionId: script.id,
    fulfillment: fulfillment.name,
    values: request.params ?? {},
    data: tablesOf(result?.outputs ?? []),
    visibility: options.visibility,
    code: options.code ?? null,
  });
  // a script on this page that reads the dataset sees the new record on its next run
  forgetRecords();
  return response.data;
}

/** The signed-in visitor's own current records in the dataset this fulfillment publishes to. */
export async function myRecords(fulfillment: ScriptPublishedFulfillmentData): Promise<RecordData[]>
{
  const script = editorScript.get();
  if (!script?.author) return [];
  const query = new URLSearchParams({ keeper: script.author, dataset: recordDataset(fulfillment, script.name ?? '') });
  return (await api.get<Envelope<RecordData[]>>(`/records/mine?${query}`)).data;
}

/** The visitor's record for the configuration on screen (the fulfillment's key), if any. */
export function recordForCurrentKey(fulfillment: ScriptPublishedFulfillmentData, records: RecordData[]): RecordData | null
{
  const values = (buildConfiguratorRequest([]).params ?? {}) as Record<string, unknown>;
  const key = recordKey(fulfillment, values);
  return records.find((r) => r.fulfillment === fulfillment.name && r.key === key) ?? null;
}

/** Put a record's values back as the configurator's param values. Values of params the
 *  script no longer has are left out. */
export function loadRecord(record: RecordData): void
{
  const known = new Set(Object.values(editorScript.get()?.params ?? {}).map((p) => p.name));
  const values = Object.fromEntries(Object.entries(record.values).filter(([name]) => known.has(name)));
  configuratorValues.set({ ...configuratorValues.get(), ...values });
}

export async function withdrawRecord(id: string): Promise<void>
{
  await api.delete(`/records/${encodeURIComponent(id)}`);
  forgetRecords();
}

/** A dataset as the signed-in user (or an anonymous visitor) may read it. */
export async function readDataset(keeper: string, dataset: string): Promise<DatasetData>
{
  return (await api.get<Envelope<DatasetData>>(`/datasets/${encodeURIComponent(keeper)}/${encodeURIComponent(dataset)}`)).data;
}
