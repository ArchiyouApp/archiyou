/**
 *  The reference an agent reads while modelling: the API, the guide and tutorials, the example
 *  scripts. Each lookup answers with text and needs no kernel, so it answers instantly.
 *
 *  Two readers: the command line (lookup.ts prints these) and the MCP server of the app
 *  (apps/server/src/mcp), which hands the same text to a connected assistant. So nothing here
 *  prints, and how to ask for more is worded by the caller (`archiyou api`, or a tool's name).
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

/** Where the reference lives on disk */
export interface ReferencePaths
{
    api: string;
    guide: string;
    tutorials: string;
    /** The folders with example scripts */
    examples: Array<string>;
}

/** How this reader asks for each lookup, for the hints in an answer */
export interface ReferenceCommands
{
    api: string;
    docs: string;
    examples: string;
}

/** A lookup's answer. Not found still has text: what to try instead */
export interface Answer
{
    text: string;
    found: boolean;
}

const answer = (lines: Array<string>, found: boolean = true): Answer => ({ text: lines.join('\n'), found });

//// API ////

interface ApiParam { name: string; type?: string; optional?: boolean; default?: string; doc?: string }
interface ApiEntry
{
    id: string;
    name: string;
    owner?: string;
    kind: 'function' | 'method' | 'property' | 'class' | 'module';
    sig?: string;
    doc?: string;
    params?: Array<ApiParam>;
    examples?: Array<string>;
}

const MAX_MATCHES = 8;
const FULL_MATCHES = 3; // the best few in full, the rest one line each

function apiEntries(paths: ReferencePaths): Array<ApiEntry>
{
    return JSON.parse(readFileSync(paths.api, 'utf8')).entries;
}

function firstSentence(doc: string = ''): string
{
    const line = doc.split('\n\n')[0].replace(/\s+/g, ' ').trim();
    const end = line.search(/\.\s|\.$/);
    return end > 0 ? line.slice(0, end + 1) : line;
}

function signature(e: ApiEntry): string
{
    return `${e.owner ? e.owner + '.' : ''}${e.name}${e.sig ?? ''}`;
}

function fullEntry(e: ApiEntry): Array<string>
{
    const example = e.examples?.[0];
    return [
        `${signature(e)}    [${e.kind}]`,
        ...(e.doc ? e.doc.trim().split('\n').map(line => `  ${line}`) : []),
        ...(e.params ?? []).map(p =>
            `  - ${p.name}${p.optional ? '?' : ''}${p.type ? ': ' + p.type : ''}${p.default ? ' = ' + p.default : ''}${p.doc ? '  ' + p.doc.replace(/\s+/g, ' ') : ''}`),
        ...(example ? ['  example:', ...example.split('\n').map(line => `    ${line}`)] : []),
    ];
}

/** A class gives its members, one line each; anything else the best matches */
export function apiAnswer(paths: ReferencePaths, commands: ReferenceCommands, query: string): Answer
{
    const entries = apiEntries(paths);
    const q = query.toLowerCase();

    const members = entries.filter(e => e.owner?.toLowerCase() === q);
    if (members.length > 0)
    {
        const cls = entries.find(e => e.kind === 'class' && e.name.toLowerCase() === q);
        return answer([
            `${members[0].owner}${cls?.doc ? ': ' + firstSentence(cls.doc) : ''}  (${members.length} members; ${commands.api} ${members[0].owner}.<name> for one)`,
            ...[...members].sort((a, b) => a.name.localeCompare(b.name)).map(m => `  ${m.name}${m.sig ?? ''}`),
        ]);
    }

    const exact = entries.filter(e => e.id.toLowerCase() === q);
    const scored = (exact.length > 0 ? exact : entries)
        .map(e =>
        {
            const name = e.name.toLowerCase();
            const score = (e.id.toLowerCase() === q ? 200 : 0)
                + (name === q ? 100 + (e.kind === 'function' ? 20 : 0) : 0)
                + (name.startsWith(q) && name !== q ? 40 : 0)
                + (e.id.toLowerCase().includes(q) && !name.startsWith(q) ? 20 : 0)
                + ((e.doc ?? '').toLowerCase().includes(q) ? 5 : 0);
            return { e, score };
        })
        .filter(s => s.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX_MATCHES);

    if (scored.length === 0)
    {
        return answer([`no API entry matches "${query}". Try a shorter name, or ${commands.docs} for the guide.`], false);
    }
    return answer(scored.flatMap((s, i) => (i < FULL_MATCHES)
        ? [...(i > 0 ? [''] : []), ...fullEntry(s.e)]
        : [...(i === FULL_MATCHES ? ['', 'also:'] : []), `  ${signature(s.e)}  ${firstSentence(s.e.doc)}`]));
}

