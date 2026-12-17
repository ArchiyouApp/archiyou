import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';

import type { RedisConfig, QueueTaskData, QueueDebugTask, QueueTaskResult } from './types';
import type { RunnerScriptExecutionRequest } from '@archiyou/core/src/runner/types';

import { connectToRedis } from './utils';


//// MAIN CLASS ////

export class ExecutionBroker 
{
    //// SETTINGS ////
    /** Waiting in the queue and the run itself: longer than one run may take
     *  (SERVER_EXECUTION_TIMEOUT_MS), since the worker does one at a time. */
    private readonly TIMEOUT_MS = 90_000;
    
    //// END SETTINGS ////

    private queue: Queue;
    private queueEvents: QueueEvents;
    private redis: Redis;

    constructor(redisConfig?: RedisConfig) 
    {
        // NOTE: any environment variables should be loaded before this point

        // Initialize Redis connection
        this.redis = new Redis(
        {
            host: redisConfig?.host || process.env.SERVER_REDIS_HOST || 'localhost',
            // Was hardcoded to 6379, silently ignoring SERVER_REDIS_PORT — so a
            // non-default Redis port worked for the worker but not the broker.
            port: redisConfig?.port || Number(process.env.SERVER_REDIS_PORT) || 6379,
            password: redisConfig?.password || process.env.SERVER_REDIS_PASSWORD || undefined,
            maxRetriesPerRequest: null, // Disable automatic retries
            lazyConnect: true, // Don't connect immediately, we'll do it manually with error handling
        });
      
    }

    public async init():Promise<this>
    {
        // Test Redis connection before proceeding
        if(await connectToRedis(this))
        {
            // Initialize BullMQ Queue
            this.queue = new Queue('execution-queue', 
            {
                connection: this.redis,
                defaultJobOptions: {
                    // Kept for a day, and no more than 50: a job holds its whole result (the
                    // working drawings of a house are 9 MB), in Redis memory and its append
                    // file. BullMQ's age is in SECONDS; this once said 1000 * 60 * 60 * 24,
                    // which kept every job for 1000 days (1.3 GB in Redis on next, Dec 2026).
                    removeOnComplete: { age: 60 * 60 * 24, count: 50 },
                    removeOnFail: { age: 60 * 60 * 24, count: 50 },
                    attempts: 1,
                },
                // The events stream (what QueueEvents and waitUntilFinished() read) holds the
                // result of every finished job too, in its 'completed' event. BullMQ keeps
                // 10,000 events by default: hundreds of MB. Our QueueEvents only reads what
                // comes in while it waits, a few events per job, so a short stream will do.
                streams: { events: { maxLen: 100 } },
            });

            // Initialize QueueEvents for listening to job events
            this.queueEvents = new QueueEvents('execution-queue', {
                connection: this.redis,
            });
        }
        else {
            throw new Error(`Failed to connect to Redis at ${this.redis.options.host}:${this.redis.options.port}. Cannot initialize ExecutionBroker.`);
        }

        return this;
    }

    /**
     * Add a task to the queue and wait for completion
     * @param taskData The data to process
     * @returns Promise that resolves with the result or null after timeout
     * 
     * Structure of models of queue:
     *  QueueTaskData
     *       ↳ payload => RunnerScriptExecutionRequest or QueueDebugTask
     *        ...
     *  ==> result:
     *   QueueTaskResult
     *       ↳ result => RunnerScriptExecutionResult or data (for debug)
     *        ...
     *
     * NOTE: On timeouts the task will be marked as completed, but result is null
     */
    async submitTask(taskData: any|RunnerScriptExecutionRequest|QueueDebugTask, timeout:number = this.TIMEOUT_MS): Promise<QueueTaskResult> 
    {
        let job;
        try {
            // Job is a running task in the queue
            job = await this.queue.add('task', 
                {
                    id: `task-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
                    payload: taskData,
                    timestamp: Date.now(),
                    timeout: timeout, // Optional timeout in milliseconds
                } as QueueTaskData
            );
            
            // Wait for job completion with timeout
            const result = await job.waitUntilFinished(this.queueEvents, this.TIMEOUT_MS) as QueueTaskResult;
            return result;
        } 
        catch (error) 
        {
            console.error('ExecutionBroker::submitTask(): Job failed:', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error',
                result: null,
                duration: Date.now() - job.timestamp, // Duration is 0 if job failed
            } as QueueTaskResult;
        }
    }

    /**
     * Get queue statistics
     */
    async getQueueStats() 
    {
        const waiting = await this.queue.getWaiting();
        const active = await this.queue.getActive();
        const completed = await this.queue.getCompleted();
        const failed = await this.queue.getFailed();

        return {
            waiting: waiting.length,
            active: active.length,
            completed: completed.length,
            failed: failed.length,
        };
    }

    /**
     * How many execution workers listen on the queue right now (signals: worker.down).
     */
    async countWorkers(): Promise<number>
    {
        return (await this.queue.getWorkers()).length;
    }

    /**
     * Clean up resources
     */
    async close(): Promise<void> 
    {
        await this.queue.close();
        await this.queueEvents.close();
        await this.redis.quit();
    }
}


