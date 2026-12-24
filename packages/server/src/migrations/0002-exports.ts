import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table exports (
      id uuid primary key, definition_id uuid not null references definitions on delete cascade,
      output text not null, author text not null, revision integer not null check (revision > 0),
      sha256 text not null, created_at timestamptz not null
    )`.execute(db);
  await sql`create index exports_by_author on exports (author, created_at)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table exports`.execute(db);
}
