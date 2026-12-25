import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // `bucket`: a rank in EDGES, counted from 1. 0: what has no duration.
  await sql`
    create table counters (
      day date, name text, bucket smallint, count integer not null, primary key (day, name, bucket)
    )`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table counters`.execute(db);
}
