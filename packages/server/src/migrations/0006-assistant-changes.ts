import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // `author` stays the person, who accepted the change and answers for it. This says that the assistant proposed it.
  await sql`alter table definition_changes add column assistant boolean not null default false`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table definition_changes drop column assistant`.execute(db);
}
