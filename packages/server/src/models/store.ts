import {
  type Answers,
  answersSchema,
  type Definition,
  type FollowModel,
  type FormatId,
  fromModel,
  type ModelAsk,
  type ModelOrigin,
  type ModelRecord,
  type ModelScope,
  type ModelSummary,
  modelOf,
  type SavedModel,
  type SaveModel,
  type UseModel,
} from '@mapstudio/core';
import { type Kysely, sql, type Transaction } from 'kysely';
import type { Dependencies } from '../app.ts';
import { audit } from '../audit.ts';
import type { Database, Json } from '../database.ts';
import { reachable } from '../definitions/access.ts';
import { contentOf, type createStore, readStored } from '../definitions/store.ts';
import { ApiFailure } from '../failure.ts';
import type { User } from '../identity.ts';
import { readable, readableModels } from './access.ts';

const MAX_LISTED = 500;

export type ModelTables = {
  models: {
    id: string;
    owner: string;
    scope: ModelSummary['scope'];
    /** With the scope `group`, and only with it. */
    group_id: string | null;
    created_at: Date;
    deleted_at: Date | null;
  };
  /** Never changed. */
  model_versions: {
    model_id: string;
    version: number;
    name: string;
    description: string;
    definition: Json<unknown>;
    asks: ModelAsk[];
    created_at: Date;
  };
  /** The images that their own owner put in a model. */
  model_assets: { model_id: string; asset_id: string };
  /** The model that an infographic was made from. `version`: the one that its author last took or left aside. */
  definition_models: {
    definition_id: string;
    model_id: string;
    version: number;
    taken: number;
    answers: Json<unknown>;
  };
};

type Mine = Pick<ModelTables['models'], 'owner' | 'scope'>;
/** That of the organisation is in the hands of those who set it up, and no longer of its author. */
const mayEdit = ({ username, rights }: User, { owner, scope }: Mine) =>
  scope === 'organisation' ? rights.includes('settings') : owner === username;

