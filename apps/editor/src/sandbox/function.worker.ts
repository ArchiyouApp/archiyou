/**
 * function.worker.ts — calls script functions (a handle's mapping, a dimension's remap)
 * inside the sandbox. A worker of its own, so a function that never returns can be
 * stopped (sandbox-host.ts ends this worker) and holds up no page.
 */
import { runScriptFunctionHere } from '@archiyou/ui/viewer/handle-param.js';

import type { FunctionJob, FunctionJobDone } from './protocol';

const answer = (done: FunctionJobDone) => (self as unknown as Worker).postMessage(done);

self.addEventListener('message', (e: MessageEvent<FunctionJob>) =>
{
  const { id, call } = e.data;
  try
  {
    // posting can fail too: what the function left behind may not be plain data
    answer({ id, outcome: runScriptFunctionHere(call) });
  }
  catch (err)
  {
    answer({ id, error: String((err as Error)?.message ?? err) });
  }
});
