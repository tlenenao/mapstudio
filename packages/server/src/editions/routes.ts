import type { ServerResponse } from 'node:http';
import {
  type Definition,
  type EditionRecord,
  type EditionResults,
  EXPORT_WARNINGS_HEADER,
  type ExportOutput,
  editionFileRequestSchema,
  editionResultsSchema,
  freezeRequestSchema,
  type Indicator,
  indicatorsOf,
  MAX_EXPORT_BYTES,
  MAX_RESULTS_BYTES,
  pageOf,
  sourcesOf,
} from '@mapstudio/core';
import type {
  FastifyBaseLogger,
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  onRequestAsyncHookHandler,
} from 'fastify';
import type { Dependencies } from '../app.ts';
import { createCatalogue } from '../catalogue/store.ts';
import { idOf } from '../definitions/routes.ts';
import type { createStore } from '../definitions/store.ts';
import { memberOf, outline } from '../exports/body.ts';
import { ApiFailure, parse } from '../failure.ts';
import type { createFiles, NewFile } from '../files/store.ts';
import { createDue } from './due.ts';
import { createEditions } from './store.ts';

// For the whole: the renderer gives itself 60 seconds, and a proxy waits for 90.
const TIMEOUT_MS = 75_000;

/** Shared with the exports: the same places, the same count of the day, the same renderer. */
export type Making = {
  files: ReturnType<typeof createFiles>;
  takePlace: (check: (request: FastifyRequest) => Promise<unknown>) => onRequestAsyncHookHandler;
  /** Takes the body away, and sends it in one piece or in several. */
  render: (
    request: { body: unknown },
    signal: AbortSignal,
  ) => Promise<{ body: AsyncIterable<Uint8Array>; size: number; warnings: readonly string[] }>;
  types: Record<ExportOutput, string>;
};

const bufferOf = ({ body }: FastifyRequest): Buffer => {
  if (!Buffer.isBuffer(body)) throw new ApiFailure('invalid');
  return body;
};
/** For the renderer. The document as it was received: the very bytes that are kept. */
const askFor = (output: ExportOutput, document: Buffer[]) => ({
  body: [Buffer.from(`{"output":"${output}","document":`), ...document, Buffer.from('}')],
});
/** As for an export. */
function tellOf(reply: FastifyReply, warnings: readonly string[]): void {
  if (warnings.length > 0) reply.header(EXPORT_WARNINGS_HEADER, warnings.join());
}
/** Aborted when the client leaves, or after a time. */
function signalOf(raw: ServerResponse): AbortSignal {
  const left = new AbortController();
  const leave = () => left.abort(new ApiFailure('unavailable', { reason: 'CLIENT_LEFT' }));
  if (raw.closed) leave();
  raw.once('close', leave);
  return AbortSignal.any([left.signal, AbortSignal.timeout(TIMEOUT_MS)]);
}

function readRequest(body: Buffer) {
  const { name, document } = parse(freezeRequestSchema, outline(body));
  // Read again as they are: `outline` shortens the long texts.
  const written = memberOf(body, 'results');
  if (written.length > MAX_RESULTS_BYTES) throw new ApiFailure('too-large');
  const results = parse(editionResultsSchema, JSON.parse(written.toString()));
  return { name, results, revision: document.metadata.revision, document: memberOf(body, 'document') };
}
function requireBlocks(definition: Definition, results: EditionResults): void {
  const blocks = new Set(pageOf(definition).blocks.map(({ id }) => id));
  if (!results.every(({ block }) => blocks.has(block))) throw new ApiFailure('invalid');
}