export function createModels({
  database,
  now,
  newId,
  store,
}: Pick<Dependencies, 'database' | 'now' | 'newId'> & {
  store: Pick<ReturnType<typeof createStore>, 'insert' | 'takeImages' | 'requireLock' | 'giveToModel'>;
}) {
  const lastVersion = sql<number>`(select max(version) from model_versions where model_id = models.id)`;
  const COLUMNS = [
    ...(['models.id', 'owner', 'scope', 'group_id', 'v.version', 'name'] as const),
    ...(['description', 'asks', 'v.created_at'] as const),
  ] as const;
  const format = sql<FormatId>`v.definition #>> '{parameters,format}'`.as('format');
  const withLast = (models: ReturnType<typeof readableModels>) =>
    models
      .innerJoin('model_versions as v', 'v.model_id', 'models.id')
      .where('v.version', '=', lastVersion)
      .select([...COLUMNS, format]);
  type Row = Awaited<ReturnType<ReturnType<typeof withLast>['executeTakeFirstOrThrow']>>;
  const summaryOf = (user: User, { group_id, created_at, ...row }: Row): ModelSummary => ({
    ...row,
    group: group_id,
    updatedAt: created_at.toISOString(),
    canEdit: mayEdit(user, row),
  });

  async function read(user: User, id: string): Promise<ModelRecord> {
    const row = await withLast(readable(database, user, id))
      .select('v.definition')
      .executeTakeFirst();
    if (!row) throw new ApiFailure('not-found');
    const { definition, ...rest } = row;
    return { ...summaryOf(user, rest), definition: readStored(id, definition) };
  }

  /** With its row held: its versions and its scope follow one another. */
  const writing = <T>(
    user: User,
    id: string,
    write: (trx: Transaction<Database>, row: Mine) => Promise<T>,
    allow = mayEdit,
  ) =>
    database.transaction().execute(async (trx) => {
      const row = await readable(trx, user, id).select(['owner', 'scope']).forUpdate().executeTakeFirst();
      if (!row) throw new ApiFailure('not-found');
      if (!allow(user, row)) throw new ApiFailure('forbidden');
      return write(trx, row);
    });
  const lastOf = async (trx: Transaction<Database>, id: string) =>
    (
      await trx
        .selectFrom('models')
        .select(lastVersion.as('version'))
        .where('id', '=', id)
        .executeTakeFirstOrThrow()
    ).version;

  /** From the infographic itself, and never from what a browser would say of it: its values are taken out here. */
  async function writeVersion(
    trx: Transaction<Database>,
    user: User,
    id: string,
    version: number,
    { definition: source, revision, name, description, asks }: SaveModel,
  ): Promise<SavedModel> {
    const row = await reachable(trx, user, source, 'read')
      .select(['revision', 'definition'])
      .executeTakeFirst();
    if (!row) throw new ApiFailure('not-found');
    if (row.revision !== revision) throw new ApiFailure('conflict', { revision: row.revision });
    const definition = modelOf(readStored(source, row.definition), asks);
    // Its author could name the image of anyone: through a model, the one it belongs to would open it to others.
    const shown = await trx
      .selectFrom('definition_assets')
      .select('asset_id')
      .where('definition_id', '=', source)
      .execute();
    const hidden = definition.pages
      .flatMap(({ blocks }) => blocks)
      .find(
        (block) =>
          block.type === 'image' &&
          block.asset !== null &&
          !shown.some(({ asset_id }) => asset_id === block.asset),
      );
    if (hidden) throw new ApiFailure('invalid', { block: hidden.id });
    await store.takeImages(trx, user, { in: 'definition', id: source }, definition);
    await trx
      .insertInto('model_versions')
      .values({
        ...{ model_id: id, version, name, description, asks },
        definition: contentOf(definition).definition,
        created_at: now(),
      })
      .execute();
    await store.giveToModel(trx, user, id, definition);
    return { id, version };
  }
  /** That version, with the images that the infographic has in place of those of the model: copies of them. */
  async function baseOf(id: string, model: string, version: number): Promise<Definition> {
    const { definition: stored } = await database
      .selectFrom('model_versions')
      .select('definition')
      .where('model_id', '=', model)
      .where('version', '=', version)
      .executeTakeFirstOrThrow();
    const definition = readStored(model, stored);
    const copies = await database
      .selectFrom('definition_assets as d')
      .innerJoin('assets as copy', 'copy.id', 'd.asset_id')
      .innerJoin('assets as origin', 'origin.sha256', 'copy.sha256')
      .innerJoin('model_assets as m', 'm.asset_id', 'origin.id')
      .where('d.definition_id', '=', id)
      .where('m.model_id', '=', model)
      .select(['origin.id as from', 'copy.id as to'])
      .execute();
    const copyOf = new Map(copies.map(({ from, to }) => [from, to]));
    for (const { blocks } of definition.pages)
      for (const block of blocks)
        if (block.type === 'image' && block.asset) block.asset = copyOf.get(block.asset) ?? block.asset;
    return definition;
  }
  const told = async (
    trx: Transaction<Database>,
    { username }: User,
    id: string,
    action: 'model-promote' | 'model-withdraw' | 'model-delete',
  ) =>
    audit(trx, {
      ...{ at: now(), actor: username, action, target: id, detail: { version: await lastOf(trx, id) } },
    });

  return {
    read,

    async list(user: User): Promise<ModelSummary[]> {
      const rows = await withLast(readableModels(database, user))
        .orderBy('v.created_at', 'desc')
        .orderBy('models.id')
        .limit(MAX_LISTED)
        .execute();
      return rows.map((row) => summaryOf(user, row));
    },

    create: (user: User, request: SaveModel): Promise<SavedModel> =>
      database.transaction().execute(async (trx) => {
        const id = newId();
        await trx
          .insertInto('models')
          .values({
            ...{ id, owner: user.username, scope: 'personal', group_id: null },
            ...{ created_at: now(), deleted_at: null },
          })
          .execute();
        return writeVersion(trx, user, id, 1, request);
      }),

    publish: (user: User, id: string, request: SaveModel): Promise<SavedModel> =>
      writing(user, id, async (trx, { scope }) => {
        const saved = await writeVersion(trx, user, id, (await lastOf(trx, id)) + 1, request);
        if (scope === 'organisation') await told(trx, user, id, 'model-promote');
        return saved;
      }),

    setScope: (user: User, id: string, request: ModelScope): Promise<void> =>
      writing(
        user,
        id,
        async (trx, before) => {
          const group = request.scope === 'group' ? request.group : null;
          if (group && !user.groups.includes(group)) throw new ApiFailure('invalid', { path: '/group' });
          if (request.scope === 'organisation') {
            // Another version than the one that was checked.
            const revision = await lastOf(trx, id);
            if (revision !== request.version) throw new ApiFailure('conflict', { revision });
          }
          const { scope } = request;
          await trx.updateTable('models').set({ scope, group_id: group }).where('id', '=', id).execute();
          if (scope === 'organisation') await told(trx, user, id, 'model-promote');
          else if (before.scope === 'organisation') await told(trx, user, id, 'model-withdraw');
          if (group)
            await audit(trx, {
              ...{ at: now(), actor: user.username, action: 'model-share', target: id, detail: { group } },
            });
        },
        (person, row) =>
          request.scope === 'organisation' ? person.rights.includes('settings') : mayEdit(person, row),
      ),

    // As an infographic: see bin/purge.ts.
    remove: (user: User, id: string): Promise<void> =>
      writing(user, id, async (trx, { scope }) => {
        const deleted_at = sql<Date>`greatest(${now()}::timestamptz, (select trusted_at from purge_clock))`;
        await trx.updateTable('models').set({ deleted_at }).where('id', '=', id).execute();
        if (scope === 'organisation') await told(trx, user, id, 'model-delete');
      }),

    /** What this person deleted, or anyone else among those who may. */
    async bin(user: User): Promise<ModelSummary[]> {
      const isMine = user.rights.includes('settings')
        ? sql<boolean>`(owner = ${user.username} or scope = 'organisation')`
        : sql<boolean>`(owner = ${user.username} and scope <> 'organisation')`;
      const rows = await withLast(database.selectFrom('models').where('deleted_at', 'is not', null))
        .where(isMine)
        .orderBy('deleted_at', 'desc')
        .limit(MAX_LISTED)
        .execute();
      return rows.map((row) => summaryOf(user, row));
    },
    restore: (user: User, id: string): Promise<void> =>
      database.transaction().execute(async (trx) => {
        const row = await trx
          .selectFrom('models')
          .select(['owner', 'scope'])
          .where('id', '=', id)
          .where('deleted_at', 'is not', null)
          .forUpdate()
          .executeTakeFirst();
        if (!row || !mayEdit(user, row)) throw new ApiFailure('not-found');
        await trx.updateTable('models').set({ deleted_at: null }).where('id', '=', id).execute();
        if (row.scope === 'organisation') await told(trx, user, id, 'model-promote');
      }),

    /** What `use` will write, to be judged first as any change. */
    async prepare(user: User, id: string, { version, answers }: UseModel) {
      const model = await read(user, id);
      if (version !== model.version) throw new ApiFailure('conflict', { revision: model.version });
      const { entity, period } = model.definition.parameters;
      // What the model does not ask is its own.
      const kept: Answers = {
        layers: answers.layers,
        entity: model.asks.includes('entity') ? answers.entity : entity,
        period: model.asks.includes('period') ? answers.period : period,
      };
      return { definition: fromModel(model.definition, kept), answers: kept };
    },
    /** `prepared`: judged meanwhile, outside any transaction. */
    use: (
      user: User,
      id: string,
      version: number,
      { definition, answers }: { definition: Definition; answers: Answers },
    ): Promise<{ id: string }> =>
      database.transaction().execute(async (trx) => {
        // Again: it may have been withdrawn.
        const row = await readable(trx, user, id).select('models.id').forShare().executeTakeFirst();
        if (!row) throw new ApiFailure('not-found');
        await store.takeImages(trx, user, { in: 'model', id }, definition);
        const made = await store.insert(trx, user, { definition, layout: null });
        await trx
          .insertInto('definition_models')
          .values({
            ...{ definition_id: made.id, model_id: id, version, taken: version },
            answers: JSON.stringify(answers),
          })
          .execute();
        return { id: made.id };
      }),

    /** For whoever may change the infographic. */
    async origin(user: User, id: string): Promise<ModelOrigin> {
      const reached = await reachable(database, user, id, 'edit').select('id').executeTakeFirst();
      if (!reached) throw new ApiFailure('not-found');
      const row = await withLast(readableModels(database, user))
        .innerJoin('definition_models as d', 'd.model_id', 'models.id')
        .where('d.definition_id', '=', id)
        .select(['d.version as used', 'd.taken', 'd.answers'])
        .executeTakeFirst();
      const answers = answersSchema.safeParse(row?.answers);
      if (!row || !answers.success) return { model: null };
      const { id: model, name, used, version: latest } = row;
      const base = used < latest ? await baseOf(id, model, row.taken) : null;
      return {
        model: { id: model, name, version: used, taken: row.taken, latest, answers: answers.data, base },
      };
    },
    /** With the lock, as any change: a tab that lost it knows neither the page nor its model of today. */
    follow: (user: User, id: string, tab: string, { version, taken, answers }: FollowModel): Promise<void> =>
      database.transaction().execute(async (trx) => {
        const reached = await reachable(trx, user, id, 'edit').select('id').forUpdate().executeTakeFirst();
        const row =
          reached &&
          (await withLast(readableModels(trx, user))
            .where('models.id', 'in', originsOf(trx, id))
            .executeTakeFirst());
        if (!row) throw new ApiFailure('not-found');
        await store.requireLock(trx, user, id, tab);
        if (version > row.version) throw new ApiFailure('invalid', { path: '/version' });
        await trx
          .updateTable('definition_models')
          .set({ version, taken, answers: JSON.stringify(answers) })
          .where('definition_id', '=', id)
          .execute();
      }),
  };
}
const originsOf = (db: Kysely<Database>, id: string) =>
  db.selectFrom('definition_models').select('model_id').where('definition_id', '=', id);