//// DOCS ////

interface Page { topic: string; title: string; file: string }

function pages(paths: ReferencePaths): Array<Page>
{
    const roots: Array<[string, string]> = [['', paths.guide], ['tutorial/', paths.tutorials]];
    return roots
        .filter(([, dir]) => existsSync(dir))
        .flatMap(([prefix, dir]) => (readdirSync(dir, { recursive: true }) as Array<string>)
            .filter(f => f.endsWith('.md'))
            .sort()
            .map(f =>
            {
                const text = readFileSync(join(dir, f), 'utf8');
                const title = text.match(/^title:\s*"?([^"\n]+)"?\s*$/m)?.[1] ?? text.match(/^#\s+(.+)$/m)?.[1] ?? f;
                return { topic: prefix + f.replace(/\.md$/, '').replace(/\\/g, '/'), title, file: join(dir, f) };
            }));
}

const pageLine = (p: Page): string => `  ${p.topic.padEnd(36)} ${p.title}`;

/** The list of pages, or one page as Markdown without its images */
export function docsAnswer(paths: ReferencePaths, commands: ReferenceCommands, query: string | undefined): Answer
{
    const all = pages(paths);
    if (!query)
    {
        return answer([`${commands.docs} <topic>:`, ...all.map(pageLine)]);
    }
    const q = query.toLowerCase();
    const matches = all.filter(p => p.topic.toLowerCase() === q)
        .concat(all.filter(p => basename(p.topic).toLowerCase() === q))
        .concat(all.filter(p => p.topic.toLowerCase().includes(q) || p.title.toLowerCase().includes(q)));
    const unique = [...new Map(matches.map(p => [p.topic, p])).values()];
    if (unique.length === 0)
    {
        return answer([`no page matches "${query}". ${commands.docs} lists them all.`], false);
    }
    const exact = unique.find(p => p.topic.toLowerCase() === q || basename(p.topic).toLowerCase() === q);
    if (!exact && unique.length > 1)
    {
        return answer([`"${query}" matches ${unique.length} pages:`, ...unique.map(pageLine)]);
    }
    const page = exact ?? unique[0];
    const text = readFileSync(page.file, 'utf8')
        .replace(/^---\n[\s\S]*?\n---\n/, '')          // frontmatter
        .replace(/!\[[^\]]*\]\([^)]*\)\s*\n?/g, '')     // images: the agent reads text
        .replace(/\n{3,}/g, '\n\n');
    return answer([`# ${page.title}  (${page.topic})`, text.trim()]);
}

//// EXAMPLES ////

/** The list of example scripts, or one script */
export function exampleAnswer(paths: ReferencePaths, commands: ReferenceCommands, name: string | undefined): Answer
{
    const files = paths.examples
        .flatMap(dir => readdirSync(dir).filter(f => f.endsWith('.js')).map(f => join(dir, f)))
        .sort((a, b) => basename(a) < basename(b) ? -1 : 1);
    if (!name)
    {
        return answer([
            `${commands.examples} <name>:`,
            ...files.map(f =>
            {
                const description = readFileSync(f, 'utf8').split('\n')[1]?.replace(/^\/\/\s*/, '') ?? '';
                return `  ${basename(f, '.js').padEnd(22)} ${description}`;
            }),
        ]);
    }
    const file = files.find(f => basename(f) === name || basename(f, '.js') === name) ?? files.find(f => basename(f).includes(name));
    if (!file)
    {
        return answer([`no example "${name}". ${commands.examples} lists them.`], false);
    }
    return answer([readFileSync(file, 'utf8').trimEnd()]);
}

//// SUGGESTIONS ////

function distance(a: string, b: string): number
{
    const row0 = Array.from({ length: b.length + 1 }, (_, j) => j);
    return [...a].reduce((prev, ca, i) =>
        [...b].reduce((row, cb, j) => [...row, Math.min(row[j] + 1, prev[j + 1] + 1, prev[j] + (ca === cb ? 0 : 1))], [i + 1]),
    row0)[b.length];
}

/** API entries close to a mistyped name, for "x is not a function" errors: with their owner
 *  (Curve.fillet), since a close name on another class is not a fix by itself */
export function closeNames(paths: ReferencePaths, name: string): Array<string>
{
    const n = name.toLowerCase();
    return apiEntries(paths)
        .filter(e => e.kind === 'function' || e.kind === 'method')
        .map(e => ({ id: e.id, d: distance(n, e.name.toLowerCase()) }))
        .filter(s => s.d > 0 && s.d <= Math.max(1, Math.floor(n.length / 4)))
        .sort((a, b) => a.d - b.d || a.id.localeCompare(b.id))
        .slice(0, 3)
        .map(s => s.id);
}
