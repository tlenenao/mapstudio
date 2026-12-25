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
  // The images that their owner put in it. Until now, only its owner has written in an infographic.
  await sql`
    create table definition_assets (
      definition_id uuid not null references definitions on delete cascade,
      asset_id uuid not null references assets on delete cascade,
      primary key (definition_id, asset_id)
    )`.execute(db);
  await sql`create index definition_assets_by_asset on definition_assets (asset_id)`.execute(db);
  await sql`insert into definition_assets
    select distinct d.id, a.id from definitions d
    join lateral (select d.definition union all select definition from definition_versions where definition_id = d.id)
      as one on true
    join lateral jsonb_path_query(one.definition, '$.pages[*].blocks[*] ? (@.type == "image").asset') as named on true
    join assets a on a.id::text = named #>> '{}' and a.owner = d.owner`.execute(db);
  // The lines saved until now may hold texts written from the data with the rights of one person, which a reader of the
  // infographic must not find. Nothing here tells them from the others: all go, and are measured again at the next
  // opening. `down` does not bring them back.
  for (const table of ['definitions', 'definition_versions'])
    await sql`update ${sql.table(table)} set layout = null where layout is not null`.execute(db);
  // When this person began: the others are told. Those of before have lasted since now, or less.
  await sql`alter table edit_locks add column since timestamptz not null default now()`.execute(db);
}

/** The shares are lost: each infographic goes back to its owner alone. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table edit_locks drop column since`.execute(db);
  await sql`drop table definition_assets`.execute(db);
  await sql`drop table definition_shares`.execute(db);
}
