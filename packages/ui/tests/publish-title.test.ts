/**
 * tests/publish-title.test.ts — the title a configurator is published with (editor/publish-title.ts).
 * A script's title can differ from its name ('UR Tiny' for ur_tiny_diy); before, publishing always
 * set the configurator's title to the name.
 */

import { describe, it, expect } from 'vitest';

import { titleToPublish } from '../src/editor/publish-title';

describe('titleToPublish', () =>
{
    it('publishes the script\'s title, trimmed', () =>
    {
        expect(titleToPublish('  UR Tiny ', 'ur_tiny_diy')).toBe('UR Tiny');
    });

    it('publishes the name when the script has no title', () =>
    {
        expect(titleToPublish(undefined, 'ur_tiny_diy')).toBe('ur_tiny_diy');
        expect(titleToPublish('   ', 'ur_tiny_diy')).toBe('ur_tiny_diy');
    });

    it('publishes no title without either', () =>
    {
        expect(titleToPublish('', null)).toBeUndefined();
    });
});
