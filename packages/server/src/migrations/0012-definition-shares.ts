import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // `group_id`: of the Portal, whose members read the infographic, or change it too.
  await sql`
    create table definition_shares (
      definition_id uuid not null references definitions on delete cascade, group_id text not null,
      can_edit boolean not null, created_at timestamptz not null,
      primary key (definition_id, group_id)
    )`.execute(db);
  await sql`create index definition_shares_by_group on definition_shares (group_id)`.execute(db);
  // When this person began: the others are told. Those of before have lasted since now, or less.
  await sql`alter table edit_locks add column since timestamptz not null default now()`.execute(db);
}

/** The shares are lost: each infographic goes back to its owner alone. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table edit_locks drop column since`.execute(db);
  await sql`drop table definition_shares`.execute(db);
}
