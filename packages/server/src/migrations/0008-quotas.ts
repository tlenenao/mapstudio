import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // `username`: empty for everyone.
  await sql`
    create table quotas (
      username text, kind text, value integer not null check (value >= 0), primary key (username, kind)
    )`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table quotas`.execute(db);
}
