/**
 * records-content — the datasets a run reads with calc.records().
 *
 * The server keeps them (apps/server: services/RecordStore.ts, GET /datasets/:keeper/:dataset);
 * the browser fetches the one a script names before its run, as it fetches the make database.
 * The server decides what this reader may see: public records for anyone, the signed-in user's
 * own, and for the dataset's keeper those shared with the keeper. So what is fetched is the
 * reader's view, never more, and it is kept per reader.
 *
 * A dataset changes whenever someone publishes: a fetched one is used for KEEP_MS, then asked
 * again. Publishing or withdrawing in this browser forgets it at once (forgetRecords).
 */
import type { AyContentItem, AyContentNeed } from '@archiyou/core/src/modules/sdkTypes';

import { authService } from './auth-service.js';

const API_BASE = (import.meta.env.SERVER_API_BASE_URL as string | undefined) ?? '';
const KEEP_MS = 30_000;

const kept = new Map<string, { item: AyContentItem; at: number }>();

/** Forget what was fetched, so the next run reads the datasets again. */
export function forgetRecords(): void
{
  kept.clear();
}

/** The datasets of `needs` by content key; what cannot be had comes back as a problem message. */
export async function resolveRecords(needs: AyContentNeed[]): Promise<{ content: Record<string, AyContentItem>; problems: string[] }>
{
  const ids = [...new Set(needs.filter((n) => n.kind === 'records').map((n) => n.id))];
  if (!ids.length) return { content: {}, problems: [] };

  const token = await authService.getToken();
  const outcomes = await Promise.all(ids.map(async (id) =>
  {
    // per reader: a signed-in user sees more than a visitor does
    const slot = `${token ? 'user' : 'anonymous'}|${id}`;
    const cached = kept.get(slot);
    if (cached && Date.now() - cached.at < KEEP_MS) return { item: cached.item };
    try
    {
      const [keeper, dataset] = id.split('/');
      const res = await fetch(`${API_BASE}/datasets/${encodeURIComponent(keeper)}/${encodeURIComponent(dataset)}`,
        { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!res.ok) return { problem: `calc.records('${id}'): the server answered ${res.status}` };
      const body = await res.json() as { data?: { revision?: number } };
      const bytes = new TextEncoder().encode(JSON.stringify(body.data ?? { records: [] })).buffer as ArrayBuffer;
      const item: AyContentItem = { kind: 'records', id, bytes, version: `${token ? 'user' : 'anonymous'}-${body.data?.revision ?? 0}`, via: 'public' };
      kept.set(slot, { item, at: Date.now() });
      return { item };
    }
    catch (e)
    {
      return { problem: `calc.records('${id}'): could not fetch the dataset (${(e as Error).message})` };
    }
  }));
  return {
    content: Object.fromEntries(outcomes.flatMap((o) => ('item' in o && o.item ? [[`records:${o.item.id}`, o.item]] : []))),
    problems: outcomes.flatMap((o) => ('problem' in o && o.problem ? [o.problem] : [])),
  };
}