/** Within the routes of the exports, whose parser gives each body as it came. */
export function editionRoutes(
  app: FastifyInstance,
  store: ReturnType<typeof createStore>,
  dependencies: Pick<Dependencies, 'database' | 'config' | 'now' | 'newId'>,
  { files, takePlace, render, types }: Making,
): void {
  const editions = createEditions(dependencies);
  const catalogue = createCatalogue(dependencies);

  /** An edition is reached through its infographic. */
  async function reach(request: FastifyRequest) {
    const edition = await editions.find(idOf(request));
    await store.revisionOf(request.user, edition.definitionId);
    return edition;
  }
  /** Of the exact versions that the page reads, even retired. */
  async function layersOf(definition: Definition, log: FastifyBaseLogger): Promise<string[]> {
    const indicators: Indicator[] = [];
    for (const ref of indicatorsOf(definition)) {
      const [id = '', version] = ref.split('@');
      const { content } = await catalogue
        .read('indicator', id, Number(version), log)
        .catch((error: unknown) => {
          // The infographic exists: it is what it holds that can no longer be read.
          const isMissing = error instanceof ApiFailure && error.code === 'not-found';
          throw isMissing ? new ApiFailure('unreadable', { reason: 'UNKNOWN_INDICATOR' }) : error;
        });
      if (content) indicators.push(content as Indicator);
    }
    return sourcesOf(definition, indicators);
  }

  const due = createDue(dependencies);
  app.get('/refreshes', async ({ user, log }) => ({ items: await due(user, log) }));
  app.get('/definitions/:id/editions', async (request) => {
    const id = idOf(request);
    await store.revisionOf(request.user, id);
    return { items: await editions.list(id) };
  });
  app.get('/editions/:id', async (request): Promise<EditionRecord> => {
    const { definitionId, summary } = await reach(request);
    return { ...summary, definitionId, ...(await editions.content(summary.id)) };
  });

  app.post(
    '/definitions/:id/editions',
    {
      bodyLimit: MAX_EXPORT_BYTES,
      config: { ownLimit: true },
      onRequest: takePlace((request) => store.revisionOf(request.user, idOf(request))),
    },
    async (request, reply) => {
      const { username } = request.user;
      const definitionId = idOf(request);
      const { name, results, revision, document } = readRequest(bufferOf(request));
      const current = await store.read(request.user, definitionId);
      if (revision !== current.revision) throw new ApiFailure('invalid');
      const { definition } = current;
      requireBlocks(definition, results);
      const sources = await layersOf(definition, request.log);
      if (!(await files.hasRoom(username, document.length))) throw new ApiFailure('storage-quota');

      const signal = signalOf(reply.raw);
      const edition = dependencies.newId();
      const common = { owner: username, definition: definitionId, edition, job: null, expiresAt: null };
      const kept = files.open({ ...common, output: 'document', type: 'application/json' }, document.length);
      let pdf: ReturnType<typeof files.open> | null = null;
      try {
        await kept.add(document);
        const { body, size, warnings } = await render(askFor('pdf-accessible', [document]), signal);
        pdf = files.open({ ...common, output: 'pdf-accessible', type: 'application/pdf' }, size);
        for await (const part of body) await pdf.add(part);
        signal.throwIfAborted();
        const summary = await editions.freeze(
          { id: edition, definitionId, revision, name, author: username, definition, results, sources },
          kept,
          pdf,
        );
        tellOf(reply, warnings);
        return reply.code(201).send(summary);
      } finally {
        await kept.drop();
        await pdf?.drop();
      }
    },
  );

  app.post(
    '/editions/:id/files',
    {
      bodyLimit: MAX_EXPORT_BYTES,
      config: { ownLimit: true },
      onRequest: takePlace(reach),
    },
    async (request, reply) => {
      const { username } = request.user;
      const { output } = parse(editionFileRequestSchema, outline(bufferOf(request)));
      const { definitionId, summary } = await reach(request);
      const known = summary.files.find((file) => file.output === output);
      if (known) return known;
      const type = types[output];
      const source = summary.files.find((file) => file.output === 'document');
      if (!source) throw new ApiFailure('unavailable', { reason: 'FILE_LOST' });

      const signal = signalOf(reply.raw);
      const document: Buffer[] = [];
      for await (const piece of files.pieces(source.id)) document.push(piece);
      const { body, size, warnings } = await render(askFor(output, document), signal);
      const file: NewFile = {
        ...{ owner: username, definition: definitionId, edition: summary.id, job: null, output, type },
        expiresAt: null,
      };
      const made = files.open(file, size);
      try {
        for await (const part of body) await made.add(part);
        signal.throwIfAborted();
        const trace = { definitionId, revision: summary.revision, author: username, output };
        const added = await editions.addFile(made, trace);
        tellOf(reply, warnings);
        return reply.code(201).send(added);
      } finally {
        await made.drop();
      }
    },
  );
}
