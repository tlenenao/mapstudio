import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // Who has opened the application: only they can receive the contents of another person. Neither a date nor an address.
  await sql`create table people (username text primary key)`.execute(db);
  // Until now, only those who made something have left their name.
  await sql`
    insert into people
    select owner from definitions union select author from definition_changes
    union select author from definition_versions union select owner from map_styles union select owner from assets
    union select owner from files union select author from jobs`.execute(db);
}

/** Loses who only looked: they come back at their next opening. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table people`.execute(db);
}
