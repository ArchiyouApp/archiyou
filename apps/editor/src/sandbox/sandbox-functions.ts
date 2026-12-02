/**
 * sandbox-functions.ts — call a script function (a handle's mapping, a dimension's remap)
 * in the sandbox instead of on the editor's page.
 *
 * Such a function reaches the viewer as source text. Rebuilding it on the page would run
 * the code of whoever wrote the script with the visitor's login in reach. So it is called
 * in a sandbox page kept for this (a small one: no kernel is loaded there), and only its
 * plain-data answer comes back.
 */
import type { ScriptFunctionCall, ScriptFunctionOutcome } from '@archiyou/ui/viewer/handle-param.js';

import { SANDBOX_TAG } from './protocol';
import { openSandboxFrame, type SandboxFrame } from './sandbox-frame';

let frame: SandboxFrame | null = null;
let lastId = 0;
const waiting = new Map<number, { resolve: (outcome: ScriptFunctionOutcome) => void; reject: (err: Error) => void }>();

function functionsFrame(sandbox: string): SandboxFrame
{
  if (frame) return frame;
  frame = openSandboxFrame(sandbox);
  frame.listen((message) =>
  {
    if (message.type !== 'called') return;
    const call = waiting.get(message.id);
    if (!call) return;
    waiting.delete(message.id);
    if (message.outcome && Array.isArray(message.outcome.args)) call.resolve(message.outcome);
    else call.reject(new Error(message.error ?? 'The function gave no answer'));
  });
  return frame;
}

/** Call the function in the sandbox on `sandbox`. Rejects when it throws, takes too long
 *  or leaves something behind that is not plain data. */
export function callInSandbox(sandbox: string, call: ScriptFunctionCall): Promise<ScriptFunctionOutcome>
{
  const id = ++lastId;
  return new Promise<ScriptFunctionOutcome>((resolve, reject) =>
  {
    waiting.set(id, { resolve, reject });
    functionsFrame(sandbox).post({ tag: SANDBOX_TAG, type: 'call', id, call }).catch((err) =>
    {
      waiting.delete(id);
      reject(err as Error);
    });
  });
}
