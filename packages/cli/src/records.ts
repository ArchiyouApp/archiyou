/**
 *  Records: the datasets a script reads with $records(), and `run --publish`.
 *
 *  A run never writes and never fetches: the datasets it reads are given to it as content,
 *  fetched here from an Archiyou server (--api, or ARCHIYOU_API), as the editor and the server's
 *  worker do. With ARCHIYOU_TOKEN (a signed-in user's token) the reader is that user, who also
 *  sees their own records and, as a dataset's keeper, those shared with the keeper; without it
 *  the public records.
 *
 *  `--publish <fulfillment>[:visibility]` is the Publish button of a configurator, for a script
 *  run here: the run's param values and the tables the record fulfillment names are sent to the
 *  server (POST /records) as the token's user. So a pipeline script that reads one dataset can
 *  publish its result as another. The script is a .json as the server keeps it: a record
 *  belongs to a published version.
 */

import type { Args } from './common';

const TIMEOUT_MS = 30_000;
const VISIBILITIES = ['private', 'keeper', 'public'];

export interface PublishSpec { fulfillment: string; visibility?: string }

/** The server: --api, else ARCHIYOU_API; without the trailing slash */
export function apiBase(args: Args): string | undefined
{
    const url = (args.values.api?.[0] ?? process.env.ARCHIYOU_API ?? '').trim().replace(/\/+$/, '');
    if (url && !/^https?:\/\//.test(url)) { throw new Error(`--api takes the URL of an Archiyou server, as in https://api.archiyou.com, got "${url}"`); }
    return url || undefined;
}

/** Where the app is served from, as the server's FRONTEND_URL: what a root-relative image in a
 *  script resolves against, like the title block's default logo ('/img/archiyou_logo_header.png').
 *  --app, else ARCHIYOU_APP, else the origin of --api, else the app at next.archiyou.com */
export function appBase(args: Args): string
{
    const given = (args.values.app?.[0] ?? process.env.ARCHIYOU_APP ?? '').trim().replace(/\/+$/, '');
    if (given && !/^https?:\/\//.test(given)) { throw new Error(`--app takes the URL of an Archiyou app, as in https://next.archiyou.com, got "${given}"`); }
    const api = apiBase(args);
    return given || (api ? new URL(api).origin : 'https://next.archiyou.com');
}

/** `--publish times` or `--publish times:public` */
export function parsePublish(spec: string | undefined): PublishSpec | undefined
{
    if (spec === undefined) { return undefined; }
    const at = spec.lastIndexOf(':');
    const visibility = at > 0 && VISIBILITIES.includes(spec.slice(at + 1)) ? spec.slice(at + 1) : undefined;
    const fulfillment = (visibility ? spec.slice(0, at) : spec).trim();
    if (!fulfillment) { throw new Error(`--publish takes the name of a record fulfillment, and who reads it: times:public (${VISIBILITIES.join(', ')})`); }
    return { fulfillment, visibility };
}

function headers(): Record<string, string>
{
    const token = process.env.ARCHIYOU_TOKEN?.trim();
    return token ? { Authorization: `Bearer ${token}` } : {};
}

const datasets = new Map<string, Promise<any>>();

/** The datasets by id ('<keeper>/<dataset>'), keyed as request.content wants them, fetched once
 *  per process. One the server does not give is left out: the run then says what it misses. */
export async function recordsContent(api: string | undefined, ids: Array<string>): Promise<Record<string, any>>
{
    if (!api || !ids.length) { return {}; }
    const fetchOne = async (id: string) =>
    {
        try
        {
            const [keeper, dataset] = id.split('/');
            const res = await fetch(`${api}/datasets/${encodeURIComponent(keeper)}/${encodeURIComponent(dataset ?? '')}`, { headers: headers(), signal: AbortSignal.timeout(TIMEOUT_MS) });
            if (!res.ok) { return null; }
            const data = (await res.json() as any)?.data ?? { records: [] };
            return { kind: 'records', id, bytes: new TextEncoder().encode(JSON.stringify(data)).buffer, version: String(data.revision ?? 0), via: 'public' };
        }
        catch { return null; }
    };
    const items = await Promise.all(ids.map(id =>
    {
        if (!datasets.has(id)) { datasets.set(id, fetchOne(id)); }
        return datasets.get(id)!;
    }));
    return Object.fromEntries(items.filter(Boolean).map(item => [`records:${item.id}`, item]));
}

/** The record fulfillment of a stored script under this name; an Error that says what there is */
export function recordFulfillment(stored: Record<string, any> | undefined, name: string): Record<string, any>
{
    if (!stored?.id) { throw new Error('--publish needs the script as the server keeps it (a .json with its id): a record belongs to a published version'); }
    const records: Array<Record<string, any>> = (stored.published?.fulfillments ?? []).filter((f: any) => f?.category === 'record');
    const found = records.find(f => f.name === name) ?? records.find(f => String(f.name).toLowerCase() === name.toLowerCase());
    if (!found) { throw new Error(`--publish: this script has no record fulfillment "${name}"${records.length ? `; it has: ${records.map(f => f.name).join(', ')}` : ' (publish it with one of the type Record)'}`); }
    return found;
}

/** The output paths of the tables a record fulfillment keeps: its JSON table exports */
export function recordTablePaths(fulfillment: Record<string, any>): Array<string>
{
    return [...new Set<string>((fulfillment.exports ?? []).filter((path: string) => /\/tables\/[^/]+\/json(\?.*)?$/.test(path)))];
}

/** The tables of a run by name: the rows of every JSON table output (as the editor gathers them) */
export function tablesOf(outputs: Array<any>): Record<string, unknown>
{
    return Object.fromEntries(outputs
        .filter(o => o.path?.category === 'tables' && o.path?.format === 'json' && o.output !== undefined && o.output !== null)
        .map(o => [o.path.entityName ?? 'table', o.output]));
}

/** Publish a run as a record; what the server made of it, or an Error with its answer */
export async function publishRecord(api: string | undefined, stored: Record<string, any>, fulfillment: Record<string, any>, visibility: string | undefined,
    values: Record<string, unknown>, data: Record<string, unknown>): Promise<Record<string, any>>
{
    if (!api) { throw new Error('--publish needs the server: --api <url> or ARCHIYOU_API'); }
    if (!process.env.ARCHIYOU_TOKEN?.trim()) { throw new Error('--publish needs who publishes: ARCHIYOU_TOKEN, the token of a signed-in user'); }
    const res = await fetch(`${api}/records`, {
        method: 'POST',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionId: stored.id, fulfillment: fulfillment.name, values, data, visibility: visibility ?? 'private' }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.json().catch(() => null) as any;
    if (!res.ok || !body?.success) { throw new Error(`--publish: the server answered ${res.status}${body?.error ? `: ${body.error}` : ''}`); }
    // the next read of the dataset in this process sees it
    datasets.clear();
    return body.data;
}
