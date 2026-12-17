/**
 * The fonts of other scripts for documents made here (core docs/lineFonts.ts): read from disk,
 * a font only when a document's text needs it, once per process.
 */
import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';

import { setLineFontLoader } from '@archiyou/core/src/docs/lineFonts';

import { config } from '../config';

export function installLineFonts(dir:string = config.lineFonts.path):void
{
    const root = resolve(dir);
    // a file name from the core's list, never a path
    setLineFontLoader((file:string) => readFile(resolve(root, basename(file))));
}
