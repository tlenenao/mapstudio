import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // One row for each version, as in the catalogue. `groups`: of the Portal, whose members see the style.
  await sql`
    create table map_styles (
      id text not null, version integer not null, owner text not null, layer text not null,
      groups text[] not null, content jsonb not null, retired boolean not null, created_at timestamptz not null,
      primary key (id, version)
    )`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table map_styles`.execute(db);
}
