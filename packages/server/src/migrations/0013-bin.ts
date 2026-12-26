import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // `unused_since`: when the purge first saw that nothing refers to the image. Null: in use, or not looked at yet.
  await sql`alter table assets add column unused_since timestamptz`.execute(db);
  // The date of the last purge, that of the clock then, and how far the purge trusted it: see bin/purge.ts.
  await sql`
    create table purge_clock (
      single boolean primary key default true check (single), trusted_at timestamptz not null,
      date timestamptz not null, seen_at timestamptz not null
    )`.execute(db);
  // Until now nobody could take back what they had deleted: their thirty days start with the bin.
  await sql`update definitions set deleted_at = now() where deleted_at is not null`.execute(db);
  await sql`create index definitions_in_bin on definitions (owner, deleted_at desc) where deleted_at is not null`.execute(
    db,
  );
  // To delete an infographic without reading all the exports.
  await sql`create index exports_by_definition on exports (definition_id)`.execute(db);

  // Every text that is an identifier, wherever it is: one too many keeps an image for nothing, one missed loses it.
  await sql`
    create function images_in(content jsonb) returns setof uuid language sql immutable strict as $$
      select distinct (value #>> '{}')::uuid from jsonb_path_query(content,
        'strict $.** ? (@.type() == "string" && @ like_regex "^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")') value
    $$`.execute(db);
  // In the transaction of the save, whoever writes it: from then on, the purge can no longer delete these images.
  // In the order of the identifiers, so that two saves do not wait for each other.
  await sql`
    create function keep_images() returns trigger language plpgsql as $$ begin
      update assets set unused_since = null where id in (
        select id from assets where unused_since is not null and id in (select images_in(new.definition))
        order by id for update
      );
      return null;
    end $$`.execute(db);
  await sql`
    create trigger keep_images after insert or update of definition on definitions
    for each row execute function keep_images()`.execute(db);
}

/** Loses no work: only since when each image is unused. What the purge deleted does not come back. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger keep_images on definitions`.execute(db);
  await sql`drop function keep_images, images_in`.execute(db);
  await sql`drop index exports_by_definition, definitions_in_bin`.execute(db);
  await sql`drop table purge_clock`.execute(db);
  await sql`alter table assets drop column unused_since`.execute(db);
}
