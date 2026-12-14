/**
 * tests/unit/configuratorLink.test.ts — the configurator links the server writes (a delivery's
 * "adjust this design", the download email's button) carry a geometry file the way the
 * configurator's own link does: small in the query, large in the fragment, which never
 * reaches a server and so cannot make the page fail on a request line over 16 KB.
 */
import { describe, it, expect, beforeAll } from 'vitest';

import type { ScriptData } from '@archiyou/core/src/execution/types';
import { decodeParamValues, joinParamLink, QUERY_GEOMETRY_MAX, ScriptParam } from '@archiyou/core/src/execution/ScriptParam';

let links: typeof import('../../src/services/ProjectStore');

beforeAll(async () =>
{
  process.env.SERVER_DATABASE_URL ??= 'memory://';
  links = await import('../../src/services/ProjectStore');
});

const SCRIPT = {
  name: 'house', code: '',
  params: {
    WIDTH: { name: 'WIDTH', type: 'number', default: 4000, schema: { type: 'number', default: 4000, minimum: 1000, maximum: 9000 } },
    SITE: { name: 'SITE', type: 'geometry', default: '', schema: { type: 'string', default: '', maxLength: 1_400_000 } },
    SITE3D: { name: 'SITE3D', type: 'geometry', default: '', schema: { type: 'string', default: '', maxLength: 1_400_000 } },
  },
} as unknown as ScriptData;

describe('configurator links with geometry', () =>
{
  it('writes a small file in the query and a large one in the fragment, both read back as the page does', () =>
  {
    const small = 'data:application/geo+json;base64,ab+/cd==';
    const large = 'H4sI' + 'x'.repeat(QUERY_GEOMETRY_MAX + 10);
    const values = { WIDTH: 5000, SITE: small, SITE3D: large };

    const query = links.configuratorQuery(SCRIPT, values);
    const fragment = links.configuratorFragment(SCRIPT, values);
    expect(query).toBe('WIDTH=5000&SITE=ab-_cd');
    expect(fragment).toBe(`SITE3D=${large}`);

    const params = Object.values(SCRIPT.params).map(p => ScriptParam.fromData(p as any));
    expect(decodeParamValues(joinParamLink(query, fragment), params)).toEqual({ WIDTH: 5000, SITE: 'ab-_cd', SITE3D: large });
  });

  it('writes no fragment without a large file', () =>
  {
    expect(links.configuratorFragment(SCRIPT, { WIDTH: 5000 })).toBe('');
  });
});

describe('configurator links with a search param', () =>
{
  it('writes what was picked as id|label in the query, read back as the page does', () =>
  {
    const script = {
      name: 'house', code: '',
      params: { ADDRESS: { name: 'ADDRESS', type: 'search', default: {}, schema: { type: 'object', default: {}, properties: { id: { type: 'string' }, label: { type: 'string' } } } } },
    } as unknown as ScriptData;
    const value = { id: '0307010000479240', label: 'Engweg 78, 3828 CJ Hoogland' };

    const query = links.configuratorQuery(script, { ADDRESS: value });
    expect(new URLSearchParams(query).get('ADDRESS')).toBe('0307010000479240|Engweg 78, 3828 CJ Hoogland');
    const params = Object.values(script.params!).map(p => ScriptParam.fromData(p as any));
    expect(decodeParamValues(query, params)).toEqual({ ADDRESS: value });
    expect(links.configuratorFragment(script, { ADDRESS: value })).toBe('');
  });
});
