import type { JobFailure, JobPlan, JobResult, JobState, JobStep, JobView } from '@mapstudio/core';
import { type ColumnType, type Kysely, type Selectable, sql, type Transaction } from 'kysely';
import type { Database } from '../database.ts';
import { ApiFailure } from '../failure.ts';
import { removeFiles } from '../files/store.ts';
import { notify } from '../notifications/store.ts';

export type JobsTable = {
  id: string;
  author: string;
  kind: JobPlan['kind'];
  title: string;
  state: JobState;
  plan: ColumnType<unknown, string, string>;
  done: ColumnType<number, number | undefined>;
  total: number;
  step: ColumnType<JobStep | null, JobStep | null | undefined>;
  failure: ColumnType<JobFailure | null, JobFailure | null | undefined>;
  attempts: ColumnType<number, number | undefined>;
  result: ColumnType<JobResult | null, string | null | undefined, string | null>;
  run: ColumnType<string | null, string | null | undefined>;
  beat_at: ColumnType<Date | null, Date | null | undefined>;
  created_at: Date;
  started_at: ColumnType<Date | null, Date | null | undefined>;
  ended_at: ColumnType<Date | null, Date | null | undefined>;
};

/** Ends a job with a reason that its author can read. Any other error is told as `render`, and its message is lost. */
export class JobFailed extends Error {
  override name = 'JobFailed';
  readonly failure: JobFailure;
  /** The code of the entity whose page failed. */
  readonly entity: string | undefined;
  constructor(failure: JobFailure, entity?: string) {
    super(`job: ${failure}`);
    this.failure = failure;
    this.entity = entity;
  }
}

/** The same as `TokenSource` of `@mapstudio/data`. */
export type Lease = {
  freshToken(): Promise<{ token: string }>;
  refresh(rejected?: string): Promise<{ token: string }>;
};
/** `unavailable`: the Portal did not answer, and the job still waits. */
export type Authorisation = {
  job: string;
  outcome: 'granted' | 'unavailable' | Extract<JobFailure, 'not-authorised' | 'other-person' | 'too-short'>;
};
export type Grants = {
  /** With the job, in its transaction. The cookie leaves in the answer; only its hash stays. */
  prepare(trx: Kysely<Database>, job: string): Promise<{ cookie: string }>;
  /** The address of the Portal where the browser goes. Null: refused. */
  begin(job: string, cookie: string): Promise<string | null>;
  /** The return of the Portal. `code` missing: the person refused. Null: nothing here waits for it. */
  finish(
    query: { state: string | undefined; code: string | undefined },
    cookieFor: (job: string) => string | undefined,
    jobs: Pick<Jobs, 'queue' | 'end'>,
  ): Promise<Authorisation | null>;
  /** For the worker. Its functions reject with `JobFailed` once the Portal refuses. */
  lease(job: string): Promise<Lease>;
  /** In the transaction that ends the job. */
  destroy(trx: Kysely<Database>, job: string): Promise<void>;
};

export type TakenJob = { id: string; run: string; author: string; plan: unknown; done: number };
type Outcome =
  | { state: 'done'; result: JobResult }
  | { state: 'failed'; failure: JobFailure; result?: JobResult }
  | { state: 'cancelled' };

type Only = { run?: string; state?: JobState };

const MINUTE = 60_000;
export const PREPARED_MS = 10 * MINUTE;
export const LIMIT_MS = 120 * MINUTE;
// Without a sign of life for this long, the process of a job is dead. Longer than a restart of PostgreSQL.
const SILENT_MS = MINUTE;
const LIVES = 3;
const ACTIVE = ['prepared', 'queued', 'running'] as const;

const VIEW = [
  ...(['id', 'kind', 'state', 'title', 'done', 'total', 'step', 'failure', 'result'] as const),
  ...(['created_at', 'ended_at'] as const),
] as const;
type Row = Pick<Selectable<JobsTable>, (typeof VIEW)[number]> & { series: string | null };
const viewOf = ({ created_at, ended_at, ...row }: Row): JobView => ({
  ...row,
  createdAt: created_at.toISOString(),
  endedAt: ended_at?.toISOString() ?? null,
});

