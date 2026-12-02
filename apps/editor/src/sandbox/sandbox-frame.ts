/**
 * sandbox-frame.ts — the editor's side of the sandbox page: a hidden iframe on the
 * sandbox origin, and the messages to and from it (protocol.ts).
 *
 * WHERE THE SANDBOX IS. VITE_SANDBOX_ORIGIN names it (https://run.example.com). In
 * development nothing has to be set: the dev server answers on both `localhost` and
 * `127.0.0.1`, which are different origins to a browser, so the editor on one takes the
 * other as its sandbox. Without a sandbox origin (a self-hosted build that set none)
 * scripts of other people run in the editor's own worker, as before, without the login
 * token; sandboxOrigin() is then null.
 */
import { SANDBOX_TAG, type ToSandbox, type FromSandbox } from './protocol';

const DEV_TWINS: Record<string, string> = { 'localhost': '127.0.0.1', '127.0.0.1': 'localhost' };

function resolveSandboxOrigin(): string | null
{
  const set = (import.meta.env['VITE_SANDBOX_ORIGIN'] as string | undefined)?.trim();
  if (set) return new URL(set).origin;
  if (!import.meta.env.DEV || typeof location === 'undefined') return null;
  const twin = DEV_TWINS[location.hostname];
  return twin ? `${location.protocol}//${twin}${location.port ? `:${location.port}` : ''}` : null;
}

let origin: string | null | undefined;
let warned = false;

/** The origin scripts of other people run on, or null when this build has none. */
export function sandboxOrigin(): string | null
{
  if (origin === undefined) origin = resolveSandboxOrigin();
  if (origin === null && !warned && typeof console !== 'undefined')
  {
    warned = true;
    console.warn('No sandbox origin is set (VITE_SANDBOX_ORIGIN): scripts of other people run in the editor\'s own worker, without your login.');
  }
  // The same origin would be no wall at all
  return (origin && typeof location !== 'undefined' && origin === location.origin) ? null : origin;
}

/** How long the sandbox page may take to load before a run on it is given up */
const LOAD_TIMEOUT_MS = 20_000;

export interface SandboxFrame
{
  /** Send a message once the page listens. Rejects when the page never loaded. */
  post(message: ToSandbox, transfer?: Transferable[]): Promise<void>;
  /** Hear what the page says; returns the function that stops listening. */
  listen(heard: (message: FromSandbox) => void): () => void;
  /** Take the page away, with every worker in it. */
  remove(): void;
}

/** Open a sandbox page. Each one has its own workers; removing it ends them. */
export function openSandboxFrame(sandbox: string): SandboxFrame
{
  const frame = document.createElement('iframe');
  // Scripts, and its own origin so it can start workers. No forms, pop-ups, downloads
  // or navigating the editor's tab.
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('tabindex', '-1');
  frame.hidden = true;
  frame.src = `${sandbox}/sandbox.html`;

  const listeners = new Set<(message: FromSandbox) => void>();
  const onMessage = (e: MessageEvent) =>
  {
    // Only this page, on the origin it was opened on, and only our messages
    if (e.source !== frame.contentWindow || e.origin !== sandbox || e.data?.tag !== SANDBOX_TAG) return;
    [...listeners].forEach((heard) => heard(e.data as FromSandbox));
  };
  window.addEventListener('message', onMessage);

  const ready = new Promise<void>((resolve, reject) =>
  {
    const timer = setTimeout(() => reject(new Error(`The sandbox (${sandbox}) did not load`)), LOAD_TIMEOUT_MS);
    listeners.add((message) =>
    {
      if (message.type !== 'ready') return;
      clearTimeout(timer);
      resolve();
    });
  });
  ready.catch(() => undefined); // whoever posts hears it

  document.body.appendChild(frame);

  return {
    async post(message, transfer = [])
    {
      await ready;
      frame.contentWindow?.postMessage(message, sandbox, transfer);
    },
    listen(heard)
    {
      listeners.add(heard);
      return () => { listeners.delete(heard); };
    },
    remove()
    {
      window.removeEventListener('message', onMessage);
      listeners.clear();
      frame.remove();
    },
  };
}
