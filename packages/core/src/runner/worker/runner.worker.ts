/**
 * runner.worker.ts
 *
 * The Web Worker entry that owns a {@link Runner} instance and exposes it over
 * Comlink. This is the transport half of {@link RunnerWorker} — all ergonomics
 * (script normalization, output extraction) live on the main-thread class.
 *
 * What it exposes is in runnerApi.ts.
 */

import * as Comlink from 'comlink';

import { createRunnerApi } from './runnerApi';

export type { ArchiyouCoreApi } from './runnerApi';

Comlink.expose(createRunnerApi());
