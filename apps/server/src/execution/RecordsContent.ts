/**
 * RecordsContent — the datasets a server-side run reads with calc.records().
 *
 * The worker is database-free, so it asks the API for them (GET /datasets/:keeper/:dataset),
 * without a token: a server-side run reads PUBLIC records only. Records shared with a keeper
 * and private ones are someone's own; they reach a run only in the browser of who may see
 * them (apps/editor: services/records-content.ts).
 *
 * A fetched dataset is used for `ttlMs`, then asked again, so a new record reaches the runs
 * after it within that time. What cannot be fetched comes back as a problem, never a throw.
 */

import type { AyContentItem, AyContentNeed } from '@archiyou/core/src/modules/sdkTypes';

export class RecordsContent
{
    private kept = new Map<string, { item: AyContentItem; at: number }>();

    constructor(private ttlMs: number, private fetcher: typeof fetch = fetch) {}

    /** The datasets of `needs` as a run's content, by content key. `apiUrl` is where this
     *  server's own API answers (the run's componentLibraryUrl). */
    async resolve(needs: Array<AyContentNeed>, apiUrl: string | undefined): Promise<{ content: Record<string, AyContentItem>; problems: Array<string> }>
    {
        const ids = [...new Set(needs.filter(n => n.kind === 'records').map(n => n.id))];
        if (!ids.length) return { content: {}, problems: [] };
        if (!apiUrl) return { content: {}, problems: ids.map(id => `calc.records('${id}'): this run was not told where the API is`) };

        const outcomes = await Promise.all(ids.map(id => this.one(id, apiUrl)));
        return {
            content: Object.fromEntries(outcomes.flatMap(o => ('item' in o ? [[`records:${o.item.id}`, o.item]] : []))),
            problems: outcomes.flatMap(o => ('problem' in o ? [o.problem] : [])),
        };
    }

    private async one(id: string, apiUrl: string): Promise<{ item: AyContentItem } | { problem: string }>
    {
        const cached = this.kept.get(id);
        if (cached && Date.now() - cached.at < this.ttlMs) return { item: cached.item };
        try
        {
            const [keeper, dataset] = id.split('/');
            const res = await this.fetcher(`${apiUrl.replace(/\/$/, '')}/datasets/${encodeURIComponent(keeper)}/${encodeURIComponent(dataset)}`);
            if (!res.ok) return { problem: `calc.records('${id}'): the API answered ${res.status}` };
            const body = await res.json() as { data?: { revision?: number } };
            const bytes = new TextEncoder().encode(JSON.stringify(body.data ?? { records: [] })).buffer as ArrayBuffer;
            const item: AyContentItem = { kind: 'records', id, bytes, version: `public-${body.data?.revision ?? 0}`, via: 'public' };
            this.kept.set(id, { item, at: Date.now() });
            return { item };
        }
        catch (e)
        {
            return { problem: `calc.records('${id}'): could not fetch the dataset (${(e as Error).message})` };
        }
    }
}
