import {
  type Access,
  applyPatches,
  authoredLayout,
  type ChangeRequest,
  type CopyResponse,
  type CreateRequest,
  type Definition,
  DefinitionError,
  type DefinitionRecord,
  type DefinitionSummary,
  type FrozenLayout,
  type JsonPatch,
  type LockResponse,
  parseDefinition,
  SCHEMA_VERSION,
  type Share,
  type VersionSummary,
} from '@mapstudio/core';
import { type Kysely, sql, type Transaction } from 'kysely';
import { createAssets, type Place } from '../assets/store.ts';
import type { Database } from '../database.ts';
import { ApiFailure } from '../failure.ts';
import type { User } from '../identity.ts';
import { drawsOther } from '../maps/check.ts';
import { createQuotas } from '../quotas/store.ts';
import { accessIn, accessOf, inScope, reachable } from './access.ts';
import { replaceShares, sharesOf } from './shares.ts';

const LOCK_MS = 15 * 60_000;
/** Of a request. */
export const MAX_BYTES = 2 * 1024 * 1024;
/**
 * Of a definition once stored. More than a request, by what a migration adds: at most 92 KB for version 5, in the 800
 * blocks of four pages. One that was just below 2 MB must still be saved.
 */
const MAX_STORED_BYTES = MAX_BYTES + 128 * 1024;

type Change = { id: string; label: string; patches: JsonPatch[]; assistant: boolean };
/** Throws when a change may not be written. */
type Check = (before: Definition, now: Definition) => Promise<void>;
type Row = {
  id: string;
  revision: number;
  definition: unknown;
  layout: FrozenLayout | null;
  access: Access;
  owner: string;
  editor: string | null;
  editing_since: Date | null;
};
export type ListQuery = {
  limit: number;
  before?: Date | undefined;
  scope: 'mine' | 'shared';
  search: string;
};

// A failure here is that of the service, never `invalid`: the person sent nothing wrong. The log names the row, and
// nothing that it holds. A more recent definition is not lost: another instance of the service reads it.
export function readStored(id: string, definition: unknown): Definition {
  try {
    return parseDefinition(definition);
  } catch (error) {
    if (!(error instanceof DefinitionError) || error.code === 'too-recent') throw error;
    throw new ApiFailure('unreadable', { reason: `unreadable definition ${id}` });
  }
}
/** Whatever a browser sent, or the row holds: these lines are read by others than the person they come from. */
const linesOf = (definition: Definition, layout: FrozenLayout | null) =>
  layout && authoredLayout(definition, layout);
function recordOf(row: Row, updatedAt: Date): DefinitionRecord {
  const definition = readStored(row.id, row.definition);
  return {
    id: row.id,
    revision: row.revision,
    updatedAt: updatedAt.toISOString(),
    definition,
    // Again: a text that the author removed since stays in the row until the next lines.
    layout: linesOf(definition, row.layout),
    access: row.access,
    owner: row.owner,
    editor: row.editor,
    editingSince: row.editing_since?.toISOString() ?? null,
  };
}
// Read in the library beside the first one, in the language of the application.
const COPY = ' (copie)';
const copyTitle = (title: string) => `${title.slice(0, 200 - COPY.length).toWellFormed()}${COPY}`;
export const imagesOf = ({ pages }: Definition): string[] =>
  pages.flatMap(({ blocks }) =>
    blocks.flatMap((block) => (block.type === 'image' && block.asset !== null ? [block.asset] : [])),
  );
// Whatever its case and its accents, and with either apostrophe. In the database, which needs no extension for it.
const folded = (text: unknown) =>
  sql`replace(replace(lower(translate(regexp_replace(normalize(${text}, NFKD), '[\\u0300-\\u036f]', '', 'g'),
    '’ŒÆ', '''œæ')), 'œ', 'oe'), 'æ', 'ae')`;
export function contentOf(definition: Definition) {
  const text = JSON.stringify(definition);
  // Without this, small changes add up to a definition that no longer fits in the memory of the service.
  if (Buffer.byteLength(text) > MAX_STORED_BYTES) throw new ApiFailure('too-large');
  return { title: definition.title.text, format: definition.parameters.format, definition: text };
}

