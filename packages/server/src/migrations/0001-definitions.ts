import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table definitions (
      id uuid primary key, owner text not null, revision integer not null check (revision > 0),
      title text not null, format text not null, definition jsonb not null, layout jsonb,
      created_at timestamptz not null, updated_at timestamptz not null, deleted_at timestamptz
    )`.execute(db);
  await sql`create index definitions_by_owner on definitions (owner, updated_at desc) where deleted_at is null`.execute(
    db,
  );
  await sql`
    create table definition_changes (
      definition_id uuid not null references definitions on delete cascade, revision integer not null,
      change_id uuid not null, author text not null, label text not null, patches jsonb not null,
      created_at timestamptz not null,
      primary key (definition_id, revision), unique (definition_id, change_id)
    )`.execute(db);
  await sql`
    create table definition_versions (
      id uuid primary key, definition_id uuid not null references definitions on delete cascade,
      revision integer not null, name text not null, author text not null, definition jsonb not null, layout jsonb,
      created_at timestamptz not null
    )`.execute(db);
  await sql`create index definition_versions_by_definition on definition_versions (definition_id, created_at desc)`.execute(
    db,
  );
  await sql`
    create table edit_locks (
      definition_id uuid primary key references definitions on delete cascade,
      holder text not null, tab uuid not null, expires_at timestamptz not null
    )`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table edit_locks, definition_versions, definition_changes, definitions`.execute(db);
}
