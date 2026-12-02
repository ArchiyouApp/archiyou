/**
 * protocol.ts — what the editor and its sandbox page say to each other.
 *
 * The sandbox is a page of another origin in a hidden iframe (plans/SAFE_EXEC.md §4). It
 * holds no login and its CSP lets no request leave, so a script that runs there, with
 * core and the kernels, has nothing to take and nowhere to send it. These few messages
 * are all that crosses; both sides check where a message comes from before reading it.
 */
import type { ScriptFunctionCall, ScriptFunctionOutcome } from '@archiyou/ui/viewer/handle-param.js';

/** Marks a message as one of ours */
export const SANDBOX_TAG = 'archiyou-sandbox';

/** Editor → sandbox page */
export type ToSandbox =
  /** Start the runner worker and connect it to this port (Comlink, see sandbox.worker.ts) */
  | { tag: typeof SANDBOX_TAG; type: 'runner'; port: MessagePort }
  /** Stop the runner worker, whatever it is doing */
  | { tag: typeof SANDBOX_TAG; type: 'terminate' }
  /** Call a script function (a handle's mapping, a dimension's remap) */
  | { tag: typeof SANDBOX_TAG; type: 'call'; id: number; call: ScriptFunctionCall };

/** Sandbox page → editor */
export type FromSandbox =
  /** The page is loaded and listens */
  | { tag: typeof SANDBOX_TAG; type: 'ready' }
  /** The answer to a 'call' */
  | { tag: typeof SANDBOX_TAG; type: 'called'; id: number; outcome?: ScriptFunctionOutcome; error?: string };

/** Sandbox page → its function worker, and back */
export interface FunctionJob
{
  id: number;
  call: ScriptFunctionCall;
}

export interface FunctionJobDone
{
  id: number;
  outcome?: ScriptFunctionOutcome;
  error?: string;
}

/** How long a script function may take. It maps one drag to a value: milliseconds. */
export const FUNCTION_TIMEOUT_MS = 1000;
