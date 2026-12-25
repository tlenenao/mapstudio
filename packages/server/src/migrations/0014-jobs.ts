import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // `started_at`: the authorisation, from which the two hours count. `run` and `beat_at`: the process that makes the
  // job at this moment, and its last sign of life. `attempts`: how many of them died.
  // `title`: of the infographic, when the job was asked for.
  await sql`
    create table jobs (
      id uuid primary key, author text not null, kind text not null, title text not null,
      state text not null check (state in ('prepared', 'queued', 'running', 'done', 'failed', 'cancelled')),
      plan jsonb not null, done integer not null default 0, total integer not null, step text, failure text,
      attempts integer not null default 0, result jsonb, run uuid, beat_at timestamptz,
      created_at timestamptz not null, started_at timestamptz, ended_at timestamptz,
      check ((state = 'running') = (run is not null and beat_at is not null)),
      check (state not in ('queued', 'running') or started_at is not null),
      check ((state in ('done', 'failed', 'cancelled')) = (ended_at is not null))
    )`.execute(db);
  // One at a time for each person, even when two requests arrive together.
  await sql`create unique index jobs_one_active on jobs (author) where state in ('prepared', 'queued', 'running')`.execute(
    db,
  );
  // To erase the files of a job with it.
  await sql`create index files_job on files (job_id) where job_id is not null`.execute(db);
}

/** Erases every job, and the trace of those that ended. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index files_job`.execute(db);
  await sql`drop table jobs`.execute(db);
}
