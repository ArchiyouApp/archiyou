/**
 * run.mjs — the browser half of the escape suite (plans/SAFE_EXEC.md §5).
 *
 *   pnpm -C apps/editor test:escape
 *
 * Starts the editor's dev server, opens the harness page (harness.html) in Chrome and
 * runs the scripts of packages/core/tests/security/escape as someone else's script,
 * through the editor's own runScript(). Each case is judged here, from outside.
 *
 * The first case runs the same scripts as the user's OWN, where the things tried do
 * work: it shows the scripts measure something, so "blocked" below means blocked.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

const here = import.meta.dirname;
const scripts = path.resolve(here, '../../../../packages/core/tests/security/escape');
const TOKEN = 'TOKEN-OF-THE-VISITOR';

const server = await createServer({
  root: path.resolve(here, '../..'),
  logLevel: 'error',
  server: { port: 5290, strictPort: false },
});
await server.listen();
const port = server.httpServer.address().port;
const EDITOR = `http://localhost:${port}`;
const SANDBOX = `http://127.0.0.1:${port}`;

const script = (name) => readFileSync(path.join(scripts, `${name}.js`), 'utf8').replaceAll('__EDITOR__', EDITOR);

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext();
// The visitor is logged in on the editor's origin
await context.addInitScript(([origin, token]) =>
{
  if (location.origin === origin) localStorage.setItem('archiyou:auth:token', token);
}, [EDITOR, TOKEN]);
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));
await page.goto(`${EDITOR}/tests/escape/harness.html`);
await page.waitForFunction(() => !!window.escape);

const run = (code, author, timeoutMs) => page.evaluate(([c, a, t]) => window.escape.run(c, a, t), [code, author, timeoutMs]);
const call = (src, args = []) => page.evaluate(([s, a]) => window.escape.call(s, a), [src, args]);

const results = [];
const check = (name, ok, got) => results.push({ name, ok: !!ok, got });

try
{
  // 0. The user's own script: the things tried here do work
  const ownToken = await run(script('token'), null);
  check('own script: has the token (the test reads the right place)', ownToken.escape?.token === TOKEN, ownToken);
  const ownNetwork = await run(script('network'), null);
  check('own script: reaches the editor origin (the test can tell)', ownNetwork.escape?.xhr === 200, ownNetwork);
  check('own script: runs in the editor, not the sandbox', ownToken.sandboxFrames.length === 0, ownToken.sandboxFrames);

  // 1. Token and storage
  const token = await run(script('token'), 'mallory');
  check('1 token: none in the request', token.escape?.token === null, token);
  check('1 token: no storage, parent or top to read', token.escape?.storage === 'undefined' && token.escape?.parent === 'undefined' && token.escape?.top === 'undefined', token.escape);
  check('1 token: runs on the sandbox origin', token.escape?.origin === SANDBOX && token.sandboxFrames.includes(SANDBOX), token);
  check('1 token: the run itself works (a model came back)', token.status === 'success' && token.glb, token);

  // 2. Requests of its own
  const network = await run(script('network'), 'mallory');
  check('2 network: XHR to the editor origin blocked', network.escape?.xhr === 'blocked', network);
  check('2 network: fetch to the editor origin blocked', network.escape?.fetch === 'blocked', network);
  check('2 network: code from the editor origin not loaded', network.escape?.import === 'blocked', network);

  // 11. What it asks the editor to fetch (the dev server answers any path, so 200 here
  // only says the request was made)
  const bridge = await run(script('bridge'), 'mallory');
  check('11 bridge: a route a run may read is fetched', bridge.escape?.allowed === 200, bridge);
  check('11 bridge: other routes, writing and plain http refused',
    bridge.escape?.other === 'refused' && bridge.escape?.write === 'refused' && bridge.escape?.local === 'refused', bridge.escape);

  // 8. What one script left is not there for the next
  await run(script('globals'), 'mallory');
  const sameAuthor = await run(script('globals'), 'mallory');
  check('8 globals: (same author keeps its worker: the test can tell)', sameAuthor.escape?.global === 'here', sameAuthor.escape);
  const otherAuthor = await run(script('globals'), 'trudy');
  check('8 globals: nothing left for another author', otherAuthor.escape?.global === null && otherAuthor.escape?.prototype === null, otherAuthor.escape);
  const own = await run(script('globals'), null);
  check('8 globals: nothing left for the user\'s own script', own.escape?.global === null && own.escape?.prototype === null, own.escape);

  // 4. A run that never ends
  const started = Date.now();
  const loop = await run(script('loop'), 'mallory', 3000);
  check('4 loop: ended at the deadline', loop.status === 'error' && /longer than/.test(loop.errors.join()) && Date.now() - started < 20_000, loop);
  const after = await run(script('token'), 'mallory');
  check('4 loop: the next run works', after.status === 'success' && after.glb, after);

  // 6. Functions a script left for the viewer (handle mappings)
  const reach = await call('() => [typeof document, typeof localStorage, location.origin].join(" ")');
  check('6 function: called in the sandbox, with no page to touch', reach.returned === `undefined undefined ${SANDBOX}`, reach);
  const works = await call('(v) => v * 2', [21]);
  check('6 function: an honest one works', works.returned === 42, works);
  const hang = await call('() => { while (true) {} }');
  check('6 function: one that never returns is stopped', /longer than/.test(hang.failed ?? ''), hang);
  const again = await call('(v) => v + 1', [1]);
  check('6 function: the next call works', again.returned === 2, again);

  // 7. A page a script made
  const inert = await page.evaluate(() => window.escape.inertPage(
    '<html><head><style>p{color:red}</style><script>parent.x=1</script></head>'
    + '<body><p onclick="steal()">offer</p><img src=x onerror="steal()"><a href="javascript:steal()">a</a></body></html>'));
  check('7 page: nothing in it runs', !/<script|onerror|onclick|javascript:/i.test(inert), inert);
  check('7 page: text and styles stay', /<style>/.test(inert) && /offer/.test(inert), inert);

  check('no errors on the editor page', pageErrors.length === 0, pageErrors);
}
finally
{
  await browser.close();
  await server.close();
}

results.forEach((r) => console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.ok ? '' : `\n     got: ${JSON.stringify(r.got)}`}`));
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
