import {
  type Definition,
  type DefinitionRecord,
  type EditionRecord,
  type EditionResults,
  type EditionSummary,
  EXPORT_WARNINGS_HEADER,
  type ExportOutput,
  editionFileRequestSchema,
  editionResultsSchema,
  freezeRequestSchema,
  type Indicator,
  indicatorsOf,
  MAX_EXPORT_BYTES,
  MAX_RESULTS_BYTES,
  ownIn,
  type PrintTemplate,
  sourcesOf,
} from '@mapstudio/core';
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Dependencies } from '../app.ts';
import { createCatalogue } from '../catalogue/store.ts';
import { idOf } from '../definitions/routes.ts';
import type { createStore } from '../definitions/store.ts';
import { askFor, memberOf, outline, piecesOf, withPrints } from '../exports/body.ts';
import { type Place, summaryOf } from '../exports/routes.ts';
import { ApiFailure, parse } from '../failure.ts';
import { createReaders, requireRead } from '../files/readers.ts';
import type { createFiles } from '../files/store.ts';
import { createDue } from './due.ts';
import { createEditions } from './store.ts';

// For the whole: the renderer gives itself 60 seconds, and a proxy waits for 90.
const TIMEOUT_MS = 75_000;

// `{"output":"pdf-accessible"}` and some room.
const MAX_FILE_REQUEST = 1000;

/** Shared with the exports: the same places, the same count of the day, the same judge, the same renderer. */
export type Making = {
  files: ReturnType<typeof createFiles>;
  inPlace: <T>(
    request: FastifyRequest,
    reply: FastifyReply,
    work: (place: Place) => Promise<T>,
  ) => Promise<T>;
  allow: (request: FastifyRequest, definition: Definition) => Promise<Set<string>>;
  requirePresent: (
    summary: ReturnType<typeof summaryOf>,
    present: DefinitionRecord,
    judged: Set<string>,
    prints: readonly PrintTemplate[] | null,
  ) => void;
  judgePrints: (
    request: FastifyRequest,
    definition: Definition,
    prints: readonly PrintTemplate[] | null,
    isAgain?: boolean,
  ) => Promise<void>;
  render: (
    body: AsyncIterable<Uint8Array>,
    signal: AbortSignal,
  ) => Promise<{ file: AsyncIterable<Uint8Array>; size: number; warnings: readonly string[] }>;
  types: Record<ExportOutput, string>;
};

/** As for an export. */
function tellOf(reply: FastifyReply, warnings: readonly string[]): void {
  if (warnings.length > 0) reply.header(EXPORT_WARNINGS_HEADER, warnings.join());
}
const limited = (signal: AbortSignal) => AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]);

const freezeQuerySchema = z.object({ id: z.uuid().optional() });
function readRequest(body: Buffer) {
  const { asked, prints } = withPrints(body);
  const { name, document } = parse(freezeRequestSchema, asked);
  // Read again as they are: `outline` shortens the long texts.
  const written = memberOf(body, 'results');
  if (written.length > MAX_RESULTS_BYTES) throw new ApiFailure('too-large');
  const results = parse(editionResultsSchema, JSON.parse(written.toString()));
  return { name, results, prints, summary: summaryOf(document), document: memberOf(body, 'document') };
}
function requireBlocks(definition: Definition, results: EditionResults): void {
  const blocks = new Set(definition.pages.flatMap(({ blocks }) => blocks.map(({ id }) => id)));
  if (!results.every(({ block }) => blocks.has(block))) throw new ApiFailure('invalid');
}

/**
 * Made by the owner alone, whose rights computed the figures. The others read what `createReaders` opens. Within the
 * routes of the exports, whose parser gives each body as it came.
 */
