/**
 * tests/signals.test.ts — what the browser reports about a failed run (services/signals): the
 * error itself, never the lines of the script around it.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { errorOnly, scriptRef, visitPath } from '../src/services/signals.js';

const RUNNER_ERROR = `
**** EXECUTION ERROR ****
- error: 'Width 2500 is wider than the shed can be'
- line: 1, column: 52
- context:
> 1 | if ($WIDTH > 2000) { throw new Error('Width ' + $WIDTH + ' is wider than the shed can be'); }
  2 | box($WIDTH, 500, 750);

**** END ERROR ****`;

describe('errorOnly', () =>
{
  it('keeps the error of a Runner message and drops the script around it', () =>
  {
    expect(errorOnly(RUNNER_ERROR)).toBe('Width 2500 is wider than the shed can be');
  });

  it('reads the per-statement format too', () =>
  {
    expect(errorOnly("\n**** EXECUTION ERROR ****\n- error: 'x is not defined'\n- line: 4\n- context:\n> 4 | x + 1\n**** END ERROR ****"))
      .toBe('x is not defined');
  });

  it('keeps quotes inside the error', () =>
  {
    expect(errorOnly("**** EXECUTION ERROR ****\n- error: 'Cannot read 'width' of undefined'\n- context:\n> 1 | a.width"))
      .toBe("Cannot read 'width' of undefined");
  });

  it('leaves other messages alone', () =>
  {
    expect(errorOnly('The model could not be made.')).toBe('The model could not be made.');
    expect(errorOnly(undefined)).toBeUndefined();
  });
});

describe('scriptRef', () =>
{
  it('is author/name:version, or nothing without author and name', () =>
  {
    expect(scriptRef({ author: 'alice', name: 'shed', version: '1.0.0' })).toBe('alice/shed:1.0.0');
    expect(scriptRef({ author: 'alice', name: 'shed', version: null })).toBe('alice/shed');
    expect(scriptRef({ author: null, name: 'shed' })).toBeUndefined();
    expect(scriptRef(null)).toBeUndefined();
  });
});

describe('visitPath', () =>
{
  it('is the pattern of the route, so no token or private name gets out', () =>
  {
    expect(visitPath(['/d/:token'], { token: 'secret' })).toBe('/d/:token');
    expect(visitPath(['/reset-password'], {})).toBe('/reset-password');
    expect(visitPath(['/', 'projects/:id'], { id: '42' })).toBe('/projects/:id');
    expect(visitPath(['/', 'editor/:author/:scriptAndVersion'], { author: 'alice', scriptAndVersion: 'shed' }))
      .toBe('/editor/:author/:scriptAndVersion');
  });

  it('leaves out optional parts that are not there', () =>
  {
    expect(visitPath(['/', 'editor/:scriptAndVersion?'], {})).toBe('/editor');
    expect(visitPath(['/', 'editor/:scriptAndVersion?'], { scriptAndVersion: 'shed' })).toBe('/editor/:scriptAndVersion');
    expect(visitPath(['/', 'browser/:section?'], {})).toBe('/browser');
  });

  it('names our own sections, and published configurators without their version', () =>
  {
    expect(visitPath(['/', 'browser/:section?'], { section: 'public' })).toBe('/browser/public');
    expect(visitPath(['/', 'browser/:section?'], { section: 'a@b.com' })).toBe('/browser');
    expect(visitPath(['/configurators/:user/:scriptAndVersion'], { user: 'alice', scriptAndVersion: 'shed:1.0.0' }))
      .toBe('/configurators/alice/shed');
  });
});

describe('sendPageView', () =>
{
  const beacon = vi.fn((_url: string, _body: string) => true);
  const bodies = () => beacon.mock.calls.flatMap(([, body]) => JSON.parse(body).signals);

  /** A fresh page: the module keeps its counts for as long as the page lives. */
  async function page(embedded = false): Promise<typeof import('../src/services/signals.js')>
  {
    const win: Record<string, unknown> = { addEventListener: vi.fn(), location: { pathname: '/reset-password', search: '?token=secret' } };
    win.self = win;
    win.top = embedded ? {} : win;
    vi.stubGlobal('window', win);
    vi.stubGlobal('navigator', { sendBeacon: beacon });
    vi.resetModules();
    vi.doMock('../src/services/auth-service.js', () => ({ authService: { getToken: async () => null } }));
    return import('../src/services/signals.js');
  }

  beforeEach(() => { vi.useFakeTimers(); beacon.mockClear(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.doUnmock('../src/services/auth-service.js'); });

  it('counts every page opened, also a second time, but not staying on one', async () =>
  {
    const { sendPageView } = await page();
    ['/editor', '/editor', '/browser', '/editor'].forEach((p) => sendPageView(p));
    await vi.runAllTimersAsync();
    expect(bodies().map((s) => s.url)).toEqual(['/editor', '/browser', '/editor']);
    expect(bodies().every((s) => s.type === 'page.view')).toBe(true);
    expect(JSON.stringify(bodies())).not.toContain('secret');
  });

  it('leaves room for errors, and sends at most a batch at a time', async () =>
  {
    const { sendPageView, sendSignal } = await page();
    Array.from({ length: 150 }).forEach((_, i) => sendPageView(`/p${i}`));
    sendSignal({ type: 'app.crashed', source: 'editor', message: 'boom' });
    await vi.runAllTimersAsync();
    expect(bodies().filter((s) => s.type === 'page.view')).toHaveLength(100);
    expect(bodies().filter((s) => s.type === 'app.crashed')).toHaveLength(1);
    expect(beacon.mock.calls.every(([, body]) => JSON.parse(body).signals.length <= 10)).toBe(true);
  });

  it('does not count a configurator embedded in another site', async () =>
  {
    const { sendPageView } = await page(true);
    sendPageView('/configurators/alice/shed');
    await vi.runAllTimersAsync();
    expect(beacon).not.toHaveBeenCalled();
  });
});
