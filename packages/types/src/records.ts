/**
 * Records — the wire shapes of what a signed-in visitor publishes through a configurator's
 * `record` fulfillment (POST /records, apps/server/src/routes/records.ts) and of a dataset
 * as a run reads it (GET /datasets/:keeper/:dataset, calc.records() in a script).
 */

/** Who reads a record: its owner, also the dataset's keeper, or everyone. The same values
 *  as core's RECORD_VISIBILITIES. */
export type RecordVisibilityName = 'private' | 'keeper' | 'public';

/** One record: the current revision of what `owner` published for `key`. */
export interface RecordData
{
  id: string;
  /** The handle of who published it. */
  owner: string;
  /** What the record is about within the dataset (a component); '' when the form has no key. */
  key: string;
  /** 1 for the first time this owner published this key, then counting up. */
  rev: number;
  /** The script version it was made with ('1.2.0'), and that version's id. */
  version: string | null;
  versionId: string;
  /** The fulfillment's name. */
  fulfillment: string;
  visibility: RecordVisibilityName;
  /** ISO; null when the owner set no end date. */
  validUntil: string | null;
  /** ISO */
  created: string;
  /** The param values the owner entered. */
  values: Record<string, unknown>;
  /** The tables the run made of them, by table name: an array of rows each. */
  data: Record<string, unknown>;
}

/** A dataset as one reader may see it. */
export interface DatasetData
{
  /** The author of the script the dataset belongs to. */
  keeper: string;
  dataset: string;
  /** Goes up with every record published or withdrawn; 0 for a dataset without records. */
  revision: number;
  records: RecordData[];
}

/** POST /records */
export interface PublishRecordRequest
{
  versionId: string;
  /** The record fulfillment's name. */
  fulfillment: string;
  values: Record<string, unknown>;
  /** The run's tables, by name. */
  data?: Record<string, unknown> | null;
  visibility: RecordVisibilityName;
  /** ISO date; optional. */
  validUntil?: string | null;
  /** For a fulfillment with access 'code'. */
  code?: string | null;
}

/** A dataset in the operator's list (GET /admin/records). */
export interface DatasetSummary
{
  keeper: string;
  dataset: string;
  /** Current records, withdrawn ones included. */
  records: number;
  owners: number;
  /** ISO */
  updated: string | null;
}

/** One current record in the operator's view of a dataset (GET /admin/records/:keeper/:dataset):
 *  who published what and when, not what it says. */
export interface RecordSummary
{
  id: string;
  owner: string;
  key: string;
  rev: number;
  version: string | null;
  fulfillment: string;
  visibility: RecordVisibilityName;
  withdrawn: boolean;
  /** The names of the tables it holds. */
  tables: string[];
  /** ISO */
  created: string;
}
