import { Worker, Job } from 'bullmq';
import { Redis } from 'ioredis';

import type { RunnerScriptExecutionRequest, RunnerScriptExecutionResult } from '@archiyou/core/src/runner/types';
import type { ScriptStatementResult } from '@archiyou/core/src/execution/types';

import { Runner } from '@archiyou/core/src/runner/Runner';
import { isRunnerScriptExecutionRequest } from '@archiyou/core/src/runner/typeguards';
import { convertBinaryToBase64 } from '@archiyou/core/src/utils';
import { scanContentNeeds } from '@archiyou/core/src/modules/contentNeeds';

import { config } from '../config';
import type { QueueTaskData, QueueTaskResult, QueueDebugTask, RedisConfig } from './types';
import { isQueueDebugTask } from './types';
import { connectToRedis } from './utils';
import { installLineFonts } from './lineFonts';
import { SheetContent } from './SheetContent';
import { RecordsContent } from './RecordsContent';
import { makeDbStore } from '../services/MakeDbStore';


//// MAIN CLASS ////

/** "glTF" as a little-endian uint32 — the first 4 bytes of every GLB. */
const GLB_MAGIC = 0x46546c67;
/** magic + version + total length. */
const GLB_HEADER_BYTES = 12;

/** Normalize whatever the runner handed back into bytes, or null if it is not
 *  binary at all. The health check runs the Runner directly, so this is raw output
 *  rather than the base64 wrapper the queue path produces — but accept both, so a
 *  change on that side turns into a clear failure rather than a silent 0-length. */
export function toBytes(output: unknown): Uint8Array | null
{
    if (output instanceof Uint8Array) return output;
    if (output instanceof ArrayBuffer) return new Uint8Array(output);
    if (typeof output === 'object' && output !== null && 'data' in output)
    {
        const wrapper = output as { encoding?: string; data: unknown };
        if (wrapper.encoding === 'base64' && typeof wrapper.data === 'string')
        {
            return Uint8Array.from(Buffer.from(wrapper.data, 'base64'));
        }
        return toBytes(wrapper.data);
    }
    return null;
}

/**
 * Is this output a loadable GLB? Checks the 12-byte container header — magic "glTF",
 * version 2, and a declared total length matching what we hold.
 *
 * Deliberately structural rather than a size threshold. The previous check was
 * `size < 5000` ("a box is around 8000 bytes"); the mesh kernel exports
 * box(10,10,10) in 2804 bytes, so it failed every time — and a failed health check
 * exits the process, so a worker with `restart: unless-stopped` restart-looped
 * forever without ever draining a job. A byte count silently goes stale whenever the
 * exporter changes; the container format does not.
 */
export interface GlbVerdict { ok: boolean; size: number; reason?: string }

export function validateGlb(output: unknown): GlbVerdict
{
    const bytes = toBytes(output);
    if (!bytes || bytes.length < GLB_HEADER_BYTES)
    {
        return { ok: false, size: bytes?.length ?? 0, reason: `GLB output is not readable bytes (${bytes?.length ?? 0})` };
    }

    const header = new DataView(bytes.buffer, bytes.byteOffset, GLB_HEADER_BYTES);
    const magic = header.getUint32(0, true);
    const version = header.getUint32(4, true);
    const declaredLength = header.getUint32(8, true);

    if (magic !== GLB_MAGIC)
    {
        return { ok: false, size: bytes.length, reason: `GLB output is not glTF (magic 0x${magic.toString(16)})` };
    }
    if (version !== 2)
    {
        return { ok: false, size: bytes.length, reason: `GLB declares version ${version}, expected 2` };
    }
    if (declaredLength !== bytes.length)
    {
        return { ok: false, size: bytes.length, reason: `GLB is truncated — header declares ${declaredLength} bytes, got ${bytes.length}` };
    }

    return { ok: true, size: bytes.length };
}

