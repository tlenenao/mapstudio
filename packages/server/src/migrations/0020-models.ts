import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table models (
      id uuid primary key, owner text not null, scope text not null, group_id text,
      created_at timestamptz not null, deleted_at timestamptz,
      check (scope in ('personal', 'group', 'organisation')), check ((scope = 'group') = (group_id is not null))
    )`.execute(db);
  await sql`create index models_by_owner on models (owner)`.execute(db);
  await sql`create index models_by_group on models (group_id) where group_id is not null`.execute(db);
  await sql`
    create table model_versions (
      model_id uuid not null references models on delete cascade, version integer not null,
      name text not null, description text not null, definition jsonb not null, asks text[] not null,
      created_at timestamptz not null, primary key (model_id, version)
    )`.execute(db);
  await sql`
    create trigger keep_images after insert or update of definition on model_versions
    for each row execute function keep_images()`.execute(db);
  // As for an infographic: the images that their own owner put in it.
  await sql`
    create table model_assets (
      model_id uuid references models on delete cascade, asset_id uuid references assets on delete cascade,
      primary key (model_id, asset_id)
    )`.execute(db);
  await sql`create index model_assets_by_asset on model_assets (asset_id)`.execute(db);
  // Outside the definition: its author never undoes it, and a copy is free of it.
  await sql`
    create table definition_models (
      definition_id uuid primary key references definitions on delete cascade,
      model_id uuid not null references models on delete cascade, version integer not null,
      taken integer not null, answers jsonb not null
    )`.execute(db);
  await sql`create index definition_models_by_model on definition_models (model_id)`.execute(db);
}

/** The infographics made from a model stay as they are. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table definition_models, model_assets, model_versions, models`.execute(db);
}
