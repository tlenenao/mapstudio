import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table notifications (
      id uuid primary key, person text not null, kind text not null, target uuid, detail jsonb not null,
      created_at timestamptz not null, read_at timestamptz
    )`.execute(db);
  await sql`create index notifications_by_person on notifications (person, created_at desc)`.execute(db);
}

/** Loses the notifications. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table notifications`.execute(db);
}
