/**
 * tests/unit/locale.test.ts — a run in the user's language (request.locale) makes other tables and
 * documents than one without: it is part of what the server caches a result by, and of the key a
 * fulfillment email is recognised by. Without a locale both stay as they were, so what was cached
 * and sent before keeps its key.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { Library } from '../../src/execution/Library';
import { configurationKey } from '../../src/services/EventStore';

const SCRIPT = { author: 'archiyou', name: 'house', version: '1.0.0', code: 'box(1)', params: {} };

let root: string;
let library: Library;

beforeEach(() =>
{
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'library-locale-'));
  library = new Library(root);
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() =>
{
  fs.rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('the user\'s locale', () =>
{
  it('is part of the variant a result is cached by; none leaves the variant as it was', async () =>
  {
    const plain = await library._getScriptVariantId({ script: SCRIPT, params: {} } as any);
    const dutch = await library._getScriptVariantId({ script: SCRIPT, params: {}, locale: 'nl' } as any);
    const brepGerman = await library._getScriptVariantId({ script: SCRIPT, params: {}, kernel: 'brep', locale: 'de' } as any);
    expect(plain).toBeTruthy();
    expect(dutch).toBe(`${plain}-nl`);
    expect(brepGerman).toBe(`${plain}-brep-de`);
  });

  it('is part of the key a fulfillment email is recognised by, only when given', () =>
  {
    const values = { WIDTH: 5000 };
    expect(configurationKey(values, 'metric', null)).toBe(configurationKey(values, 'metric'));
    expect(configurationKey(values, 'metric', 'nl')).not.toBe(configurationKey(values, 'metric'));
  });
});
