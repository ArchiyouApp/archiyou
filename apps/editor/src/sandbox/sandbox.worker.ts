/**
 * sandbox.worker.ts — the runner worker of the sandbox page.
 *
 * The same Runner API as core's own worker entry, but talking over the MessagePort the
 * editor handed in, so the editor reaches it straight (Comlink) across the origin wall.
 * The editor gives init() a bridge; from then on fetch() in this worker asks the editor
 * for everything that is not one of the sandbox's own files (core: runner/bridge.ts).
 */
import * as Comlink from 'comlink';

import { createRunnerApi } from '@archiyou/core/src/runner/worker/runnerApi';

self.addEventListener('message', (e: MessageEvent) =>
{
  const port = e.data?.port;
  if (e.data?.type !== 'port' || !(port instanceof MessagePort)) return;
  Comlink.expose(createRunnerApi(), port);
}, { once: true });
