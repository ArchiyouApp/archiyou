/**
 * tests/unit/pull.test.ts — `pnpm local:pull` (src/admin/pull.ts): one author's scripts from a
 * source database into a local PGlite, between two in-memory PGlites here.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { fileURLToPath } from 'node:url';

import bcrypt from 'bcryptjs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';

import type { Db } from '../../src/db/client';
import * as schema from '../../src/db/schema';
import { records, scriptVersions, users } from '../../src/db/schema';
import { authoredReferences, pullAuthor, targetDir } from '../../src/admin/pull';

const MIGRATIONS = fileURLToPath(new URL('../../src/db/migrations', import.meta.url));

async function open(): Promise<{ db: Db; lite: PGlite }>
{
    const lite = new PGlite('memory://');
    const db = drizzle(lite, { schema }) as unknown as Db;
    await migrate(db as never, { migrationsFolder: MIGRATIONS });
    return { db, lite };
}

const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 12, minute));

const row = (id: string, fileId: string, author: string, name: string, minute: number, extra: Partial<typeof scriptVersions.$inferInsert> = {}) => ({
    id, fileId, author, name, code: `// ${name} ${id}`, tags: [], created: at(minute), updated: at(minute), ...extra,
});

const account = (username: string) => ({
    id: `u-${username}`, username, email: `${username}@example.com`, passwordHash: 'shared-hash', name: username, isAdmin: username === 'archiyou',
});

describe('pnpm local:pull', () =>
{
    let source: { db: Db; lite: PGlite };
    let target: { db: Db; lite: PGlite };

    const rowsOf = async (db: Db, author: string) =>
        (await db.select().from(scriptVersions).where(eq(scriptVersions.author, author))).map(r => r.id).sort();

    beforeAll(async () =>
    {
        source = await open();
        target = await open();
        await source.db.insert(users).values([account('archiyou'), account('vera'), account('other')]);
        await source.db.insert(scriptVersions).values([
            // a private script with three working saves
            row('s1', 'f-sketch', 'archiyou', 'ur_house_sketch', 1),
            row('s2', 'f-sketch', 'archiyou', 'ur_house_sketch', 2),
            row('s3', 'f-sketch', 'archiyou', 'ur_house_sketch', 3, { code: "$component('@vera/roof'); $component('./timberwall');" }),
            // a published version and a later working save
            row('t1', 'f-wall', 'archiyou', 'timberwall', 4, { version: '0.31.0', published: { public: true } as never }),
            row('t2', 'f-wall', 'archiyou', 'timberwall', 5),
            // vera's roof was renamed: the reference uses the old name
            row('r1', 'f-roof', 'vera', 'roof', 6, { code: "$component('@nobody/gutter');" }),
            row('r2', 'f-roof', 'vera', 'roof_v2', 7, { code: "$component('@nobody/gutter');" }),
            // someone else's script, not named by anything pulled
            row('o1', 'f-other', 'other', 'unrelated', 8),
        ]);
        await source.db.insert(records).values({
            id: 'rec1', keeper: 'archiyou', dataset: 'components', owner: 'archiyou', key: 'roof', rev: 1,
            scriptFileId: 'f-sketch', scriptVersionId: 's3', fulfillment: 'Components', visibility: 'keeper', data: { components: [] },
        });
    });

    afterAll(async () =>
    {
        await source?.lite.close();
        await target?.lite.close();
    });

    it('copies every script of the author with its history, and what it names of others', async () =>
    {
        const report = await pullAuthor(source.db, target.db, 'Archiyou', { password: 'local' });

        expect(await rowsOf(target.db, 'archiyou')).toEqual(['s1', 's2', 's3', 't1', 't2']);
        expect(await rowsOf(target.db, 'vera')).toEqual(['r1', 'r2']);
        expect(await rowsOf(target.db, 'other')).toEqual([]);
        expect(report.dependencies).toEqual(['@vera/roof']);
        expect(report.missing).toEqual(['@nobody/gutter']);
        expect(report.scripts.map(s => `${s.author}/${s.name}`)).toEqual(['archiyou/timberwall', 'archiyou/ur_house_sketch', 'vera/roof_v2']);
        expect(report.records).toBe(1);

        const published = (await target.db.select().from(scriptVersions).where(eq(scriptVersions.id, 't1')))[0];
        expect(published.version).toBe('0.31.0');
        expect(published.published).toEqual({ public: true });
    });

    it('makes the account with a local password, never the shared hash', async () =>
    {
        const local = (await target.db.select().from(users).where(eq(users.username, 'archiyou')))[0];
        expect(local.isAdmin).toBe(true);
        expect(local.passwordHash).not.toBe('shared-hash');
        expect(await bcrypt.compare('local', local.passwordHash)).toBe(true);
    });

    it('pulls again: adds what is new, keeps local work and says so', async () =>
    {
        await source.db.insert(scriptVersions).values(row('s4', 'f-sketch', 'archiyou', 'ur_house_sketch', 10));
        await target.db.insert(scriptVersions).values([
            row('local-newer', 'f-wall', 'archiyou', 'timberwall', 20),
            row('local-file', 'f-mine', 'archiyou', 'experiment', 21),
            row('local-older', 'f-sketch', 'archiyou', 'ur_house_sketch', 9),
        ]);
        // a local version the source does not have (yet)
        await target.db.insert(scriptVersions).values(row('local-v2', 'f-wall', 'archiyou', 'timberwall', 3, { version: '0.32.0' }));

        const report = await pullAuthor(source.db, target.db, 'archiyou');

        const ids = await rowsOf(target.db, 'archiyou');
        expect(ids).toContain('s4');
        expect(ids).toEqual(expect.arrayContaining(['local-newer', 'local-file', 'local-older', 'local-v2']));
        expect(report.localNewer.map(l => l.name)).toEqual(['experiment', 'timberwall']);
        expect(report.account).toBe('updated');

        const local = (await target.db.select().from(users).where(eq(users.username, 'archiyou')))[0];
        expect(await bcrypt.compare('local', local.passwordHash)).toBe(true);
    });

    it('gives way to the source where a local row holds a shared version', async () =>
    {
        await source.db.insert(scriptVersions).values(row('t3', 'f-wall', 'archiyou', 'timberwall', 11, { version: '0.32.0' }));
        const report = await pullAuthor(source.db, target.db, 'archiyou');
        const ids = await rowsOf(target.db, 'archiyou');
        expect(ids).toContain('t3');
        expect(ids).not.toContain('local-v2');
        expect(report.removed).toBe(1);
    });

    it('--reset drops local-only rows, so the copy matches the source', async () =>
    {
        const report = await pullAuthor(source.db, target.db, 'archiyou', { reset: true });
        expect(await rowsOf(target.db, 'archiyou')).toEqual(await rowsOf(source.db, 'archiyou'));
        expect(report.localNewer).toEqual([]);
        expect(report.removed).toBe(3);
    });

    it('records stay out on request, and a missing account is an error', async () =>
    {
        expect((await pullAuthor(source.db, target.db, 'archiyou', { records: false })).records).toBe(0);
        await expect(pullAuthor(source.db, target.db, 'ghost')).rejects.toThrow(/No account 'ghost'/);
    });
});

describe('pull helpers', () =>
{
    it('finds @author/name references, with or without a version', () =>
    {
        const code = "a = $component('@vera/roof:1.2'); b = $component(\"./wall\"); c = $component(`@Mark/Door`); d = $component('box(1,1,1)')";
        expect(authoredReferences(code)).toEqual([{ author: 'vera', name: 'roof' }, { author: 'mark', name: 'door' }]);
    });

    it('takes only a local PGlite directory as target', () =>
    {
        expect(() => targetDir('postgres://u:secret@localhost:15432/archiyou')).toThrow(/not a PostgreSQL server/);
        expect(() => targetDir('postgres://u:secret@localhost:15432/archiyou')).not.toThrow(/secret/);
        expect(() => targetDir('memory://')).toThrow(/directory/);
        expect(targetDir('pglite:///tmp/x')).toBe('/tmp/x');
    });
});
