import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// $records() and --publish against a stand-in for the Archiyou server: what it is asked
// (path, token, body) and what the CLI makes of its answers

const CLI_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The CLI as a subprocess that does not block this process: the stand-in server answers it */
function cli(args: Array<string>, env: Record<string, string> = {}): Promise<{ stdout: string; stderr: string; status: number | null }>
{
    return new Promise((done) =>
    {
        const child = spawn(join(CLI_DIR, 'node_modules/.bin/tsx'),
            ['--tsconfig', join(CLI_DIR, 'tsconfig.runtime.json'), join(CLI_DIR, 'src/archiyou.ts'), ...args],
            { cwd: tmp, env: { ...process.env, INIT_CWD: tmp, ARCHIYOU_API: '', ARCHIYOU_TOKEN: '', ...env } });
        const text = { stdout: '', stderr: '' };
        child.stdout.on('data', (d) => { text.stdout += d; });
        child.stderr.on('data', (d) => { text.stderr += d; });
        child.on('close', (status) => done({ ...text, status }));
    });
}

const DATASET = {
    keeper: 'maker', dataset: 'times', revision: 4,
    records: [
        { owner: 'vera', key: 'wall', rev: 1, version: '1.0.0', visibility: 'public', created: '2026-12-01T10:00:00Z', values: { HOURS: 3 }, data: { times: [{ phase: 'assembly', hours: 3 }] } },
        { owner: 'otto', key: 'wall', rev: 2, version: '1.0.0', visibility: 'public', created: '2026-12-02T10:00:00Z', values: { HOURS: 5 }, data: { times: [{ phase: 'assembly', hours: 5 }] } },
    ],
};

/** A pipeline script as the server keeps it: reads the dataset, makes a table, and has a record
 *  fulfillment on that table */
const STORED = {
    id: 'version-1', author: 'Maker', name: 'Totals', version: '1.0.0',
    code: `
        $PARAMS.define('FACTOR', 'number', { default: 1, minimum: 0, maximum: 10 });
        rows = $records('maker/times').toData().flatMap(r => r.tables.times.map(t => ({ owner: r.owner, ...t })));
        calc.table('totals', rows.map(r => ({ builder: r.owner, hours: r.hours * $FACTOR })));
        box(10, 10, 10);
    `,
    published: { fulfillments: [
        { name: 'Model', exports: ['default/model/glb'] },
        { name: 'Totals', category: 'record', dataset: 'Builder Totals', exports: ['default/tables/totals/json'], visibility: ['public'] },
    ] },
};

let tmp: string;
let server: Server;
let api: string;
const asked: Array<{ method: string; url: string; token: string | null; body: any }> = [];

beforeAll(async () =>
{
    tmp = mkdtempSync(join(tmpdir(), 'archiyou-cli-records-'));
    writeFileSync(join(tmp, 'totals.json'), JSON.stringify(STORED));
    writeFileSync(join(tmp, 'totals.js'), STORED.code);
    server = createServer((req, res) =>
    {
        const chunks: Array<Buffer> = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () =>
        {
            const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
            const token = req.headers.authorization?.replace(/^Bearer /, '') ?? null;
            asked.push({ method: req.method ?? '', url: req.url ?? '', token, body });
            const answer = (status: number, data: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
            if (req.method === 'GET' && req.url === '/datasets/maker/times') { return answer(200, { success: true, data: DATASET }); }
            if (req.method === 'POST' && req.url === '/records')
            {
                if (token !== 'good') { return answer(401, { success: false, error: 'Unauthorized' }); }
                return answer(201, { success: true, data: { owner: 'maker', key: '', rev: 3, visibility: body.visibility } });
            }
            return answer(404, { success: false, error: 'This is not available' });
        });
    });
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => { server.close(); });

describe('$records() in a run', () =>
{
    it('says where the dataset would come from when no server is given', async () =>
    {
        const r = await cli(['run', 'totals.js', '--views', 'none']);
        expect(r.status).toBe(1);
        expect(r.stdout).toContain(`$records('maker/times'): give the server it is on with --api <url>`);
    });

    it('reads the dataset from the server, as the token\'s user when there is one', async () =>
    {
        asked.length = 0;
        const r = await cli(['run', 'totals.js', '--views', 'none', '--api', api], { ARCHIYOU_TOKEN: 'good' });
        expect(r.status).toBe(0);
        expect(asked.map(a => [a.method, a.url, a.token])).toEqual([['GET', '/datasets/maker/times', 'good']]);
    }, 60_000);

    it('says so when the server does not give the dataset', async () =>
    {
        writeFileSync(join(tmp, 'other.js'), `$records('maker/nothing'); box(10, 10, 10);`);
        const r = await cli(['run', 'other.js', '--views', 'none'], { ARCHIYOU_API: api });
        expect(r.status).toBe(1);
        expect(r.stdout).toContain(`$records('maker/nothing'): the server ${api} did not give it`);
    }, 60_000);
});

describe('run --publish', () =>
{
    it('publishes the run\'s param values and the fulfillment\'s tables as a record', async () =>
    {
        asked.length = 0;
        const r = await cli(['run', 'totals.json', '-p', 'FACTOR=2', '--views', 'none', '--api', api, '--publish', 'totals:public'], { ARCHIYOU_TOKEN: 'good' });
        expect(r.status).toBe(0);
        expect(r.stdout).toContain('published maker/builder_totals: maker, revision 3, public, tables totals');
        const post = asked.find(a => a.method === 'POST')!;
        expect(post.body).toEqual({
            versionId: 'version-1', fulfillment: 'Totals', visibility: 'public',
            values: { FACTOR: 2 },
            data: { totals: [{ builder: 'vera', hours: 6 }, { builder: 'otto', hours: 10 }] },
        });
    }, 60_000);

    it('is private unless said, and passes on what the server refuses', async () =>
    {
        asked.length = 0;
        const r = await cli(['run', 'totals.json', '--views', 'none', '--api', api, '--publish', 'Totals'], { ARCHIYOU_TOKEN: 'bad' });
        expect(r.status).toBe(1);
        expect(r.stderr).toContain('--publish: the server answered 401: Unauthorized');
        expect(asked.find(a => a.method === 'POST')!.body.visibility).toBe('private');
    }, 60_000);

    it('needs a stored script, a record fulfillment of that name, and a token', async () =>
    {
        const plain = await cli(['run', 'totals.js', '--views', 'none', '--api', api, '--publish', 'Totals'], { ARCHIYOU_TOKEN: 'good' });
        expect(plain.stderr).toContain('--publish needs the script as the server keeps it');
        const unknown = await cli(['run', 'totals.json', '--views', 'none', '--api', api, '--publish', 'Model'], { ARCHIYOU_TOKEN: 'good' });
        expect(unknown.stderr).toContain('has no record fulfillment "Model"; it has: Totals');
        const anonymous = await cli(['run', 'totals.json', '--views', 'none', '--api', api, '--publish', 'Totals']);
        expect(anonymous.stderr).toContain('--publish needs who publishes: ARCHIYOU_TOKEN');
        expect([plain.status, unknown.status, anonymous.status]).toEqual([1, 1, 1]);
    }, 120_000);
});
