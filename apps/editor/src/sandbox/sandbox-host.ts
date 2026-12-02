/**
 * sandbox-host.ts — the script of the sandbox page (sandbox.html).
 *
 * It only passes things on: the port for the runner goes to the runner worker, calls of
 * script functions go to the function worker. Nothing a script wrote runs on this page
 * itself.
 *
 * Messages are taken from the page that embeds this one and no other. When the build
 * names the editor's origins (VITE_SANDBOX_PARENTS, comma separated) the parent must be
 * one of them too. That is tidiness, not the wall: this page has nothing to protect.
 */
import { SANDBOX_TAG, FUNCTION_TIMEOUT_MS, type ToSandbox, type FromSandbox, type FunctionJob, type FunctionJobDone } from './protocol';

const PARENTS = ((import.meta.env['VITE_SANDBOX_PARENTS'] as string | undefined) ?? '')
  .split(',').map((s) => s.trim()).filter(Boolean);

let runner: Worker | null = null;
let functions: Worker | null = null;
const waiting = new Map<number, (done: FunctionJobDone) => void>();

function functionWorker(): Worker
{
  if (functions) return functions;
  functions = new Worker(new URL('./function.worker.ts', import.meta.url), { type: 'module' });
  functions.addEventListener('message', (e: MessageEvent<FunctionJobDone>) =>
  {
    waiting.get(e.data?.id)?.(e.data);
  });
  return functions;
}

/** End the function worker with every call still waiting on it: one of them hangs. */
function stopFunctionWorker(why: string): void
{
  functions?.terminate();
  functions = null;
  [...waiting.entries()].forEach(([id, done]) => done({ id, error: why }));
}

function callFunction(job: FunctionJob): Promise<FunctionJobDone>
{
  return new Promise((resolve) =>
  {
    const timer = setTimeout(() => stopFunctionWorker(`The function took longer than ${FUNCTION_TIMEOUT_MS} ms`), FUNCTION_TIMEOUT_MS);
    waiting.set(job.id, (done) =>
    {
      clearTimeout(timer);
      waiting.delete(job.id);
      resolve(done);
    });
    functionWorker().postMessage(job);
  });
}

window.addEventListener('message', async (e: MessageEvent<ToSandbox>) =>
{
  if (e.source !== window.parent || e.data?.tag !== SANDBOX_TAG) return;
  if (PARENTS.length && !PARENTS.includes(e.origin)) return;
  const message = e.data;

  if (message.type === 'runner')
  {
    runner?.terminate();
    runner = new Worker(new URL('./sandbox.worker.ts', import.meta.url), { type: 'module' });
    runner.postMessage({ type: 'port', port: message.port }, [message.port]);
  }
  else if (message.type === 'terminate')
  {
    runner?.terminate();
    runner = null;
  }
  else if (message.type === 'call')
  {
    const done = await callFunction({ id: message.id, call: message.call });
    const answer: FromSandbox = { tag: SANDBOX_TAG, type: 'called', ...done };
    window.parent.postMessage(answer, e.origin);
  }
});

// To whoever embeds this page: it says nothing but that it listens.
const ready: FromSandbox = { tag: SANDBOX_TAG, type: 'ready' };
window.parent.postMessage(ready, '*');
