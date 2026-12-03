/**
 *  contentNeeds.ts — the content a script's code names, to fetch before its run.
 *
 *  A run is synchronous, so the app fetches what a script reads up front and hands it in
 *  request.content (see AyContentItem): the editor in the browser, the execution worker on the
 *  server. What the code does not name, the run asks for (result.needs) and the app runs again.
 */

import type { AyContentNeed } from './sdkTypes';

/** The content written into the code: the Google Sheets (a URL anywhere, or a bare id passed
 *  to open()), and the make database (make/db) where the code reckons with it: make.db() with
 *  the version it pins, else the latest, also for .product(), .component(), make.estimate(),
 *  make.components() and
 *  what reads the materials (.material('…'), .weight(), .carbon(), materials.rc()). */
export function scanContentNeeds(code: string): AyContentNeed[]
{
    const urls = [...code.matchAll(/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/g)].map((m) => m[1]!);
    const ids = [...code.matchAll(/\.open\(\s*(['"`])([A-Za-z0-9_-]{25,80})\1/g)].map((m) => m[2]!);
    const sheets: AyContentNeed[] = [...new Set([...urls, ...ids])].map((id) => ({ kind: 'google-sheet', id, reason: 'open' }));
    return [...sheets, ...makeDbNeeds(code), ...recordsNeeds(code)];
}

/** The datasets a script reads: every name written into a calc.records('<keeper>/<dataset>'), and
 *  a builder's record laid over a pricing, make.pricing().with('<keeper>/<dataset>', ...). */
export function recordsNeeds(code: string): AyContentNeed[]
{
    const names = [
        ...code.matchAll(/\bcalc\.records\(\s*(['"`])([^'"`]+)\1/g),
        ...code.matchAll(/\.with\(\s*(['"`])([^'"`\s]+\/[^'"`\s]+)\1/g),
    ].map((m) => datasetId(m[2]!));
    return [...new Set(names)].filter((id): id is string => id !== null)
        .map((id) => ({ kind: 'records', id, reason: 'records' }));
}

/** A dataset's id as content: '<keeper>/<dataset>', lowercase and without spaces, so the
 *  name in a script, the one a fulfillment was given and the stored one meet. Null when the
 *  name is not a keeper and a dataset. */
export function datasetId(name: string): string | null
{
    const [keeper, dataset, ...rest] = String(name ?? '').split('/').map((part) => part.trim().toLowerCase().replace(/\s+/g, '_'));
    return (keeper && dataset && rest.length === 0) ? `${keeper}/${dataset}` : null;
}

/** The make database a script reckons with: each version make.db('…') pins, and the latest
 *  where it calls make.db() without one or uses what reads it. */
export function makeDbNeeds(code: string): AyContentNeed[]
{
    const pinned = [...code.matchAll(/\bmake\.db\(\s*(['"`])([0-9]{4}-[0-9]{2}-[0-9]{2}\.[0-9]+|latest)\1\s*\)/g)].map((m) => m[2]!);
    // and the materials: their properties (weight, λ, CO2) come from it too
    const latest = /\bmake\.db\(\s*\)|\bmake\.components\(\s*\)|\bmake\.estimate\(|\bmake\.(parts|settings|pricing|componentData)\(|\.product\(\s*['"`[]|\.component\(\s*['"`]|\.material\(\s*['"`]|\.(weight|carbon|materialTotals)\(\s*\)|\bmaterials\.(rc|get|all|resolve)\(/.test(code) ? ['latest'] : [];
    return [...new Set([...pinned, ...latest])].map((id) => ({ kind: 'make-db', id, reason: 'make.db' }));
}
