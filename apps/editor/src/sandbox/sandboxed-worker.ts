/**
 * sandboxed-worker.ts — a runner worker on the sandbox origin, in the shape of a Worker.
 *
 * RunnerWorker (core) takes a function that makes its worker. This makes one that lives in
 * a sandbox page instead of in the editor: the editor keeps one end of a MessageChannel
 * and the page hands the other to its worker, so Comlink talks to that worker directly.
 * terminate() takes the whole page away, which ends the worker whatever it is doing.
 */
import { SANDBOX_TAG } from './protocol';
import { openSandboxFrame } from './sandbox-frame';

export function createSandboxedWorker(sandbox: string): Worker
{
  const { port1, port2 } = new MessageChannel();
  const frame = openSandboxFrame(sandbox);

  const worker = {
    onerror: null as ((event: ErrorEvent | Event) => void) | null,
    postMessage: (message: unknown, transfer?: Transferable[]) => port1.postMessage(message, transfer ?? []),
    addEventListener: port1.addEventListener.bind(port1),
    removeEventListener: port1.removeEventListener.bind(port1),
    start: () => port1.start(),
    terminate()
    {
      frame.post({ tag: SANDBOX_TAG, type: 'terminate' }).catch(() => undefined);
      port1.close();
      frame.remove();
    },
  };

  // What is posted to port1 before the page listens waits in the channel
  frame.post({ tag: SANDBOX_TAG, type: 'runner', port: port2 }, [port2])
    .catch((err) =>
    {
      console.error(err);
      worker.onerror?.(new ErrorEvent('error', { message: (err as Error).message }));
    });

  return worker as unknown as Worker;
}
