import {
  type ComputedDocument,
  computedDocumentSchema,
  type EditionRecord,
  type EditionSummary,
  EXPORT_WARNINGS_HEADER,
  type ExportWarning,
  editionRecordSchema,
  editionSummarySchema,
  exportWarningsOf,
  type FreezeRequest,
} from '@mapstudio/core';
import { ApiFailure, mayBeCreated, type RequestOptions, type SignedRequest } from './api.ts';

// As for an export: 75 s to make the file, and the time for the page to leave.
const MAKE_MS = 180_000;
const FILE_MS = 180_000;

export type Made = { edition: EditionSummary; warnings: ExportWarning[] };
/** Nobody can tell whether the edition was made: only the person can look. */
export class Unsure extends Error {
  override name = 'Unsure';
}
export type EditionsClient = {
  /** The newest first. */
  list(definition: string): Promise<EditionSummary[]>;
  read(id: string, signal: AbortSignal): Promise<EditionRecord>;
  /** The pages as they were frozen. Null: they are not among its files. */
  document(edition: EditionSummary, signal: AbortSignal): Promise<ComputedDocument | null>;
  /**
   * One edition at most: after an answer that does not come, also when the person gave up, looks whether it was made.
   * Rejects with an `ApiFailure`, or `Unsure`.
   */
  freeze(definition: string, request: FreezeRequest, signal: AbortSignal): Promise<Made>;
  /** Its PDF. Null: it could not be read, and stays with the edition. */
  pdf(edition: EditionSummary): Promise<Blob | null>;
};

/** `request`: that of `createRequest`. */
export function createEditions(request: SignedRequest): EditionsClient {
  async function read<T>(response: Response, schema: { parse(input: unknown): T }): Promise<T> {
    try {
      return schema.parse(await response.json());
    } catch (error) {
      const issues = (error as { issues?: { message: string }[] }).issues ?? [];
      throw new ApiFailure(
        issues.some(({ message }) => message === 'too-recent') ? 'too-recent' : 'unavailable',
      );
    }
  }
  const get = async <T>(path: string, schema: { parse(input: unknown): T }, options?: RequestOptions) =>
    read(await request('GET', path, options), schema);
  const itemsSchema = {
    parse: (input: unknown) => editionSummarySchema.array().parse((input as { items: unknown }).items),
  };
  const list = (definition: string) => get(`/api/definitions/${definition}/editions`, itemsSchema);
  const fileOf = ({ files }: EditionSummary, kind: 'document' | 'pdf-accessible') =>
    files.find(({ output }) => output === kind)?.id;
  const timed = (signal: AbortSignal, ms: number) => AbortSignal.any([signal, AbortSignal.timeout(ms)]);
  return {
    list,
    read: (id, signal) => get(`/api/editions/${id}`, editionRecordSchema, { signal }),
    async document(edition, signal) {
      const file = fileOf(edition, 'document');
      if (!file) return null;
      return get(`/api/files/${file}`, computedDocumentSchema, { signal: timed(signal, FILE_MS) });
    },
    async freeze(definition, body, signal) {
      const known = new Set((await list(definition)).map(({ id }) => id));
      if (signal.aborted) throw new ApiFailure('offline');
      try {
        const response = await request('POST', `/api/definitions/${definition}/editions`, {
          body,
          signal: timed(signal, MAKE_MS),
        });
        const warnings = exportWarningsOf(response.headers.get(EXPORT_WARNINGS_HEADER));
        return { edition: await read(response, editionSummarySchema), warnings };
      } catch (error) {
        if (!mayBeCreated(error)) throw error;
        const now = await list(definition).catch(() => {
          throw new Unsure();
        });
        const edition = now.find(({ id, name }) => !known.has(id) && name === body.name);
        if (!edition) throw error;
        return { edition, warnings: [] };
      }
    },
    async pdf(edition) {
      const file = fileOf(edition, 'pdf-accessible');
      if (!file) return null;
      try {
        const response = await request('GET', `/api/files/${file}`, { signal: AbortSignal.timeout(FILE_MS) });
        const blob = await response.blob();
        return blob.size > 0 && blob.type.startsWith('application/pdf') ? blob : null;
      } catch {
        return null;
      }
    },
  };
}
