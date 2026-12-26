import {
  type Access,
  type Definition,
  DefinitionError,
  type EditionFile,
  type EditionRecord,
  type EditionResults,
  type EditionSummary,
  type ExportOutput,
  type KeptOutput,
  parseDefinition,
} from '@mapstudio/core';
import { type Kysely, type Selectable, sql } from 'kysely';
import type { Dependencies } from '../app.ts';
import { audit } from '../audit.ts';
import type { Database, Json } from '../database.ts';
import { reachable } from '../definitions/access.ts';
import { ApiFailure } from '../failure.ts';
import type { OpenFile } from '../files/store.ts';
import type { User } from '../identity.ts';

export type EditionTables = {
  /** A row never changes: the database refuses it. */
  editions: {
    id: string;
    definition_id: string;
    revision: number;
    name: string;
    author: string;
    definition: Json<unknown>;
    results: Json<EditionResults>;
    /** The addresses of the layers whose figures are in it: see `sourcesOf`. */
    sources: string[];
    created_at: Date;
  };
};

export type NewEdition = {
  id: string;
  definitionId: string;
  revision: number;
  name: string;
  author: string;
  definition: Definition;
  results: EditionResults;
  sources: string[];
};
type Trace = { definitionId: string; revision: number; author: string; output: ExportOutput };

const COLUMNS = ['id', 'definition_id', 'revision', 'name', 'author', 'created_at'] as const;
type Row = Pick<Selectable<EditionTables['editions']>, (typeof COLUMNS)[number]>;

const summaryOf = (row: Row, files: EditionFile[]): EditionSummary => ({
  ...{ id: row.id, name: row.name, revision: row.revision, author: row.author, files },
  createdAt: row.created_at.toISOString(),
});

/** Nothing here checks the person: see `routes.ts`. */
export function createEditions({ database, now, newId }: Pick<Dependencies, 'database' | 'now' | 'newId'>) {
  async function filesOf(db: Kysely<Database>, editions: string[]): Promise<Map<string, EditionFile[]>> {
    const found = new Map<string, EditionFile[]>(editions.map((id) => [id, []]));
    if (editions.length === 0) return found;
    const rows = await db
      .selectFrom('files')
      .select(['id', 'edition_id', 'output', 'size'])
      .where('edition_id', 'in', editions)
      // The document first, then in the order they were made.
      .orderBy(sql`output <> 'document'`)
      .orderBy('created_at')
      .orderBy('output')
      .execute();
    for (const { id, edition_id, output, size } of rows)
      found.get(edition_id as string)?.push({ id, output: output as KeptOutput, size });
    return found;
  }
  /** The file is whole, and has its line in the trace of the exports. */
  async function finish(trx: Kysely<Database>, file: OpenFile, trace: Trace): Promise<EditionFile> {
    const { id, sha256, size } = await file.finish(trx);
    const { definitionId, ...rest } = trace;
    await trx
      .insertInto('exports')
      .values({
        ...rest,
        ...{ id: newId(), definition_id: definitionId, sha256, file_id: id, created_at: now() },
      })
      .execute();
    return { id, output: trace.output, size };
  }

  const found = async (row: Row) => {
    const files = await filesOf(database, [row.id]);
    return { definitionId: row.definition_id, summary: summaryOf(row, files.get(row.id) ?? []) };
  };

  return {
    /** Whoever has it: the caller checks its infographic. */
    async at(id: string) {
      const query = database.selectFrom('editions').select(COLUMNS).where('id', '=', id);
      const row = await query.executeTakeFirst();
      return row ? found(row) : null;
    },

    /** The edition with both its files, or nothing. */
    freeze: (edition: NewEdition, document: OpenFile, pdf: OpenFile): Promise<EditionSummary> =>
      database.transaction().execute(async (trx) => {
        const { id, definitionId, definition, results, sources, ...rest } = edition;
        const row = { id, definition_id: definitionId, ...rest, created_at: now() };
        await trx
          .insertInto('editions')
          .values({
            ...{ ...row, sources },
            ...{ definition: JSON.stringify(definition), results: JSON.stringify(results) },
          })
          .execute();
        const kept = await document.finish(trx);
        const { revision, author } = edition;
        const made = await finish(trx, pdf, { definitionId, revision, author, output: 'pdf-accessible' });
        const entry = { at: row.created_at, actor: author, target: definitionId, detail: { revision } };
        await audit(trx, { ...entry, action: 'edition' });
        return summaryOf(row, [{ id: kept.id, output: 'document', size: kept.size }, made]);
      }),

    /** One more file, made from the document. */
    addFile: (file: OpenFile, trace: Trace): Promise<EditionFile> =>
      database.transaction().execute(async (trx) => {
        const { definitionId: target, author: actor, revision, output } = trace;
        const made = await finish(trx, file, trace);
        await audit(trx, { at: now(), actor, action: 'export', target, detail: { output, revision } });
        return made;
      }),

    async list(definitionId: string): Promise<EditionSummary[]> {
      const rows = await database
        .selectFrom('editions')
        .select(COLUMNS)
        .where('definition_id', '=', definitionId)
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .execute();
      const files = await filesOf(
        database,
        rows.map(({ id }) => id),
      );
      return rows.map((row) => summaryOf(row, files.get(row.id) ?? []));
    },

    /** Without its content. Reached through its infographic, by its owner alone unless `access` says more. */
    async find(
      user: User,
      id: string,
      access: Access = 'own',
    ): Promise<{ definitionId: string; summary: EditionSummary }> {
      const row = await database
        .selectFrom('editions')
        .select(COLUMNS)
        .where('id', '=', id)
        .where(({ exists }) => exists(reachable(database, user, sql.ref('editions.definition_id'), access)))
        .executeTakeFirst();
      if (!row) throw new ApiFailure('not-found');
      return found(row);
    },

    /** After `find`, which checks the person. */
    async content(id: string): Promise<Pick<EditionRecord, 'definition' | 'results'>> {
      const row = await database
        .selectFrom('editions')
        .select(['definition', 'results'])
        .where('id', '=', id)
        .executeTakeFirst();
      if (!row) throw new ApiFailure('not-found');
      try {
        return { definition: parseDefinition(row.definition), results: row.results };
      } catch (error) {
        if (!(error instanceof DefinitionError) || error.code === 'too-recent') throw error;
        throw new ApiFailure('unreadable', { reason: `unreadable edition ${id}` });
      }
    },
  };
}
