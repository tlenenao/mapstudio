import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // `sha256` null: still being written, or left by a service that stopped. It then always expires.
  // `edition_id`, `job_id`: their tables come later.
  await sql`
    create table files (
      id uuid primary key, owner text not null, definition_id uuid references definitions on delete cascade,
      edition_id uuid, job_id uuid, output text not null, type text not null, size integer not null, sha256 text,
      created_at timestamptz not null, expires_at timestamptz,
      check (sha256 is not null or expires_at is not null)
    )`.execute(db);
  await sql`create index files_by_owner on files (owner)`.execute(db);
  await sql`create index files_by_definition on files (definition_id)`.execute(db);
  await sql`create index files_by_expiry on files (expires_at) where expires_at is not null`.execute(db);
  // `external`: not compressed again, as for the images.
  await sql`
    create table file_pieces (
      file_id uuid not null references files on delete cascade, n integer not null,
      bytes bytea storage external not null, primary key (file_id, n)
    )`.execute(db);
  await sql`
    create function refuse_update() returns trigger language plpgsql as $$
      begin raise exception 'a row of % never changes', tg_table_name; end $$`.execute(db);
  // Once whole. Its person may change: contents are transferred.
  await sql`
    create trigger files_never_change before update on files for each row
      when (old.sha256 is not null and
        (new.id, new.definition_id, new.edition_id, new.job_id, new.output, new.type, new.size, new.sha256,
          new.created_at, new.expires_at) is distinct from
        (old.id, old.definition_id, old.edition_id, old.job_id, old.output, old.type, old.size, old.sha256,
          old.created_at, old.expires_at))
      execute function refuse_update()`.execute(db);
  await sql`
    create trigger pieces_never_change before update on file_pieces for each row
      execute function refuse_update()`.execute(db);
  // Without a constraint: the trace outlives the copy.
  await sql`alter table exports add column file_id uuid`.execute(db);
}

/** Loses all the kept files. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table exports drop column file_id`.execute(db);
  await sql`drop table file_pieces, files`.execute(db);
  await sql`drop function refuse_update`.execute(db);
}