/** The series that a job fills, once it is there: its own, or that of the page that it makes again. */
export const boardOf = sql<string | null>`(select id from series where owner = jobs.author
  and id = coalesce((jobs.plan -> 'retry' ->> 'series')::uuid, jobs.id) and jobs.kind = 'series')`;

const totalOf = (plan: JobPlan) => ('codes' in plan ? plan.codes.length : 1);

export type Jobs = ReturnType<typeof createJobs>;
export function createJobs({
  database,
  now,
  newId,
  destroy,
}: {
  database: Kysely<Database>;
  now: () => Date;
  newId: () => string;
  destroy: Grants['destroy'];
}) {
  // The signs of life go by the clock of PostgreSQL, the same for every service: with two clocks a minute apart, one
  // service would take a job that the other is making.
  const beat_at = sql<Date>`clock_timestamp()`;
  const silent = sql<Date>`clock_timestamp() - ${SILENT_MS} * interval '1 millisecond'`;
  const ago = (ms: number) => new Date(now().getTime() - ms);

  /**
   * The only way out of an active state. The token goes and the author is told in the same transaction. False: the job had already ended, or is
   * no longer what `only` says.
   */
  const end = (id: string, outcome: Outcome, only: Only = {}): Promise<boolean> =>
    database.transaction().execute((trx) => endIn(trx, id, outcome, only));
  async function endIn(
    trx: Transaction<Database>,
    id: string,
    outcome: Outcome,
    only: Only = {},
  ): Promise<boolean> {
    let query = trx
      .updateTable('jobs')
      .set({
        state: outcome.state,
        failure: outcome.state === 'failed' ? outcome.failure : null,
        result: 'result' in outcome ? JSON.stringify(outcome.result) : null,
        ...{ step: null, run: null, beat_at: null, ended_at: now() },
      })
      .where('id', '=', id)
      .where('state', 'in', ACTIVE);
    if (only.run) query = query.where('run', '=', only.run);
    if (only.state) query = query.where('state', '=', only.state);
    const ended = await query.returning('author').executeTakeFirst();
    if (!ended) return false;
    await destroy(trx, id);
    const notice = { id: newId(), person: ended.author, target: id, at: now() };
    // Nobody is told of what they cancelled.
    if (outcome.state === 'done') await notify(trx, { ...notice, kind: 'job-done' });
    if (outcome.state === 'failed')
      await notify(trx, { ...notice, kind: 'job-failed', detail: { failure: outcome.failure } });
    return true;
  }

  /** Ends the jobs that nothing else will, and erases what an unfinished one had already made. */
  async function sweep(): Promise<void> {
    const [prepared, limit] = [ago(PREPARED_MS), ago(LIMIT_MS)];
    const due = await database
      .selectFrom('jobs')
      .select(['id', 'state', 'run', 'started_at'])
      .where('state', 'in', ACTIVE)
      .where(({ or, and, eb }) =>
        or([
          and([eb('state', '=', 'prepared'), eb('created_at', '<', prepared)]),
          eb('started_at', '<', limit),
          and([eb('beat_at', '<', silent), eb('attempts', '>=', LIVES - 1)]),
        ]),
      )
      .execute();
    for (const { id, state, run, started_at } of due) {
      // `state` and `run`: it may have been authorised, or have given a sign of life, meanwhile.
      if (state === 'prepared') await end(id, { state: 'failed', failure: 'expired' }, { state });
      else if (started_at && started_at < limit) await end(id, { state: 'failed', failure: 'stopped' });
      else if (run) await end(id, { state: 'failed', failure: 'lost' }, { run });
    }
    const unfinished = database.selectFrom('jobs').select('id').where('state', 'in', ['failed', 'cancelled']);
    // An edition never changes, whatever made it.
    while (
      (await removeFiles(database, (files) =>
        files.where('job_id', 'in', unfinished).where('edition_id', 'is', null),
      )) > 0
    );
  }

  /** The service has no key any more: nothing can make these jobs, nor read their tokens. Gives their number. */
  async function switchOff(): Promise<number> {
    const left = await database.selectFrom('jobs').select('id').where('state', 'in', ACTIVE).execute();
    for (const { id } of left) await end(id, { state: 'failed', failure: 'switched-off' });
    await sweep();
    return left.length;
  }

  const mine = (author: string) =>
    database.selectFrom('jobs').select(VIEW).select(boardOf.as('series')).where('author', '=', author);
  /** The only way to a job: that of another person does not exist. */
  async function read(author: string, id: string): Promise<JobView> {
    const row = await mine(author).where('id', '=', id).executeTakeFirst();
    if (!row) throw new ApiFailure('not-found');
    return viewOf(row);
  }

  return {
    end,
    sweep,
    switchOff,
    read,

    async create(
      author: string,
      plan: JobPlan,
      title: string,
      prepare: Grants['prepare'],
    ): Promise<{ id: string; cookie: string }> {
      // One that is over must not stand in the way.
      await sweep();
      const id = newId();
      try {
        return await database.transaction().execute(async (trx) => {
          await trx
            .insertInto('jobs')
            .values({
              ...{ id, author, title, kind: plan.kind, state: 'prepared', plan: JSON.stringify(plan) },
              ...{ total: totalOf(plan), created_at: now() },
            })
            .execute();
          return { id, ...(await prepare(trx, id)) };
        });
      } catch (error) {
        if ((error as { constraint?: unknown }).constraint === 'jobs_one_active')
          throw new ApiFailure('job-running');
        throw error;
      }
    },

    async list(author: string, active: boolean): Promise<JobView[]> {
      let query = mine(author).orderBy('created_at', 'desc').limit(50);
      if (active) query = query.where('state', 'in', ACTIVE);
      return (await query.execute()).map(viewOf);
    },

    async cancel(author: string, id: string): Promise<void> {
      await read(author, id);
      await end(id, { state: 'cancelled' });
    },

    /** The one in progress, with the rest of a transaction. */
    async cancelAll(trx: Transaction<Database>, author: string): Promise<void> {
      const active = trx.selectFrom('jobs').select('id').where('author', '=', author);
      for (const { id } of await active.where('state', 'in', ACTIVE).execute())
        await endIn(trx, id, { state: 'cancelled' });
    },

    /** Authorised. False: it was cancelled or expired meanwhile. */
    async queue(db: Kysely<Database>, id: string): Promise<boolean> {
      const row = await db
        .updateTable('jobs')
        .set({ state: 'queued', started_at: now() })
        .where('id', '=', id)
        .where('state', '=', 'prepared')
        .returning('id')
        .executeTakeFirst();
      return !!row;
    },

    /**
     * The next job, for the caller alone: `run` proves it at each write. Either one that waits, or one whose process
     * gave no sign of life.
     */
    async take(kinds: readonly string[]): Promise<TakenJob | null> {
      if (kinds.length === 0) return null;
      const { rows } = await sql<TakenJob>`
        update jobs set state = 'running', run = ${newId()}::uuid, beat_at = ${beat_at},
          attempts = attempts + (state = 'running')::int
        where id = (
          select id from jobs
          where kind = any(${kinds}::text[])
            and (state = 'queued'
              or (state = 'running' and beat_at < ${silent} and attempts < ${LIVES - 1}))
          order by started_at, id limit 1 for update skip locked
        )
        returning id, run, author, plan, done`.execute(database);
      return rows[0] ?? null;
    },

    /** A sign of life. Gives those of `runs` that still hold their job. */
    async beat(runs: readonly string[]): Promise<Set<string | null>> {
      if (runs.length === 0) return new Set();
      const rows = await database
        .updateTable('jobs')
        .set({ beat_at })
        .where('run', 'in', runs)
        .returning('run')
        .execute();
      return new Set(rows.map(({ run }) => run));
    },

    /** False: the run no longer holds its job. */
    async step(run: string, done: number, step: JobStep): Promise<boolean> {
      const row = await database
        .updateTable('jobs')
        .set({ done, step, beat_at })
        .where('run', '=', run)
        .returning('id')
        .executeTakeFirst();
      return !!row;
    },

    /** Back in the queue: the service stops. */
    async release(runs: readonly string[]): Promise<void> {
      if (runs.length === 0) return;
      await database
        .updateTable('jobs')
        .set({ state: 'queued', run: null, beat_at: null })
        .where('run', 'in', runs)
        .execute();
    },
  };
}