export class ExecutionWorker 
{
    //// SETTINGS ////
    private HEALTH_CHECK_INTERVAL = 60000; // in ms
    private HEALTH_CHECK_TIMEOUT = 5000; // in ms
    /** Component results kept between runs. A detailed house with its drawings has 22, so its
     *  next download need not make them again; with the Runner's own 64 every next size of it
     *  took longer, from 2 to 7 s within ten runs.
     *
     *  Measured again on 2026-12-17, through this worker: a visitor session of ur_tiny_diy with
     *  DETAILED (model changes, four working-drawings downloads, another visitor's house in
     *  between) took 42 s keeping 0, 40 s with 16, 37 s with 24, 39 s with 32, 44 s with 40,
     *  59 s with 64 and 84 s with 128, the worker then at 1.8 GB of its 2 GB. Every result kept
     *  holds its shapes and drawings, and garbage collection goes through all of them again and
     *  again during a run: past 24 that costs more than the hits save. */
    private MAX_COMPONENT_RESULTS = 24;
    //// END SETTINGS ////

    private worker: Worker;
    private redis: Redis;
    private runner: Runner;
    /** The Google Sheets runs read, kept in memory as long as the Runner. */
    private sheets = new SheetContent(config.execution.contentTtlMs,
        { fetchTimeoutMs: Math.min(15_000, config.execution.timeoutMs / 2) });
    /** The datasets runs read with $records(): the public records, asked from the API. */
    private records = new RecordsContent(config.execution.contentTtlMs);

    private healthCheckInterval: NodeJS.Timeout | null = null;

    /** What uses the Runner now, or last did; `runnerBusy` while it does (see withRunner) */
    private runnerTurn: Promise<unknown> = Promise.resolve();
    private runnerBusy = false;

    constructor(redisConfig?: RedisConfig) 
    {
        // Initialize Redis connection
        this.redis = new Redis({
            host: redisConfig?.host || 'localhost',
            port: redisConfig?.port || 6379,
            password: redisConfig?.password,
            maxRetriesPerRequest: null, // Disable automatic retries
            lazyConnect: true, // Don't connect immediately, we'll do it manually with error handling
        });
    }

    /** Initiate the worker by creating a script execution Runner and BullMQ Worker */
    async init(): Promise<this>
    {
        console.info(`ExecutionWorker::init(): Initializing Execution Worker...`);
        console.info(`ExecutionWorker::init(): Initialized Archiyou Execution Runner.`);

        // Test Redis connection before proceeding
        if(connectToRedis(this))
        {
            // Init worker execution runner
            this.runner = await new Runner().load(); 
            installLineFonts(); // documents in Arabic, Japanese or Chinese get their fonts
            this.runner.maxComponentResults = this.MAX_COMPONENT_RESULTS;

            // Initialize BullMQ Worker
            this.worker = new Worker(
                'execution-queue',
                async (job: Job<QueueTaskData>) => 
                {
                    return this.processTask(job.data);
                },
                {
                    connection: this.redis,
                    concurrency: 1, // Process one job at a time per worker - more does not make sense for our heavy script execution tasks
                    // Longer than a run may take: a script keeps the event loop busy, so the lock
                    // is not renewed meanwhile, and a job whose lock ran out is run again
                    lockDuration: config.execution.timeoutMs + 30_000,
                    stalledInterval: 30000, // Check for stalled jobs every 30 seconds
                    maxStalledCount: 1, // Max number of times a job can be stalled before failing
                }
            );
            this.listen();

            console.info(`ExecutionWorker::init(): Started BullMQ Worker and listening for job events...`);

            // Start health check loop
            this.startHealthCheckLoop();
        }

        return this;
    }


    /** Start monitoring the queue */
    public listen()
    {
        // Handle worker events

        this.worker.on('active', (job: Job) =>
        {
            console.log(`ExecutionWorker::on('active'): Picking up job "${job.id}": ${job?.data?.payload?.script?.name || 'DEBUG'}`);
        });

        this.worker.on('completed', (job: Job) => 
        {
            console.log(`ExecutionWorker::on('completed'): Job ${job.id} completed successfully in ${job.finishedOn - job.processedOn}ms`);
        });

        this.worker.on('failed', (job: Job | undefined, err: Error) => 
        {
            console.error(`ExecutionWorker::on('failed'): Job ${job?.id} failed:`, err.message);
        });

        console.info('ExecutionWorker::listen(): Connected and listening for job events...');
    }