export function editionRoutes(
  app: FastifyInstance,
  store: ReturnType<typeof createStore>,
  dependencies: Pick<Dependencies, 'database' | 'config' | 'now' | 'newId'>,
  { files, inPlace, allow, judgePrints, requirePresent, render, types }: Making,
): void {
  const editions = createEditions(dependencies);
  const catalogue = createCatalogue(dependencies);
  const readers = createReaders(dependencies, catalogue);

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
    return sourcesOf(definition, indicators, dependencies.config.deployment.zonings);
  }

  const due = createDue(dependencies);
  app.get('/refreshes', async ({ user, log }) => ({ items: await due(user, log) }));
  app.get('/definitions/:id/editions', async (request) => {
    const id = idOf(request);
    const readingOf = await readers(request, id);
    // Without files: the person may know of the edition, not open it.
    const items = (await editions.list(id)).map((one): EditionSummary => {
      const reading = readingOf(one.id);
      return reading === 'read' ? one : { ...one, files: [], closed: reading };
    });
    return { items };
  });
  app.get('/editions/:id', async (request): Promise<EditionRecord> => {
    const { definitionId, summary } = await editions.find(request.user, idOf(request), 'read');
    const readingOf = await readers(request, definitionId, summary.id);
    requireRead(readingOf(summary.id));
    return { ...summary, definitionId, ...(await editions.content(summary.id)) };
  });

  app.post(
    '/definitions/:id/editions',
    { bodyLimit: MAX_EXPORT_BYTES, config: { ownLimit: true } },
    (request, reply) =>
      inPlace(request, reply, async (place) => {
        const { username } = request.user;
        const definitionId = idOf(request);
        const present = await store.read(request.user, definitionId, 'own');
        // Chosen by the application, which asks again with the same one when the answer was lost.
        const { id = dependencies.newId() } = parse(freezeQuerySchema, request.query);
        const known = await editions.at(id);
        if (known) {
          if (known.definitionId !== definitionId) throw new ApiFailure('invalid');
          // The connection stays whole for the answer.
          await place.read();
          return known.summary;
        }
        const { definition, revision } = present;
        // Nothing says yet what may be shown of its layer, nor who may read it.
        const own = ownIn(definition);
        if (own) throw new ApiFailure('invalid', { path: own.path, reason: 'OWN_STATISTIC' });
        const judged = await allow(request, definition);
        const whole = await place.read();
        const { name, results, prints, summary: asked, document } = readRequest(whole);
        requirePresent(asked, present, judged, prints);
        requireBlocks(definition, results);
        await judgePrints(request, definition, prints, false);
        const sources = await layersOf(definition, request.log);
        if (!(await files.hasRoom(username, document.length))) throw new ApiFailure('storage-quota');

        const signal = limited(place.signal);
        const common = { owner: username, definition: definitionId, edition: id, job: null, expiresAt: null };
        const kept = files.open({ ...common, output: 'document', type: 'application/json' }, document.length);
        let pdf: ReturnType<typeof files.open> | null = null;
        try {
          await kept.add(document);
          const { file, size, warnings } = await render(
            askFor('pdf-accessible', piecesOf(whole, document)),
            signal,
          );
          pdf = files.open({ ...common, output: 'pdf-accessible', type: 'application/pdf' }, size);
          for await (const part of file) await pdf.add(part);
          signal.throwIfAborted();
          // Both files are there: nothing is left but the transaction that keeps them.
          await judgePrints(request, definition, prints);
          const summary = await editions.freeze(
            { id, definitionId, revision, name, author: username, definition, results, sources },
            kept,
            pdf,
          );
          tellOf(reply, warnings);
          reply.code(201);
          return summary;
        } finally {
          await kept.drop();
          await pdf?.drop();
        }
      }),
  );

  app.post(
    '/editions/:id/files',
    { bodyLimit: MAX_FILE_REQUEST, config: { ownLimit: true } },
    (request, reply) =>
      inPlace(request, reply, async (place) => {
        const { username } = request.user;
        const { definitionId, summary } = await editions.find(request.user, idOf(request));
        const { output } = parse(editionFileRequestSchema, outline(await place.read(MAX_FILE_REQUEST)));
        const known = summary.files.find((file) => file.output === output);
        if (known) return known;
        // The rules of today, for what was frozen before them: a new file shows its maps once more.
        const { definition } = await editions.content(summary.id);
        await allow(request, definition);
        const type = types[output];
        const source = summary.files.find((file) => file.output === 'document');
        if (!source) throw new ApiFailure('unavailable', { reason: 'FILE_LOST' });

        const signal = limited(place.signal);
        const { file, size, warnings } = await render(askFor(output, files.pieces(source.id)), signal);
        const made = files.open(
          {
            ...{ owner: username, definition: definitionId, edition: summary.id, job: null, output, type },
            expiresAt: null,
          },
          size,
        );
        try {
          for await (const part of file) await made.add(part);
          signal.throwIfAborted();
          await judgePrints(request, definition, null);
          const trace = { definitionId, revision: summary.revision, author: username, output };
          const added = await editions.addFile(made, trace);
          tellOf(reply, warnings);
          reply.code(201);
          return added;
        } finally {
          await made.drop();
        }
      }),
  );
}
