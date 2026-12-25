import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // No text at all: neither the request, nor the answer, nor the page.
  await sql`
    create table assistant_calls (
      id uuid primary key, author text not null, provider text not null, model text not null,
      prompt_version text not null, step smallint not null, repaired boolean not null, status text not null,
      input_tokens integer, output_tokens integer, ms integer, created_at timestamptz not null
    )`.execute(db);
  await sql`create index assistant_calls_created_at on assistant_calls (created_at)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table assistant_calls`.execute(db);
}
