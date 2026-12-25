import {
  applyPatches,
  type ChangeRequest,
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
  type VersionSummary,
} from '@mapstudio/core';
import { type Kysely, sql, type Transaction } from 'kysely';
import type { Database } from '../database.ts';
import { ApiFailure } from '../failure.ts';
import type { User } from '../identity.ts';
import { drawsOther } from '../maps/check.ts';

const LOCK_MS = 15 * 60_000;
/** Of a request, and of a definition once stored. */
export const MAX_BYTES = 2 * 1024 * 1024;

type Change = { id: string; label: string; patches: JsonPatch[] };
/** Throws when a change may not be written. */
type Check = (before: Definition, now: Definition) => Promise<void>;
type Row = { id: string; revision: number; definition: unknown; layout: FrozenLayout | null };

// A failure here is that of the service, never `invalid`: the person sent nothing wrong. The log names the row, and
// nothing that it holds. A more recent definition is not lost: another instance of the service reads it.
function readStored(id: string, definition: unknown): Definition {
  try {
    return parseDefinition(definition);
  } catch (error) {
    if (!(error instanceof DefinitionError) || error.code === 'too-recent') throw error;
    throw new ApiFailure('unreadable', { reason: `unreadable definition ${id}` });
  }
}
const recordOf = (row: Row, updatedAt: Date): DefinitionRecord => ({
  id: row.id,
  revision: row.revision,
  updatedAt: updatedAt.toISOString(),
  definition: readStored(row.id, row.definition),
  layout: row.layout,
});
function contentOf(definition: Definition) {
  const text = JSON.stringify(definition);
  // Without this, small changes add up to a definition that no longer fits in the memory of the service.
  if (Buffer.byteLength(text) > MAX_BYTES) throw new ApiFailure('too-large');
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
  /** The only way to an infographic: that of another person does not exist. */
  const owned = (db: Kysely<Database>, user: User, id: string) =>
    db
      .selectFrom('definitions')
      .where('definitions.id', '=', id)
      .where('definitions.owner', '=', user.username)
      .where('definitions.deleted_at', 'is', null);

  /** Every write on an infographic, its lock included, first takes its row: they follow one another. */
  const writing = <T>(
    user: User,
    id: string,
    write: (trx: Transaction<Database>, revision: number) => Promise<T>,
  ) =>
    database.transaction().execute(async (trx) => {
      const row = await owned(trx, user, id).select('revision').forUpdate().executeTakeFirst();
      if (!row) throw new ApiFailure('not-found');
      return write(trx, row.revision);
    });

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

  /** `layout`: absent, unchanged. */
  async function writeRevision(
    trx: Transaction<Database>,
    user: User,
    id: string,
    revision: number,
    change: Change,
    definition: Definition,
    layout?: FrozenLayout | null,
  ): Promise<Date> {
    const at = now();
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
        label: change.label,
        patches: JSON.stringify(change.patches),
        created_at: at,
      })
      .execute();
    return at;
  }

  /** The current revision. */
  async function revisionOf(user: User, id: string): Promise<number> {
    const row = await owned(database, user, id).select('revision').executeTakeFirst();
    if (!row) throw new ApiFailure('not-found');
    return row.revision;
  }

  /** The new revision, or the new definition when it must be judged first: nothing is written then. */
  const attempt = (user: User, id: string, tab: string, request: ChangeRequest, check: Check | null) =>
    writing(user, id, async (trx, revision): Promise<number | { next: Definition }> => {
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
      const change = { id: request.changeId, label: request.label, patches: request.patches };
      await writeRevision(trx, user, id, revision + 1, change, next, request.layout ?? undefined);
      return revision + 1;
    });

  return {
    revisionOf,

    /** As it was at this revision: the present one, or one with a named version. No other one is kept. */
    async definitionAt(user: User, id: string, revision: number): Promise<Definition> {
      const row = await owned(database, user, id)
        .leftJoin('definition_versions as v', (join) =>
          join.onRef('v.definition_id', '=', 'definitions.id').on('v.revision', '=', revision),
        )
        .select(['definitions.revision', 'definitions.definition', 'v.definition as named'])
        .limit(1)
        .executeTakeFirst();
      if (!row) throw new ApiFailure('not-found');
      const definition = row.revision === revision ? row.definition : row.named;
      if (!definition) throw new ApiFailure('conflict', { revision: row.revision });
      return readStored(id, definition);
    },

    async list(
      user: User,
      { limit, before }: { limit: number; before?: Date | undefined },
    ): Promise<DefinitionSummary[]> {
      let query = database
        .selectFrom('definitions')
        .select(['id', 'title', 'format', 'revision', 'updated_at'])
        .where('owner', '=', user.username)
        .where('deleted_at', 'is', null)
        .orderBy('updated_at', 'desc')
        // With those of the same date as the last one: the next page starts strictly before that date.
        .fetch(limit, 'with ties');
      if (before) query = query.where('updated_at', '<', before);
      const rows = await query.execute();
      return rows.map(({ updated_at, ...row }) => ({ ...row, updatedAt: updated_at.toISOString() }));
    },

    async create(user: User, { definition, layout }: CreateRequest): Promise<DefinitionRecord> {
      const [id, at] = [newId(), now()];
      await database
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
      return { id, revision: 1, updatedAt: at.toISOString(), definition, layout };
    },

    async read(user: User, id: string): Promise<DefinitionRecord> {
      const row = await owned(database, user, id)
        .select(['id', 'revision', 'definition', 'layout', 'updated_at'])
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

    // Marked only: the bin is task 4.9.
    remove: (user: User, id: string): Promise<void> =>
      writing(user, id, async (trx) => {
        await trx.updateTable('definitions').set({ deleted_at: now() }).where('id', '=', id).execute();
      }),

    async versions(user: User, id: string): Promise<VersionSummary[]> {
      await revisionOf(user, id);
      const rows = await database
        .selectFrom('definition_versions')
        .select(['id', 'name', 'revision', 'created_at'])
        .where('definition_id', '=', id)
        .orderBy('created_at', 'desc')
        .orderBy('revision', 'desc')
        .execute();
      return rows.map(({ created_at, ...row }) => ({ ...row, createdAt: created_at.toISOString() }));
    },

    // One statement, inside the database: a version is always one whole revision.
    async createVersion(user: User, id: string, name: string): Promise<VersionSummary> {
      const [versionId, at] = [newId(), now()];
      const { rows } = await sql<{ revision: number }>`
        insert into definition_versions (id, definition_id, revision, name, author, definition, layout, created_at)
        select ${versionId}::uuid, id, revision, ${name}, owner, definition, layout, ${at}::timestamptz
        from definitions where id = ${id}::uuid and owner = ${user.username} and deleted_at is null
        returning revision`.execute(database);
      if (!rows[0]) throw new ApiFailure('not-found');
      return { id: versionId, name, revision: rows[0].revision, createdAt: at.toISOString() };
    },

    async version(user: User, id: string, versionId: string): Promise<DefinitionRecord> {
      const row = await owned(database, user, id)
        .innerJoin('definition_versions as v', 'v.definition_id', 'definitions.id')
        .where('v.id', '=', versionId)
        .select(['definitions.id', 'v.revision', 'v.definition', 'v.layout', 'v.created_at'])
        .executeTakeFirst();
      if (!row) throw new ApiFailure('not-found');
      return recordOf(row, row.created_at);
    },

    restore: (user: User, id: string, versionId: string, tab: string): Promise<DefinitionRecord> =>
      writing(user, id, async (trx, current) => {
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
        const change = { id: newId(), label: version.name, patches };
        const revision = current + 1;
        const at = await writeRevision(trx, user, id, revision, change, definition, version.layout);
        return { id, revision, updatedAt: at.toISOString(), definition, layout: version.layout };
      }),

    lock: (user: User, id: string, tab: string, takeOver: boolean): Promise<LockResponse> =>
      writing(user, id, async (trx) => {
        const at = now();
        const lock = await trx
          .selectFrom('edit_locks')
          .select(['holder', 'tab', 'expires_at'])
          .where('definition_id', '=', id)
          .executeTakeFirst();
        const mine = lock?.holder === user.username && lock.tab === tab;
        if (lock && !mine && !takeOver && lock.expires_at > at)
          return { holder: 'other-tab', expiresAt: lock.expires_at.toISOString() };
        const held = { holder: user.username, tab, expires_at: new Date(at.getTime() + LOCK_MS) };
        await trx
          .insertInto('edit_locks')
          .values({ definition_id: id, ...held })
          .onConflict((conflict) => conflict.column('definition_id').doUpdateSet(held))
          .execute();
        return { holder: 'you', expiresAt: held.expires_at.toISOString() };
      }),

    // Without effect from another tab.
    unlock: (user: User, id: string, tab: string): Promise<void> =>
      writing(user, id, async (trx) => {
        await trx
          .deleteFrom('edit_locks')
          .where('definition_id', '=', id)
          .where('holder', '=', user.username)
          .where('tab', '=', tab)
          .execute();
      }),
  };
}
