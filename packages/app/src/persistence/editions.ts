import {
  type ComputedDocument,
  computedDocumentSchema,
  type EditionFile,
  type EditionRecord,
  type EditionSummary,
  EXPORT_WARNINGS_HEADER,
  type ExportOutput,
  type ExportWarning,
  editionFileSchema,
  editionRecordSchema,
  editionSummarySchema,
  exportWarningsOf,
  type FreezeRequest,
  type PrintTemplate,
} from '@mapstudio/core';
import { ApiFailure, mayBeCreated, type RequestOptions, type SignedRequest } from './api.ts';

// As for an export: 75 s to make the file, and the time for the page to leave.
const MAKE_MS = 180_000;
const FILE_MS = 180_000;

/** `isKnown`: it was there before, made by an earlier try with the same content. */
export type Made = { edition: EditionSummary; warnings: ExportWarning[]; isKnown: boolean };
/** Nobody can tell whether the edition was made: only the person can look. */
export class Unsure extends Error {
  override name = 'Unsure';
}
/** Another edition was made since the one that the person sees: another tab, most often. */
export class Newer extends Error {
  override name = 'Newer';
}
/** `prints`: as for an export. */
type Asked = FreezeRequest & { prints?: PrintTemplate[] };
export type EditionsClient = {
  /** The newest first. */
  list(definition: string): Promise<EditionSummary[]>;
  read(id: string, signal: AbortSignal): Promise<EditionRecord>;
  /** The pages as they were frozen. Null: they are not among its files. */
  document(edition: EditionSummary, signal: AbortSignal): Promise<ComputedDocument | null>;
  /**
   * One edition at most, however often it is asked for the same content: each try has the identifier of the first one
   * until an edition comes. Other figures are another edition. Rejects with an `ApiFailure`, or `Unsure`. `last`: the
   * newest one that the person sees, null without any; rejects with `Newer` when someone else made a newer one.
   */
  freeze(definition: string, request: Asked, signal: AbortSignal, last?: string | null): Promise<Made>;
  /** Its PDF. Null: it could not be read, and stays with the edition. */
  pdf(edition: EditionSummary): Promise<Blob | null>;
  /** Another format, from the pages as they were frozen. The one that is there, if it was already made. */
  make(
    edition: string,
    output: ExportOutput,
    signal: AbortSignal,
  ): Promise<{ file: EditionFile; warnings: ExportWarning[] }>;
  file(id: string, signal: AbortSignal): Promise<Blob>;
};

// By content, the edition that is asked for, until it is known to be there. For the tab: a dialog that was closed in
// doubt and opened again asks for the same one.
const asked = new Map<string, string>();
/** All that is frozen, but the name and the moments when it was read, or its layer changed: the same figures, read again,
 * are the same. The day that the page shows is in its text. */
async function contentOf(definition: string, { document, results, prints }: Asked): Promise<string> {
  const kept = [definition, document.metadata?.revision, document.pages, results, prints];
  const text = JSON.stringify(kept, (key, value) =>
    key === 'queriedAt' || key === 'updatedAt' ? undefined : value,
  );
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return new Uint8Array(hash).join();
}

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
  const fileAt = async (id: string, signal: AbortSignal) =>
    (await request('GET', `/api/files/${id}`, { signal: timed(signal, FILE_MS) })).blob();
  return {
    list,
    read: (id, signal) => get(`/api/editions/${id}`, editionRecordSchema, { signal }),
    async document(edition, signal) {
      const file = fileOf(edition, 'document');
      if (!file) return null;
      return get(`/api/files/${file}`, computedDocumentSchema, { signal: timed(signal, FILE_MS) });
    },
    async freeze(definition, body, signal, last) {
      const content = await contentOf(definition, body);
      const id = asked.get(content) ?? crypto.randomUUID();
      asked.set(content, id);
      if (last !== undefined) {
        const present = await list(definition);
        if (signal.aborted) throw new ApiFailure('offline');
        // Those that this tab asked for in doubt are not someone else's.
        const mine = new Set(asked.values());
        const newest = present.find((one) => one.id === last || !mine.has(one.id));
        if (newest && newest.id !== last && !present.some((one) => one.id === id)) throw new Newer();
      }
      let made: Made;
      try {
        const path = `/api/definitions/${definition}/editions?id=${id}`;
        const response = await request('POST', path, { body, signal: timed(signal, MAKE_MS) });
        const warnings = exportWarningsOf(response.headers.get(EXPORT_WARNINGS_HEADER));
        const edition = await read(response, editionSummarySchema);
        made = { edition, warnings, isKnown: response.status === 200 };
      } catch (error) {
        if (!mayBeCreated(error)) throw error;
        const present = await list(definition).catch(() => {
          throw new Unsure();
        });
        const edition = present.find((one) => one.id === id);
        if (!edition) throw error;
        made = { edition, warnings: [], isKnown: false };
      }
      asked.delete(content);
      return made;
    },
    async pdf(edition) {
      const file = fileOf(edition, 'pdf-accessible');
      if (!file) return null;
      try {
        const blob = await fileAt(file, new AbortController().signal);
        return blob.size > 0 && blob.type.startsWith('application/pdf') ? blob : null;
      } catch {
        return null;
      }
    },
    async make(edition, output, signal) {
      const options = { body: { output }, signal: timed(signal, MAKE_MS) };
      const response = await request('POST', `/api/editions/${edition}/files`, options);
      const warnings = exportWarningsOf(response.headers.get(EXPORT_WARNINGS_HEADER));
      return { file: await read(response, editionFileSchema), warnings };
    },
    file: fileAt,
  };
}
