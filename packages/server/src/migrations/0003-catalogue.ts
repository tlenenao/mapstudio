import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // `owner` null: an entry of the organisation. `created_by` null: read from INDICATORS_FILE.
  await sql`
    create table catalogue_entries (
      kind text not null, id text not null, version integer not null check (version > 0),
      content jsonb not null, retired boolean not null, owner text, created_by text,
      created_at timestamptz not null,
      primary key (kind, id, version)
    )`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table catalogue_entries`.execute(db);
}
