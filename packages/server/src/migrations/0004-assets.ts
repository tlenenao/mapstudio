import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // `sha256`: of the bytes. The same image sent twice by a person is stored once.
  // `external`: not compressed again. Each piece of an image would else unpack all that comes before it.
  await sql`
    create table assets (
      id uuid primary key, owner text not null, type text not null,
      width double precision not null, height double precision not null,
      bytes bytea storage external not null, sha256 text not null, created_at timestamptz not null,
      unique (owner, sha256)
    )`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table assets`.execute(db);
}