    /**
     * Process the task (this is where you'd implement your actual logic)
     * @param QueueTaskData The task data to process
     * @returns The result of processing
     */
    private async processTask(QueueTaskData: QueueTaskData): Promise<QueueTaskResult> 
    {
        const startTime = Date.now();
        
        try 
        {
            const result = await this.executeTask(QueueTaskData);
            console.log(`ExecutionWorker::processTask(): Finished processing task "${QueueTaskData.id}" in ${Date.now() - startTime}ms`);
            return result;
        } 
        catch (error) 
        {
            const duration = Date.now() - startTime;
            console.error(`ExecutionWorker::processTask(): Task "${QueueTaskData.id}" failed after ${duration}ms:`, error);
            
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error',
                result: null,
                duration: duration,
            };
        }
    }

    /** Use the Runner, one at a time. A run starts by resetting the Runner's scope, so one that
     *  starts while another is awaiting something takes its pipelines and shapes away: the health
     *  check did, every minute, and a document then failed on a view that "resolved to undefined" */
    private withRunner<T>(use: () => Promise<T>): Promise<T>
    {
        const turn = this.runnerTurn.then(async () =>
        {
            this.runnerBusy = true;
            try { return await use(); }
            finally { this.runnerBusy = false; }
        });
        this.runnerTurn = turn.catch(() => undefined);
        return turn;
    }

    /**
     * Run a script with a wall-clock cap (SERVER_EXECUTION_TIMEOUT_MS).
     *
     * ⚠️  PARTIAL PROTECTION — read before relying on this. Script code runs on
     * this process's event loop, so the timer below can only fire while the
     * script is awaiting something. A tight synchronous loop (`while(true){}`)
     * starves the timer and this timeout will NOT trigger; the worker stays
     * wedged until the container is killed. Defence for that case is external:
     * BullMQ marks the job stalled when the lock can't be renewed, and the
     * compose service sets cpus/mem_limit/pids_limit with a restart policy.
     *
     * What this DOES stop: scripts that yield — long awaits, slow I/O, runaway
     * async recursion — which is the common accidental case.
     *
     * The real fix is to run scripts in a killable worker_thread or a per-job
     * container; until then /execute is restricted to trusted authors
     * (config.execution.allowedAuthors).
     */
    private async executeWithTimeout(request: RunnerScriptExecutionRequest)
    {
        const { timeoutMs } = config.execution;
        let timer: NodeJS.Timeout | undefined;
        // Node has no `location`, so a root-relative asset path in the script — the
        // default document titleblock logo is '/img/archiyou_logo_header.png' — has
        // nothing to resolve against and the image is silently dropped. Tell the run
        // where the app is served from. The api stamps it (serverRunRequest); this is the
        // fallback for a request without one, and only right where the worker has
        // FRONTEND_URL, which the compose worker does not.
        const runRequest: RunnerScriptExecutionRequest = {
            ...request,
            appBaseUrl: request.appBaseUrl ?? config.frontendUrl,
        };
        // set when the job timed out: a run still waiting for a sheet must not start then, on the
        // Runner the next job uses
        const job = { timedOut: false };
        try
        {
            return await Promise.race([
                this.executeWithContent(runRequest, job),
                new Promise<never>((_, reject) =>
                {
                    timer = setTimeout(
                        () =>
                        {
                            job.timedOut = true;
                            reject(new Error(`Script execution exceeded ${timeoutMs}ms`));
                        },
                        timeoutMs,
                    );
                }),
            ]);
        }
        finally
        {
            if (timer) clearTimeout(timer);
        }
    }

    /**
     * Run with the Google Sheets the script reads (SheetContent): those its code names, fetched
     * before the run. When the run still stops for a sheet (named some other way, or imported by
     * one), that one too, and the run once more.
     */
    private async executeWithContent(request: RunnerScriptExecutionRequest, job: { timedOut: boolean }): Promise<RunnerScriptExecutionResult>
    {
        const execute = (content: RunnerScriptExecutionRequest['content']) =>
        {
            if (job.timedOut) throw new Error('Script execution timed out while fetching its Google Sheets');
            return this.runner.execute({ ...request, content });
        };
        const code = (request.script as { code?: unknown })?.code;
        const needs = typeof code === 'string' ? scanContentNeeds(code) : [];
        const named = await this.sheets.resolve(needs);
        // the snapshot of the product sheet the code reckons with (make.db()), kept on this server
        const db = makeDbStore.resolve(needs);
        // and the datasets it reads ($records()): their public records, from the API
        const apiUrl = request.componentLibraryUrl;
        const sets = await this.records.resolve(needs, apiUrl);
        let content = { ...(request.content ?? {}), ...named.content, ...db.content, ...sets.content };
        let problems = [...named.problems, ...db.problems, ...sets.problems];
        let result = await execute(content);

        // what the run still stopped for, and was not tried before it
        const tried = new Set(needs.map(n => n.id));
        const missing = (result.needs?.content ?? []).filter(n => (n.kind === 'google-sheet' || n.kind === 'make-db' || n.kind === 'records') && !tried.has(n.id) && !content[`${n.kind}:${n.id}`]);
        if (missing.length)
        {
            const sheets = await this.sheets.resolve(missing);
            const dbs = makeDbStore.resolve(missing);
            const moreSets = await this.records.resolve(missing, apiUrl);
            const more = { content: { ...sheets.content, ...dbs.content, ...moreSets.content }, problems: [...sheets.problems, ...dbs.problems, ...moreSets.problems] };
            problems = [...problems, ...more.problems];
            if (Object.keys(more.content).length)
            {
                content = { ...content, ...more.content };
                result = await execute(content);
            }
        }
        // stopped for a sheet the server cannot read: say why first, the module's message is the editor's
        if (result.needs && problems.length)
        {
            const errors = problems.map(message => ({ status: 'error', code: '', message }) as ScriptStatementResult);
            result.errors = [...errors, ...(result.errors ?? [])];
        }
        return result;
    }

    /**
     * Execute the actual task logic
     */
    private async executeTask(QueueTaskData: QueueTaskData): Promise<QueueTaskResult>
    {
        const payload = QueueTaskData.payload as QueueDebugTask|RunnerScriptExecutionRequest;

        // Debug task
        if (isQueueDebugTask(payload))
        {
            const debugTask = payload as QueueDebugTask;
            console.log(`ExecutionWorker::executeTask(): Processing DEBUG task with message "${debugTask.message}" for ${debugTask.wait}ms`);
            await new Promise(resolve => setTimeout(resolve, debugTask.wait));
            return {
                success: true,
                result: QueueTaskData.payload, // TODO: change this to actual result
                duration: Date.now() - QueueTaskData.timestamp, // Calculate duration
            };
        }
        // Execution request
        else if(isRunnerScriptExecutionRequest(payload))
        {
            const executionRequest = payload as RunnerScriptExecutionRequest;
            const RunnerScriptExecutionResult = await this.withRunner(() => this.executeWithTimeout(executionRequest));

            // We need to prepare the result for JSON serialization - all binary data is converted to base64 strings
            const RunnerScriptExecutionResultBase64 = convertBinaryToBase64(RunnerScriptExecutionResult);
            
            if (RunnerScriptExecutionResult.status === 'error')
            {
                return {
                    success: false,
                    request: executionRequest, // original request in response for debugging
                    // Take over error message from RunnerScriptExecutionResult
                    error: RunnerScriptExecutionResult.errors?.[0]?.message || 'Execution error', 
                    messages: RunnerScriptExecutionResult.messages || [],
                    result: null,
                    duration: Date.now() - QueueTaskData.timestamp, // Calculate duration
                };
            }
            else {
                return {
                    success: true,
                    request: executionRequest, // original request in response for debugging
                    // messages: [], // in result as requested in response.messages
                    result: RunnerScriptExecutionResultBase64 || null, // Return outputs or null if not available
                    duration: Date.now() - QueueTaskData.timestamp, // Calculate duration
                };
            }
                
        }
        // Unknown task type
        else {
            return {
                success: false,
                error: 'Unknown task type',
                result: null,
                duration: Date.now() - QueueTaskData.timestamp, // Calculate duration
            }
        }
      
    }

    /**
     * Clean up worker resources
     */
    public async close(): Promise<void> 
    {
        await this.worker?.close();
        this.redis?.disconnect(false); // just disconnect without waiting for reconnection
    }

    startHealthCheckLoop()
    {
        console.info(`ExecutionWorker::startHealthCheckLoop(): Starting health check loop (interval: ${this.HEALTH_CHECK_INTERVAL}ms, timeout: ${this.HEALTH_CHECK_TIMEOUT}ms)...`);
        this.healthCheckInterval = setInterval(
            async () => { await this.checkHealth(); },
            this.HEALTH_CHECK_INTERVAL);
    }
    
    /**
     * Health check that executes a test script and verifies GLB output.
     * If the check fails, the worker process exits with code 1.
     * Skipped while a job runs: that uses the Runner, and shows that it works.
     * @returns Promise<boolean> - true if health check passes, or was skipped
     */
    async checkHealth(): Promise<boolean>
    {
        if (this.runnerBusy) return true;

        console.info(`ExecutionWorker::checkHealth(): ✅ Running health check...`);
        
        try 
        {
            // Verify runner is initialized
            if (!this.runner) 
            {
                console.error(`ExecutionWorker::checkHealth(): Runner not initialized`);
                process.exit(1);
            }

            const startTime = Date.now();

            // Create timeout promise
            const timeoutPromise = new Promise<never>((_, reject) => {
                setTimeout(() => {
                    reject(new Error(`Health check timed out after ${this.HEALTH_CHECK_TIMEOUT}ms`));
                }, this.HEALTH_CHECK_TIMEOUT);
            });

            // Execute a simple test script that creates a box with timeout
            const result = await Promise.race([
                this.withRunner(() => this.runner.execute({
                    kernel: 'mesh',
                    script: {
                        code: `box(10, 10, 10);`,
                    },
                    params: {},
                    outputs: ['default/model/glb']
                })),
                timeoutPromise
            ]);

            const duration = Date.now() - startTime;

            // Check execution status
            if (result.status !== 'success') 
            {
                console.error(`ExecutionWorker::checkHealth(): Execution failed with status "${result.status}"`);
                if (result.errors?.length) 
                {
                    console.error(`ExecutionWorker::checkHealth(): Errors:`, result.errors);
                }
                process.exit(1);
            }

            // Check for outputs
            if (!result.outputs || result.outputs.length === 0) 
            {
                console.error(`ExecutionWorker::checkHealth(): No outputs returned`);
                process.exit(1);
            }

            // Find GLB output and verify it has content
            const glbOutput = result.outputs.find(o => o.path?.format === 'glb');
            
            if (!glbOutput) 
            {
                console.error(`ExecutionWorker::checkHealth(): No GLB output found in results`);
                process.exit(1);
            }

            if (!glbOutput.output) 
            {
                console.error(`ExecutionWorker::checkHealth(): GLB output is empty`);
                process.exit(1);
            }

            // Structural check on the GLB container, not a byte count — see validateGlb.
            const verdict = validateGlb(glbOutput.output);

            if (!verdict.ok)
            {
                console.error(`ExecutionWorker::checkHealth(): ${verdict.reason}`);
                process.exit(1);
            }

            const glbSize = verdict.size;

            console.info(`ExecutionWorker::checkHealth(): Health check passed in ${duration}ms (GLB: ${glbSize} bytes)`);

            return true;
        } 
        catch (error) 
        {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            console.error(`ExecutionWorker::checkHealth(): Health check failed: ${errorMessage}`);
            process.exit(1);
        }
    }
}

