/** Documents made on the server get the fonts of Arabic, Japanese and Chinese from disk. */
import { afterEach, describe, expect, it } from 'vitest';

import { setLineFontLoader, useLineFontsFor } from '@archiyou/core/src/docs/lineFonts';

import { installLineFonts } from '../../src/execution/lineFonts';
import { config } from '../../src/config';

describe('the fonts of other scripts on the server', () =>
{
    afterEach(async () => { setLineFontLoader(null); await useLineFontsFor(''); });

    it('reads the one a text needs from the fonts folder', async () =>
    {
        installLineFonts(config.lineFonts.path);
        const fonts = await useLineFontsFor('منزلك البيئي');
        expect(fonts.map(f => f.family)).toEqual(['Amiri']);
        expect(fonts[0].normal.length).toBeGreaterThan(10000);
    }, 30000);
});
