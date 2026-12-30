import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // `definition`: that of the original when the series was asked for. A page made again never waits for it, nor changes
  // with it. `source`: its identifier, even once it is gone.
  await sql`
    create table series (
      id uuid primary key, owner text not null, title text not null, source uuid not null, revision integer not null,
      level text not null, definition jsonb not null, created_at timestamptz not null
    )`.execute(db);
  await sql`create index series_by_owner on series (owner, created_at)`.execute(db);
  await sql`
    create trigger keep_images after insert or update of definition on series
    for each row execute function keep_images()`.execute(db);
  // `job_id`: the last job that worked on it. The picture shows figures: aggregated and masked, for its owner only.
  await sql`
    create table series_items (
      series_id uuid references series on delete cascade, n integer, code text not null, name text not null,
      state text not null default 'waiting', job_id uuid not null,
      definition_id uuid references definitions on delete set null, failure text,
      problems jsonb not null default '[]', thumbnail bytea, primary key (series_id, n),
      check (state in ('waiting', 'ready', 'review', 'failed'))
    )`.execute(db);
  await sql`create index series_items_by_definition on series_items (definition_id)`.execute(db);
}

/** The infographics made with a series stay. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table series_items, series`.execute(db);
}
