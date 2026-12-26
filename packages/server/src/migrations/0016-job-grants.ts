import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // `cookie_hash` and `state_hash`: SHA-256 of random values. `state_hash` is only set while the person is at the Portal.
  // `secret`: closed with a key kept outside of the database. The verifier, then the refresh token of the job.
  // `expires_at`: of the request to authorise, not of the token.
  await sql`
    create table job_grants (
      job_id uuid primary key references jobs on delete cascade, cookie_hash bytea not null,
      state_hash bytea unique, secret bytea, expires_at timestamptz not null
    )`.execute(db);
}

/** The jobs in progress lose their token, and fail. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table job_grants`.execute(db);
}