export function createStore({
  database,
  now,
  newId,
}: {
  database: Kysely<Database>;
  now: () => Date;
  newId: () => string;
}) {
  const assets = createAssets({ database, now, newId, quotas: createQuotas(database) });

  /** Every write on an infographic, its lock included, first takes its row: they follow one another. */
  const writing = <T>(
    user: User,
    id: string,
    access: 'edit' | 'own',
    write: (trx: Transaction<Database>, row: { revision: number; owner: string }) => Promise<T>,
  ) =>
    database.transaction().execute(async (trx) => {
      const row = await reachable(trx, user, id, access)
        .select(['revision', 'owner'])
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw new ApiFailure('not-found');
      // The wait for the row may have outlived the share. Now that it is held, no share changes.
      if (row.owner !== user.username && (await accessOf(trx, user, id)) !== 'edit')
        throw new ApiFailure('not-found');
      return write(trx, row);
    });

  /** Who else changes the infographic now, and since when. */
  const editorFor = ({ username }: User) => {
    const ofLock = <T>(column: 'holder' | 'since') =>
      sql<T | null>`(select ${sql.ref(column)} from edit_locks where definition_id = definitions.id
        and holder <> ${username} and expires_at > ${now()}::timestamptz)`;
    return [ofLock<string>('holder').as('editor'), ofLock<Date>('since').as('editing_since')] as const;
  };

  async function insert(
    db: Kysely<Database>,
    user: User,
    { definition, layout: sent }: Pick<CreateRequest, 'definition' | 'layout'>,
  ): Promise<{ id: string; at: Date; layout: FrozenLayout | null }> {
    const [id, at] = [newId(), now()];
    const layout = linesOf(definition, sent);
    await db
      .insertInto('definitions')
      .values({
        ...contentOf(definition),
        id,
        owner: user.username,
        revision: 1,
        layout: layout && JSON.stringify(layout),
        created_at: at,
        updated_at: at,
      })
      .execute();
    await assets.give(db, user, { in: 'definition', id }, imagesOf(definition));
    return { id, at, layout };
  }

  /** The images of what is about to be written are now those of this person. `from`: where it was read. */
  async function takeImages(
    trx: Transaction<Database>,
    user: User,
    from: Place,
    definition: Definition,
  ): Promise<void> {
    const copies = await assets.copyTo(trx, user, from, imagesOf(definition));
    for (const { blocks } of definition.pages)
      for (const block of blocks)
        if (block.type === 'image' && block.asset !== null) block.asset = copies.get(block.asset) ?? null;
  }

  // Expired but taken by nobody, the lock is still that of its tab: a long pause does not stop the work.
  async function requireLock(trx: Transaction<Database>, user: User, id: string, tab: string): Promise<void> {
    const held = await trx
      .updateTable('edit_locks')
      .set({ expires_at: new Date(now().getTime() + LOCK_MS) })
      .where('definition_id', '=', id)
      .where('holder', '=', user.username)
      .where('tab', '=', tab)
      .returning('tab')
      .executeTakeFirst();
    if (!held) throw new ApiFailure('locked');
  }

  /** `sent`: absent, unchanged. */
  async function writeRevision(
    trx: Transaction<Database>,
    user: User,
    id: string,
    revision: number,
    change: Change,
    definition: Definition,
    sent?: FrozenLayout | null,
  ): Promise<Date> {
    const at = now();
    const layout = sent && linesOf(definition, sent);
    await trx
      .updateTable('definitions')
      .set({
        ...contentOf(definition),
        ...(layout === undefined ? {} : { layout: layout && JSON.stringify(layout) }),
        revision,
        updated_at: at,
      })
      .where('id', '=', id)
      .execute();
    await trx
      .insertInto('definition_changes')
      .values({
        definition_id: id,
        revision,
        change_id: change.id,
        author: user.username,
        assistant: change.assistant,
        label: change.label,
        patches: JSON.stringify(change.patches),
        created_at: at,
      })
      .execute();
    return at;
  }

  async function requireAccess(user: User, id: string, access: Access): Promise<void> {
    const row = await reachable(database, user, id, access).select('id').executeTakeFirst();
    if (!row) throw new ApiFailure('not-found');
  }

  /** The new revision, or the new definition when it must be judged first: nothing is written then. */
  const attempt = (user: User, id: string, tab: string, request: ChangeRequest, check: Check | null) =>
    writing(user, id, 'edit', async (trx, { revision }): Promise<number | { next: Definition }> => {
      // First: a change whose answer was lost is sent again, perhaps after others or from a tab that lost the lock.
      const known = await trx
        .selectFrom('definition_changes')
        .select('revision')
        .where('definition_id', '=', id)
        .where('change_id', '=', request.changeId)
        .executeTakeFirst();
      if (known) return known.revision;
      await requireLock(trx, user, id, tab);
      // Patches written for another form of the definition: a page left open since before an update. It then reads
      // the definition again, and asks to be reloaded.
      if (request.schemaVersion !== SCHEMA_VERSION || revision !== request.baseRevision)
        throw new ApiFailure('conflict', { revision });
      const { definition } = await trx
        .selectFrom('definitions')
        .select('definition')
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
      const base = readStored(id, definition);
      let next: Definition;
      try {
        next = applyPatches(base, request.patches);
      } catch (error) {
        throw error instanceof DefinitionError ? new ApiFailure('invalid') : error;
      }
      if (check) await check(base, next);
      else if (drawsOther(base, next)) return { next };
      const { changeId, label, patches, assistant } = request;
      const change = { id: changeId, label, patches, assistant };
      await writeRevision(trx, user, id, revision + 1, change, next, request.layout ?? undefined);
      // Only what this change names: another person may have named one of theirs before, which opens nothing.
      const before = new Set(imagesOf(base));
      await assets.give(
        trx,
        user,
        { in: 'definition', id },
        imagesOf(next).filter((image) => !before.has(image)),
      );
      return revision + 1;
    });

  return {
    requireAccess,
    // For a model, in its own transaction.
    insert,
    takeImages,
    requireLock,
    giveToModel: (trx: Transaction<Database>, user: User, id: string, definition: Definition) =>
      assets.give(trx, user, { in: 'model', id }, imagesOf(definition)),

    async list(user: User, { limit, before, scope, search }: ListQuery): Promise<DefinitionSummary[]> {
      let query = database
        .selectFrom('definitions')
        .select(['id', 'title', 'format', 'revision', 'updated_at', 'owner', accessIn(user).as('access')])
        .select(
          sql<boolean>`exists (select from definition_shares where definition_id = definitions.id)`.as(
            'shared',
          ),
        )
        .where(inScope(user, scope))
        .where('deleted_at', 'is', null)
        .orderBy('updated_at', 'desc')
        // With those of the same date as the last one: the next page starts strictly before that date.
        .fetch(limit, 'with ties');
      if (before) query = query.where('updated_at', '<', before);
      if (search)
        query = query.where(
          sql<boolean>`strpos(${folded(sql.ref('title'))}, ${folded(sql`${search}::text`)}) > 0`,
        );
      const rows = await query.execute();
      return rows.map(({ updated_at, ...row }) => ({ ...row, updatedAt: updated_at.toISOString() }));
    },

    async create(user: User, request: CreateRequest): Promise<DefinitionRecord> {
      const { id, at, layout } = await database.transaction().execute((trx) => insert(trx, user, request));
      const { definition } = request;
      const mine = { access: 'own', owner: user.username, editor: null, editingSince: null } as const;
      return { id, revision: 1, updatedAt: at.toISOString(), definition, layout, ...mine };
    },

    /** As it is now, for whoever reads it: neither its shares nor its versions. */
    copy: (user: User, id: string): Promise<CopyResponse> =>
      database.transaction().execute(async (trx) => {
        const row = await reachable(trx, user, id, 'read')
          .select(['definition', 'layout'])
          .executeTakeFirst();
        if (!row) throw new ApiFailure('not-found');
        const definition = readStored(id, row.definition);
        definition.title.text = copyTitle(definition.title.text);
        await takeImages(trx, user, { in: 'definition', id }, definition);
        const copy = await insert(trx, user, { definition, layout: row.layout });
        return { id: copy.id };
      }),

    async read(user: User, id: string, access: Access = 'read'): Promise<DefinitionRecord> {
      const row = await reachable(database, user, id, access)
        .select(['id', 'revision', 'definition', 'layout', 'updated_at', 'owner'])
        .select([accessIn(user).as('access'), ...editorFor(user)])
        .executeTakeFirst();
      if (!row) throw new ApiFailure('not-found');
      return recordOf(row, row.updated_at);
    },

    /** `judge`: only called when a map draws something else. It reads the Portal, and holds no row meanwhile. */
    async change(
      user: User,
      id: string,
      tab: string,
      request: ChangeRequest,
      judge: (next: Definition) => Promise<Check>,
    ): Promise<number> {
      const result = await attempt(user, id, tab, request, null);
      if (typeof result === 'number') return result;
      const written = await attempt(user, id, tab, request, await judge(result.next));
      // Never: it was judged.
      if (typeof written !== 'number') throw new ApiFailure('unavailable');
      return written;
    },

    // Marked only: see bin/purge.ts. Never dated before the last purge: a clock in the past would shorten its days.
    remove: (user: User, id: string): Promise<void> =>
      writing(user, id, 'own', async (trx) => {
        const deleted_at = sql<Date>`greatest(${now()}::timestamptz, (select trusted_at from purge_clock))`;
        await trx.updateTable('definitions').set({ deleted_at }).where('id', '=', id).execute();
      }),

    async versions(user: User, id: string): Promise<VersionSummary[]> {
      await requireAccess(user, id, 'read');
      const rows = await database
        .selectFrom('definition_versions')
        .select(['id', 'name', 'revision', 'author', 'created_at'])
        .where('definition_id', '=', id)
        .orderBy('created_at', 'desc')
        .orderBy('revision', 'desc')
        .execute();
      return rows.map(({ created_at, ...row }) => ({ ...row, createdAt: created_at.toISOString() }));
    },

    // One statement, inside the database: a version is always one whole revision.
    async createVersion(user: User, id: string, name: string): Promise<VersionSummary> {
      const [versionId, at] = [newId(), now()];
      const row = await database
        .insertInto('definition_versions')
        .columns(['id', 'definition_id', 'revision', 'name', 'author', 'definition', 'layout', 'created_at'])
        .expression(
          reachable(database, user, id, 'edit').select([
            sql<string>`${versionId}::uuid`.as('id'),
            'definitions.id as definition_id',
            'revision',
            sql<string>`${name}::text`.as('name'),
            sql<string>`${user.username}::text`.as('author'),
            'definition',
            'layout',
            sql<Date>`${at}::timestamptz`.as('created_at'),
          ]),
        )
        .returning('revision')
        .executeTakeFirst();
      if (!row) throw new ApiFailure('not-found');
      const { revision } = row;
      return { id: versionId, name, revision, author: user.username, createdAt: at.toISOString() };
    },

    async version(user: User, id: string, versionId: string): Promise<DefinitionRecord> {
      const row = await reachable(database, user, id, 'read')
        .innerJoin('definition_versions as v', 'v.definition_id', 'definitions.id')
        .where('v.id', '=', versionId)
        .select([
          'definitions.id',
          'definitions.owner',
          'v.revision',
          'v.definition',
          'v.layout',
          'v.created_at',
        ])
        .select([accessIn(user).as('access'), ...editorFor(user)])
        .executeTakeFirst();
      if (!row) throw new ApiFailure('not-found');
      return recordOf(row, row.created_at);
    },

    restore: (user: User, id: string, versionId: string, tab: string): Promise<DefinitionRecord> =>
      writing(user, id, 'edit', async (trx, { revision: current, owner }) => {
        const version = await trx
          .selectFrom('definition_versions')
          .select(['name', 'definition', 'layout'])
          .where('definition_id', '=', id)
          .where('id', '=', versionId)
          .executeTakeFirst();
        if (!version) throw new ApiFailure('not-found');
        await requireLock(trx, user, id, tab);
        const definition = readStored(id, version.definition);
        // Written as a change like any other, so that the log has a row for each revision.
        const { schemaVersion: _, ...parts } = definition;
        const patches = Object.entries(parts).map(
          ([key, value]) => ({ op: 'replace', path: `/${key}`, value }) as JsonPatch,
        );
        const change = { id: newId(), label: version.name, patches, assistant: false };
        const revision = current + 1;
        const at = await writeRevision(trx, user, id, revision, change, definition, version.layout);
        const access = owner === user.username ? 'own' : 'edit';
        // This tab holds the lock.
        const rights = { access, owner, editor: null, editingSince: null } as const;
        const layout = linesOf(definition, version.layout);
        return { id, revision, updatedAt: at.toISOString(), definition, layout, ...rights };
      }),

    lock: (user: User, id: string, tab: string, takeOver: boolean): Promise<LockResponse> =>
      writing(user, id, 'edit', async (trx, { owner }) => {
        const at = now();
        const lock = await trx
          .selectFrom('edit_locks')
          .select(['holder', 'tab', 'expires_at', 'since'])
          .where('definition_id', '=', id)
          .executeTakeFirst();
        const mine = lock?.holder === user.username && lock.tab === tab;
        // From another tab of the same person, or for the owner. An editor waits for its end.
        const mayTake = takeOver && (lock?.holder === user.username || owner === user.username);
        if (lock && !mine && !mayTake && lock.expires_at > at)
          return { holder: 'other-tab', expiresAt: lock.expires_at.toISOString() };
        // From one tab of this person to another, the work goes on.
        const goesOn = lock?.holder === user.username && lock.expires_at > at;
        const until = new Date(at.getTime() + LOCK_MS);
        const held = { holder: user.username, tab, expires_at: until, since: goesOn ? lock.since : at };
        await trx
          .insertInto('edit_locks')
          .values({ definition_id: id, ...held })
          .onConflict((conflict) => conflict.column('definition_id').doUpdateSet(held))
          .execute();
        return { holder: 'you', expiresAt: held.expires_at.toISOString() };
      }),

    // Without effect from another tab.
    unlock: (user: User, id: string, tab: string): Promise<void> =>
      writing(user, id, 'edit', async (trx) => {
        await trx
          .deleteFrom('edit_locks')
          .where('definition_id', '=', id)
          .where('holder', '=', user.username)
          .where('tab', '=', tab)
          .execute();
      }),

    // For the owner alone: the groups of a person are not to be told.
    async shares(user: User, id: string): Promise<Share[]> {
      await requireAccess(user, id, 'own');
      return sharesOf(database, id);
    },

    share: (user: User, id: string, shares: readonly Share[]): Promise<Share[]> =>
      writing(user, id, 'own', (trx) => replaceShares(trx, user, id, shares, now())),
  };
}
