import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // `restrict`: an infographic that has an edition is not removed with the bin.
  await sql`
    create table editions (
      id uuid primary key, definition_id uuid not null references definitions on delete restrict,
      revision integer not null check (revision > 0), name text not null, author text not null,
      definition jsonb not null, results jsonb not null, sources text[] not null, created_at timestamptz not null
    )`.execute(db);
  await sql`create index editions_by_definition on editions (definition_id, created_at desc)`.execute(db);
  await sql`
    create trigger editions_never_change before update on editions for each row
      execute function refuse_update()`.execute(db);
  await sql`
    alter table files add constraint files_edition foreign key (edition_id) references editions on delete cascade`.execute(
    db,
  );
  // One of each kind: the first one stays.
  await sql`create unique index files_by_edition on files (edition_id, output) where edition_id is not null`.execute(
    db,
  );
}

/** Loses all the editions, with their files. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`delete from files where edition_id is not null`.execute(db);
  await sql`drop index files_by_edition`.execute(db);
  await sql`alter table files drop constraint files_edition`.execute(db);
  await sql`drop table editions`.execute(db);
}
