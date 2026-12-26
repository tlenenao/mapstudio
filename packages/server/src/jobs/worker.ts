import { setTimeout as sleep } from 'node:timers/promises';
import {
  type JobFailure,
  type JobPlan,
  type JobResult,
  type JobStep,
  jobPlanSchema,
  jobResultSchema,
} from '@mapstudio/core';
import { reasonOf } from '../failure.ts';
import { type Grants, JobFailed, type Jobs, type Lease, type TakenJob } from './store.ts';

export type JobRun = {
  id: string;
  author: string;
  plan: JobPlan;
  /** What an earlier run, whose process died, has already made. */
  done: number;
  signal: AbortSignal;
  lease: Lease;
  /** Also cancels the run when the author has cancelled the job. */
  step(done: number, step: JobStep): Promise<void>;
};
/**
 * Each one must stop when `signal` does. After a crash it starts again at `done`: what was written just before the crash,
 * but not yet told to `step`, must be found again and not made twice.
 */
export type JobKinds = { [Kind in JobPlan['kind']]?: (run: JobRun) => Promise<JobResult> };

type Log = Record<'info' | 'warn' | 'error', (fields: object, message: string) => void>;
export type WorkerDeps = {
  jobs: Jobs;
  lease: Grants['lease'];
  log: Log;
  /** Between two looks at the table: a job cancelled by another process stops within this time. */
  tickMs?: number;
};

// Of the whole service: one process only (ADR-30).
const JOBS_AT_ONCE = 2;
const STOP_MS = 3000;

export function createWorker({ jobs, lease, log, tickMs = 1000, kinds }: WorkerDeps & { kinds: JobKinds }) {
  const held = new Map<string, { stop: AbortController; ended: Promise<void> }>();
  let state: 'idle' | 'on' | 'stopped' = 'idle';
  let timer: NodeJS.Timeout | undefined;
  let ticking: Promise<void> | null = null;
  let again = false;
  let unreachable = false;

  /** Goes on until the database answers, or until the run is stopped. */
  async function insist<T>(write: () => Promise<T>, signal: AbortSignal): Promise<T> {
    for (;;) {
      try {
        return await write();
      } catch (error) {
        // PostgreSQL refuses the value itself: it would again.
        if (/^2[23]/.test(reasonOf(error))) throw error;
        await sleep(tickMs, undefined, { signal });
      }
    }
  }

  async function execute({ id, run, author, plan, done }: TakenJob, stop: AbortController): Promise<void> {
    const { signal } = stop;
    const stopped = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    stopped.catch(() => {});
    let refused: JobFailure | null = null;
    // After the end of the run, whoever still holds the lease gets nothing from it.
    const guarded = async (ask: () => Promise<{ token: string }>) => {
      signal.throwIfAborted();
      try {
        return await Promise.race([ask(), stopped]);
      } catch (error) {
        if (error instanceof JobFailed) refused = error.failure;
        throw error;
      }
    };
    const start = performance.now();
    const work = async () => {
      const source = await lease(id);
      const read = jobPlanSchema.parse(plan);
      const make = kinds[read.kind];
      if (!make) throw new Error('unknown kind');
      return make({
        ...{ id, author, plan: read, done, signal },
        lease: {
          freshToken: () => guarded(() => source.freshToken()),
          refresh: (rejected) => guarded(() => source.refresh(rejected)),
        },
        step: async (count, step) => {
          signal.throwIfAborted();
          if (!(await insist(() => jobs.step(run, count, step), signal))) stop.abort();
          signal.throwIfAborted();
        },
      });
    };
    let failure: JobFailure | null = null;
    let reason: string | undefined;
    let result: JobResult = {};
    // Of a failure: nothing but the entity where it happened.
    let at: { result?: JobResult } = {};
    try {
      result = jobResultSchema.parse(await Promise.race([work(), stopped]));
    } catch (error) {
      // The job is no longer that of this run: cancelled, over, taken again, or the service stops.
      if (signal.aborted) return;
      // The end of the session first: whatever failed then, failed for want of a token.
      failure = refused ?? (error instanceof JobFailed ? error.failure : 'render');
      if (error instanceof JobFailed && error.entity !== undefined) at = { result: { entity: error.entity } };
      // Never the message: it may hold a title or an address.
      reason = reasonOf(error);
    }
    const outcome = failure
      ? { state: 'failed' as const, failure, ...at }
      : { state: 'done' as const, result };
    const written = await insist(() => jobs.end(id, outcome, { run }), signal);
    // No token after the end, for a kind that goes on by itself.
    stop.abort();
    if (!written) return;
    const seconds = Math.round((performance.now() - start) / 1000);
    if (failure) log.warn({ job: id, failure, reason, seconds }, 'job failed');
    else log.info({ job: id, seconds }, 'job done');
  }

  function start(job: TakenJob): void {
    const stop = new AbortController();
    const ended = execute(job, stop)
      .catch((error) => {
        // Not ended in the database: without a sign of life, it will be taken again, then lost.
        if (!stop.signal.aborted) log.error({ job: job.id, reason: reasonOf(error) }, 'job left');
        stop.abort();
      })
      .finally(() => {
        held.delete(job.run);
        wake();
      });
    held.set(job.run, { stop, ended });
  }

  async function tick(): Promise<void> {
    const alive = await jobs.beat([...held.keys()]);
    for (const [run, { stop }] of held) if (!alive.has(run)) stop.abort();
    await jobs.sweep();
    while (state === 'on' && held.size < JOBS_AT_ONCE) {
      const job = await jobs.take(Object.keys(kinds));
      if (!job) return;
      // The service stops, and may have waited for this very answer.
      if (state !== 'on') return jobs.release([job.run]);
      start(job);
    }
  }

  function wake(): void {
    if (state !== 'on') return;
    if (ticking) {
      again = true;
      return;
    }
    clearTimeout(timer);
    ticking = tick()
      .then(
        () => {
          unreachable = false;
        },
        (error) => {
          if (!unreachable) log.warn({ reason: reasonOf(error) }, 'queue of the jobs unreachable');
          unreachable = true;
        },
      )
      .finally(() => {
        ticking = null;
        if (state !== 'on') return;
        // Never at once after a failure.
        if (again && !unreachable) wake();
        else timer = setTimeout(wake, tickMs);
        again = false;
      });
  }

  return {
    start(): void {
      if (state !== 'idle') return;
      state = 'on';
      wake();
    },
    /** Looks at the table now: a job was authorised or cancelled. */
    wake,
    /** Before the database closes. The jobs in progress go back to the queue. */
    async stop(): Promise<void> {
      state = 'stopped';
      clearTimeout(timer);
      const runs = [...held.keys()];
      const ends = [...held.values()].map(({ stop, ended }) => {
        stop.abort();
        return ended;
      });
      await Promise.race([Promise.all([ticking, ...ends]), sleep(STOP_MS, undefined, { ref: false })]);
      // If the database does not answer, the next process finds them without a sign of life.
      await jobs.release(runs).catch((error) => {
        log.warn({ reason: reasonOf(error) }, 'jobs not put back in the queue');
      });
    },
  };
}
