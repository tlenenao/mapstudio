import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // `target` without a foreign key: the trace outlives the infographic.
  await sql`
    create table audit (
      id bigint generated always as identity primary key, at timestamptz not null, actor text not null,
      action text not null, target uuid, detail jsonb not null
    )`.execute(db);
  // For the count of the day, before each export.
  await sql`create index audit_by_actor on audit (actor, at)`.execute(db);
  await sql`
    create trigger audit_never_changes before update on audit for each row
      execute function refuse_update()`.execute(db);
}

/** Loses the audit. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table audit`.execute(db);
}
