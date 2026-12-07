/**
 * tests/unit/local.test.ts — `pnpm local:save` (src/admin/local.ts): a script file as the next
 * version of a script in the local copy.
 */

import { describe, it, expect } from 'vitest';

import type { ScriptData } from '@archiyou/core/src/execution/types';

import { definedParams, localVersion } from '../../src/admin/local';

const CODE = `
$PARAMS.define('WIDTH', 'number', { default: 3000, min: 1000, max: 6000 });
$PARAMS.defineObject("Opening", { width: 1000 });
$PARAMS.define(\`depth\`, 'number', { default: 200, min: 100, max: 300 });
box($WIDTH, $DEPTH, 2700);
`;

const latest = {
    id: 'v1', fileId: 'f1', name: 'timberwall', code: 'old', tags: ['wall'], description: 'A wall',
    params: {
        WIDTH: { name: 'WIDTH', type: 'number', default: 2000 },                                   // made in the editor, now in the code
        HEIGHT: { name: 'HEIGHT', type: 'number', default: 2700, _definedProgrammatically: true }, // from the old code
        BOARDS: { name: 'BOARDS', type: 'boolean', default: true },                                // made in the editor only
    },
    presets: { Cabin: { WIDTH: 4000 } },
} as unknown as ScriptData;

describe('pnpm local:save', () =>
{
    it('reads the params the code defines', () =>
    {
        expect([...definedParams(CODE)].sort()).toEqual(['DEPTH', 'OPENING', 'WIDTH']);
    });

    it('takes the params from the code and keeps presets, tags and description', () =>
    {
        const { payload, dropped } = localVersion('timberwall', CODE, latest);
        expect(payload).toEqual({
            name: 'timberwall', code: CODE, tags: ['wall'], params: {}, presets: { Cabin: { WIDTH: 4000 } }, description: 'A wall',
        });
        expect(dropped).toEqual(['BOARDS']);
    });

    it('--keep-params keeps editor-made params the code does not define', () =>
    {
        const { payload, dropped } = localVersion('timberwall', CODE, latest, true);
        expect(Object.keys(payload.params as object)).toEqual(['BOARDS']);
        expect(dropped).toEqual([]);
    });

    it('a new script has no description or details at all (never null)', () =>
    {
        const { payload } = localVersion('fresh', CODE, undefined);
        expect(payload).toEqual({ name: 'fresh', code: CODE, tags: [], params: {}, presets: {} });
    });
});
