/**
 * mcp/app/files.ts — the files the MCP App's pages load from this server (routes/mcpApp.ts
 * serves them): the app, its Runner worker and the mesh kernel, built by
 * `pnpm --filter @archiyou/editor build:mcp-app` into apps/editor/dist-mcp-app, and two small
 * files the probe tries to load.
 */

import { existsSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUILT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../editor/dist-mcp-app');

/** Where the app's files are, from the page's point of view. */
export const APP_FILES_PATH = '/mcp-app';

export type AppFile = { type: string } & ({ path: string } | { text: string });

const JS = 'text/javascript; charset=utf-8';
const TYPES: Record<string, string> = {
  js: JS,
  wasm: 'application/wasm',
  css: 'text/css; charset=utf-8',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
};

/** What the probe's worker does: say whether eval and WebAssembly work inside a worker. */
export const PROBE_WORKER_SOURCE = `
  self.onmessage = async (event) => {
    const out = { started: true };
    try { out.eval = new Function('return 6 * 7')() === 42; } catch (err) { out.eval = String(err); }
    try { const { instance } = await WebAssembly.instantiate(event.data.wasm); out.wasm = instance.exports.add(2, 3) === 5; } catch (err) { out.wasm = String(err); }
    self.postMessage(out);
  };`;

/** The probe's files: can a module, and a worker, come from this server? */
const PROBE_FILES: Record<string, string> = {
  'probe/module.js': 'export const answer = 42;\n',
  'probe/worker.js': PROBE_WORKER_SOURCE,
};

/** The built files, as they are now (their names carry a hash), by their path in the folder. */
function builtFiles(): string[]
{
  if (!existsSync(BUILT)) return [];
  return (readdirSync(BUILT, { recursive: true }) as string[])
    .map((name) => name.split('\\').join('/'))
    .filter((name) => /^([\w-]+\/)?[\w.-]+$/.test(name) && (name.split('.').pop() as string) in TYPES);
}

/** The mesh kernel's WASM, as the app's build emitted it. */
function meshWasm(names: string[]): string | undefined
{
  return names.find((name) => /^assets\/meshup_bg-[\w-]+\.wasm$/.test(name));
}

/** The addresses of the mesh kernel's module and WASM, or null when they are not built. */
export function kernelFiles(): { module: string; wasm: string } | null
{
  const names = builtFiles();
  const wasm = meshWasm(names);
  return names.includes('kernel.js') && wasm ? { module: `${APP_FILES_PATH}/kernel.js`, wasm: `${APP_FILES_PATH}/${wasm}` } : null;
}

/** What the viewer page loads: its module, the Runner's worker, the kernel's WASM, and the
 *  folder of the worker's own files. Null when the app is not built. */
export function viewerFiles(): { module: string; worker: string; wasm: string; assets: string } | null
{
  const names = builtFiles();
  const wasm = meshWasm(names);
  if (!names.includes('viewer.js') || !names.includes('runner-worker.js') || !wasm) return null;
  return {
    module: `${APP_FILES_PATH}/viewer.js`,
    worker: `${APP_FILES_PATH}/runner-worker.js`,
    wasm: `${APP_FILES_PATH}/${wasm}`,
    assets: `${APP_FILES_PATH}/`,
  };
}

/** Every file, by its address after /mcp-app/. */
export function appFiles(): Map<string, AppFile>
{
  const files = new Map<string, AppFile>(builtFiles()
    .map((name) => [name, { path: resolve(BUILT, name), type: TYPES[name.split('.').pop() as string] }]));
  Object.entries(PROBE_FILES).forEach(([name, text]) => files.set(name, { text, type: JS }));
  return files;
}
