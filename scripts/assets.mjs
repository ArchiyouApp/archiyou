/**
 * assets — keep images for your scripts on an Archiyou server (routes/assets.ts), and get the
 * URLs a script names: `doc.image('https://…/api/assets/you/page-3fa9c2d1e0b4.svg')`.
 *
 *   pnpm assets upload <file>...     upload SVG/PNG/JPEG/WebP files; prints each URL
 *   pnpm assets list                 your assets with their URLs
 *
 *   --api <url>   the API (default https://next.archiyou.com/api, or ARCHIYOU_API)
 *
 * Signs in with your username or email and password, asked at the prompt (or a token in
 * ARCHIYOU_TOKEN). Nothing is stored. An asset is public by its URL; the same bytes give the
 * same URL, so uploading again changes nothing.
 *
 * Exit codes: 0 done, 1 failed, 2 usage.
 */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

const argv = process.argv.slice(2);
const flag = (name) =>
{
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const positional = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
const [command, ...files] = positional;
const API = (flag('api') ?? process.env.ARCHIYOU_API ?? 'https://next.archiyou.com/api').replace(/\/+$/, '');

function usage(message)
{
  if (message) console.error(message);
  console.error('usage: pnpm assets upload <file>... | pnpm assets list   [--api https://next.archiyou.com/api]');
  process.exit(2);
}

/** Ask at the terminal; a password is not echoed */
async function ask(question, hidden = false)
{
  let muted = false;
  const output = new Writable({ write: (chunk, _enc, done) => { if (!muted) process.stdout.write(chunk); done(); } });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  const answer = rl.question(question);
  muted = hidden;
  const value = await answer;
  rl.close();
  if (hidden) process.stdout.write('\n');
  return value.trim();
}

async function token()
{
  if (process.env.ARCHIYOU_TOKEN) return process.env.ARCHIYOU_TOKEN;
  if (!process.stdin.isTTY) usage('No terminal to sign in at: set ARCHIYOU_TOKEN');
  const email = await ask(`Sign in to ${API}\n  username or email: `);
  const password = await ask('  password: ', true);
  const res = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.token) throw new Error(`Could not sign in: ${body.error ?? res.status}`);
  return body.token;
}

async function main()
{
  if (command === 'upload')
  {
    if (files.length === 0) usage('Name the files to upload');
    const auth = { authorization: `Bearer ${await token()}` };
    let failed = 0;
    for (const file of files)
    {
      const res = await fetch(`${API}/assets/${encodeURIComponent(basename(file))}`, {
        method: 'POST', headers: { ...auth, 'content-type': 'application/octet-stream' }, body: readFileSync(file),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { failed++; console.error(`✗ ${file}: ${body.error ?? res.status}`); continue; }
      console.log(`✓ ${file}\n  ${body.data.href}`);
    }
    return failed ? 1 : 0;
  }
  if (command === 'list')
  {
    const res = await fetch(`${API}/assets`, { headers: { authorization: `Bearer ${await token()}` } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
    body.data.forEach(a => console.log(`${a.href}  (${Math.round(a.bytes / 1024)} KB, ${a.modified.slice(0, 10)})`));
    return 0;
  }
  usage(command ? `Unknown command "${command}"` : undefined);
}

main().then(code => process.exit(code ?? 0), (error) => { console.error(`FAILED: ${error.message}`); process.exit(1); });
