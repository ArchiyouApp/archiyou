/**
 * sync-base.ts — the server version a script's local copy was made from, kept WITH the copy.
 *
 * A save tells the server which version (row id and `updated`) the copy was made from, and the
 * server refuses it when the file has a newer one (services/scripts-sync.ts). That only holds
 * when the base belongs to the content it is sent with. Kept apart (one map in localStorage
 * for all copies), it did not: tabs of one browser share localStorage and write their copies
 * and that map at different moments, so a reload could pair an old copy with a newer base,
 * and the old copy's next save went through on top of the newer version.
 *
 * So the base is stored in the same record as the copy (`storedCopy`, read back with
 * `splitStoredCopy`), and in memory beside the Script itself. This module has no imports of
 * its own: state/core.ts loads the stored copies before services/scripts-sync.ts exists.
 */

/** A server version: its row id and when it was saved (ISO) */
export interface SyncBase
{
  id: string;
  updated: string;
}

const KEY = 'syncBase';
const bases = new WeakMap<object, SyncBase>();

function isBase(value: unknown): value is SyncBase
{
  return !!value && typeof value === 'object'
    && typeof (value as SyncBase).id === 'string' && typeof (value as SyncBase).updated === 'string';
}

/** The base of this copy, when it has one */
export function baseOfCopy(script: object | null | undefined): SyncBase | undefined
{
  return script ? bases.get(script) : undefined;
}

/** This copy now matches that server version (after a save, or when the server's was taken) */
export function setBaseOfCopy(script: object | null | undefined, base: SyncBase | undefined): void
{
  if (!script) return;
  if (isBase(base)) bases.set(script, { id: base.id, updated: base.updated });
  else bases.delete(script);
}

/** A copy as it is stored: its data, and its base beside it */
export function storedCopy(script: { toData(): object }): Record<string, unknown>
{
  const data = script.toData() as Record<string, unknown>;
  const base = bases.get(script);
  return base ? { ...data, [KEY]: base } : data;
}

/** A stored copy taken apart: the data to make the Script from, and its base (if stored) */
export function splitStoredCopy(entry: unknown): { data: any; base: SyncBase | undefined }
{
  if (!entry || typeof entry !== 'object' || !(KEY in entry)) return { data: entry, base: undefined };
  const { [KEY]: base, ...data } = entry as Record<string, unknown>;
  return { data, base: isBase(base) ? base : undefined };
}
