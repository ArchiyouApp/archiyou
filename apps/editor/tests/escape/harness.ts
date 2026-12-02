/**
 * harness.ts — the page the escape suite drives (run.mjs). It stands for the editor: it
 * runs scripts through the editor's own runScript(), so what is tested is the path a
 * visitor's browser takes, and offers that to the test as `window.escape`.
 */
import { runScript, stopExecution } from '../../src/services/execution-service';
import { callScriptFunction } from '@archiyou/ui/viewer/handle-param.js';
import { inertPage } from '@archiyou/ui/utils/inert-page.js';

/** A run of `code` as the script of `author`, and what it printed on its ESCAPE line. */
async function run(code: string, author: string | null, timeoutMs?: number)
{
  const script = author ? { code, author, published: {} } : { code };
  const result = await runScript({ script, outputs: ['default/model/glb'] } as any, { timeoutMs });
  const texts = (result?.messages ?? []).map((m) => String(m.message));
  const line = texts.find((t) => t.startsWith('ESCAPE '));
  return {
    status: result?.status ?? null,
    errors: (result?.errors ?? []).map((e) => String(e.message)),
    escape: line ? JSON.parse(line.slice('ESCAPE '.length)) : null,
    glb: !!result?.outputs?.length,
    sandboxFrames: [...document.querySelectorAll('iframe')].map((f) => new URL(f.src).origin),
  };
}

/** A script function as the viewer calls it, after a run decided whose script is shown. */
async function call(src: string, args: any[])
{
  try { return { returned: (await callScriptFunction({ src, args })).returned }; }
  catch (err) { return { failed: String((err as Error).message) }; }
}

(window as any).escape = { run, call, stop: stopExecution, inertPage };
