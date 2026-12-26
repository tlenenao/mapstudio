import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import {
  type ApiErrorCode,
  type ComputedDocument,
  type Definition,
  type DefinitionRecord,
  EXPORT_WARNINGS_HEADER,
  type ExportOutput,
  exportRequestSchema,
  exportWarningsOf,
  idSchema,
  MAX_EXPORT_BYTES,
  MAX_FILE_BYTES,
  type PrintTemplate,
} from '@mapstudio/core';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import type { Dependencies } from '../app.ts';
import { audit } from '../audit.ts';
import type { Config } from '../config.ts';
import type { Database } from '../database.ts';
import { idOf } from '../definitions/routes.ts';
import type { createStore } from '../definitions/store.ts';
import { editionRoutes } from '../editions/routes.ts';
import { ApiFailure, parse, reasonOf } from '../failure.ts';
import { createFiles, type OpenFile } from '../files/store.ts';
import type { Judge } from '../maps/judge.ts';
import type { Counters } from '../ops/counters.ts';
import type { QuotaStore } from '../quotas/store.ts';
import { askFor, memberOf, piecesOf, readOnce, release, withPrints } from './body.ts';

// The memory of the service holds no more: scripts/pdf-checks/run.mjs measures it.
const EXPORTS_AT_ONCE = 2;
// The renderer gives itself 60 seconds for an A3 page, or for a printer with maps. It answers before this.
const TIMEOUT_MS = 75_000;
// To take the file. A proxy takes it at once; without a limit, one person would keep both places.
const TAKING_MS = 60_000;
export const KEPT_MS = 90 * 24 * 3_600_000;
const LEFT = 'CLIENT_LEFT';
// Refused as they should be: nothing for the person who looks after the service.
const NOT_FAILED = new Set<ApiErrorCode>([
  'unauthenticated',
  'forbidden',
  'not-found',
  'conflict',
  'style-refused',
  'quota',
  'export-quota',
]);
const TYPES: Record<ExportOutput, string> = {
  pdf: 'application/pdf',
  'pdf-accessible': 'application/pdf',
  'pdf-printer': 'application/pdf',
  png: 'image/png',
  svg: 'image/svg+xml',
};

type Summary = { revision: number; drawnMaps: string[] };
/** Not the document: the work that follows is long. */
export const summaryOf = ({ metadata, pages }: Pick<ComputedDocument, 'metadata' | 'pages'>): Summary => ({
  revision: metadata.revision,
  drawnMaps: pages.flatMap(({ blocks }) =>
    blocks.flatMap(({ id, content }) => (content.kind === 'map' ? [id] : [])),
  ),
});
function read(body: Buffer) {
  const { asked, prints } = withPrints(body);
  const { output, document, block } = parse(exportRequestSchema, asked);
  return { output, block, prints, ...summaryOf(document) };
}

/** When the clocks go back. */
export const LONGEST_DAY_MS = 25 * 3_600_000;
export function countOn(day: Date, dates: readonly Date[], timeZone: string): number {
  const dayOf = new Intl.DateTimeFormat('en', { timeZone, dateStyle: 'short' });
  return dates.filter((date) => dayOf.format(date) === dayOf.format(day)).length;
}
// In the audit, where each file has one line, written with it: the trace goes with its infographic, not this.
export async function exportsToday(
  username: string,
  { database, config, now }: Pick<Dependencies, 'database' | 'now'> & { config: Pick<Config, 'timeZone'> },
): Promise<number> {
  const at = now();
  const lately = await database
    .selectFrom('audit')
    .select('at')
    .where('actor', '=', username)
    .where('action', 'in', ['export', 'edition'])
    .where('at', '>', new Date(at.getTime() - LONGEST_DAY_MS))
    .execute();
  return countOn(
    at,
    lately.map((line) => line.at),
    config.timeZone,
  );
}

export type Place = {
  /** Aborted when the client leaves, or by `stop`. */
  signal: AbortSignal;
  stop: (reason: string) => void;
  /** Reads the body, once what does not need it is checked. */
  read: (limit?: number) => Promise<Buffer>;
};

export const exportRoutes =
  (
    store: ReturnType<typeof createStore>,
    judge: Judge,
    { database, config, fetch, now, newId }: Dependencies,
    counters: Counters,
    running: string[],
    quotas: QuotaStore,
  ): ((app: FastifyInstance) => Promise<void>) =>
  async (app) => {
    // An error in the middle of a file may also reach the hook: once is enough.
    const counted = new WeakSet<object>();
    function failed(error: unknown): void {
      const failure = error instanceof ApiFailure ? error : new ApiFailure('unavailable');
      if (NOT_FAILED.has(failure.code) || failure.reason === LEFT || counted.has(failure)) return;
      counted.add(failure);
      void counters.add(`export-failed-${failure.code}`);
    }
    const files = createFiles({ database, now, newId });

    // The file as it comes: held here, two of them would not fit in the memory beside the requests.
    async function render(body: AsyncIterable<Uint8Array>, signal: AbortSignal) {
      const response = await fetch(new URL('/render', config.renderUrl), {
        method: 'POST',
        // Nothing of the request of the person but its body.
        headers: { 'content-type': 'application/json' },
        // Node takes any sequence of bytes, which the types of browsers do not know.
        body: body as unknown as BodyInit,
        duplex: 'half',
        redirect: 'error',
        signal,
      } as RequestInit);
      const { ok, status, headers, body: file } = response;
      // `fetch` fails when the file has another size.
      const size = Number(headers.get('content-length'));
      if (ok && file && size > 0 && size <= MAX_FILE_BYTES)
        // Read from now on: `fetch` empties the body, without an error, of an answer that nobody holds any more.
        return { file: file.values(), size, warnings: exportWarningsOf(headers.get(EXPORT_WARNINGS_HEADER)) };
      if (status === 422) {
        // Of its answer, only an identifier and one reason that we know: its words may come from the file.
        const answer =
          size > 0 && size <= 1000 ? await response.json().catch(() => null) : await file?.cancel();
        const block = idSchema.safeParse(answer?.block);
        throw new ApiFailure('map-refused', {
          ...(block.success && { block: block.data }),
          ...(answer?.kind === 'too-long' && { kind: 'too-long' }),
        });
      }
      await file?.cancel();
      // The same page would weigh as much the next time.
      if (status === 413 || (ok && size > MAX_FILE_BYTES)) throw new ApiFailure('too-large');
      // In a file, which only the renderer reads.
      if (status === 400) throw new ApiFailure('invalid');
      if (status === 503) throw new ApiFailure('busy', { reason: 'RENDER_BUSY' });
      if (status === 504) throw new ApiFailure('export-timeout');
      throw new ApiFailure('unavailable', { reason: ok ? 'RENDER_SIZE' : `RENDER_HTTP_${status}` });
    }
    /** All the parts, the last one after `keep`: nobody has a whole file that left no trace. */
    async function* passOn(
      parts: AsyncIterable<Uint8Array>,
      copy: OpenFile | null,
      keep: (sha256: string) => Promise<unknown>,
    ) {
      const hash = createHash('sha256');
      let last: Uint8Array | null = null;
      try {
        for await (const part of parts) {
          hash.update(part);
          await copy?.add(part);
          if (last) yield last;
          last = part;
        }
        // Before the trace: nobody gets this one.
        if (!last) throw new ApiFailure('unavailable', { reason: 'FILE_EMPTY' });
        await keep(hash.digest('hex'));
      } catch (error) {
        // Fastify writes it in the log.
        const failure = new ApiFailure('unavailable', { reason: reasonOf(error) });
        failed(failure);
        throw failure;
      } finally {
        // Also when the person leaves. Nothing, once it is kept.
        await copy?.drop();
      }
      yield last;
    }

    // As received: the renderer reads the very same bytes, and nothing is written again.
    // The parser of plain text too: it takes several times the size of the body.
    app.removeAllContentTypeParsers();
    // Read below, once the maps are judged: until then, 6 MB of it at most wait in the system.
    app.addContentTypeParser(
      'application/json',
      async (_: FastifyRequest, stream: IncomingMessage) => stream,
    );
    /**
     * Everything that calls the renderer goes through here: a place for the person, given back at the end. `work` gives
     * what to send, never `reply`: to wait for it is to wait for the client.
     */
    async function inPlace<T>(
      request: FastifyRequest,
      { raw }: FastifyReply,
      work: (place: Place) => Promise<T>,
    ): Promise<T> {
      const { username } = request.user;
      // The client left while the Portal answered: no event will give the place back.
      if (raw.closed) throw new ApiFailure('unavailable', { reason: LEFT });
      // One for each person: the other place is for someone else, and the count of the day needs no more.
      if (running.length >= EXPORTS_AT_ONCE || running.includes(username)) throw new ApiFailure('busy');
      running.push(username);
      const stopping = new AbortController();
      const { signal } = stopping;
      const stop = (reason: string) => stopping.abort(new ApiFailure('unavailable', { reason }));
      const closed = new Promise<void>((resolve) => {
        raw.once('close', () => {
          stop(LEFT);
          resolve();
        });
      });
      let body: Buffer | undefined;
      const readBody = async (limit = MAX_EXPORT_BYTES) => {
        signal.throwIfAborted();
        body = await readOnce(request.raw, request.headers['content-length'], limit);
        return body;
      };
      try {
        return await work({ signal, stop, read: readBody });
      } finally {
        release(body);
        // The only place where one is given back: neither the body nor the connection is there any more.
        void closed.then(() => running.splice(running.indexOf(username), 1));
      }
    }
    /** The quota of the day, then the maps, before anything is drawn. Gives the blocks that it judged. */
    async function allow(request: FastifyRequest, definition: Definition): Promise<Set<string>> {
      const { username } = request.user;
      const quota = await quotas.of(username, 'exports');
      // Tomorrow would change nothing.
      if (quota === 0) throw new ApiFailure('forbidden');
      if ((await exportsToday(username, { database, config, now })) >= quota)
        throw new ApiFailure('export-quota');
      return judge.forExport(request, definition);
    }
    /**
     * What the maps were printed from, by a print service that the browser asked itself. Nothing proves that the file
     * comes from it: see ADR-60, a token never leaves the browser for an export. `isAgain`: a threshold may have been
     * published meanwhile, and nothing else is read again.
     */
    async function judgePrints(
      request: FastifyRequest,
      definition: Definition,
      prints: readonly PrintTemplate[] | null,
      isAgain = true,
    ): Promise<void> {
      if (isAgain || prints) await judge.forExport(request, definition, prints ?? [], { isAgain: true });
    }
    /** Only the present revision is judged, and only the maps that it holds, each with what it was printed from. */
    function requirePresent(
      { revision, drawnMaps }: Summary,
      present: DefinitionRecord,
      judged: Set<string>,
      prints: readonly PrintTemplate[] | null,
    ) {
      // A file never tells a revision that does not exist, nor does its trace.
      if (revision > present.revision) throw new ApiFailure('invalid');
      // Not judged: the present one says nothing of it.
      if (revision < present.revision) throw new ApiFailure('conflict', { revision: present.revision });
      // Nobody could judge it.
      const told = new Set(prints?.map(({ block }) => block));
      if (drawnMaps.some((one) => !judged.has(one) || !told.has(one))) throw new ApiFailure('invalid');
    }
    editionRoutes(
      app,
      store,
      { database, config, now, newId },
      { files, inPlace, allow, judgePrints, requirePresent, render, types: TYPES },
    );
    app.post(
      '/definitions/:id/exports',
      {
        ...{ bodyLimit: MAX_EXPORT_BYTES, config: { ownLimit: true } },
        // Not on the whole plugin: an edition that fails is not an export.
        onError: async (_, { raw }, error) => {
          // Of a body cut because the client left, the code says « invalid ».
          if (!raw.closed) failed(error);
        },
      },
      (request, reply) =>
        inPlace(request, reply, async (place) => {
          const start = now().getTime();
          const { user } = request;
          const { username } = user;
          const id = idOf(request);
          const { raw } = reply;
          const present = await store.read(user, id);
          const judged = await allow(request, present.definition);
          const body = await place.read();
          const { output, block, prints, ...summary } = read(body);
          const { revision } = summary;
          requirePresent(summary, present, judged, prints);
          await judgePrints(request, present.definition, prints, false);
          let timer = setTimeout(() => place.stop('RENDER_SILENT'), TIMEOUT_MS);
          raw.once('close', () => clearTimeout(timer));
          const { file, size, warnings } = await render(
            // As it came, or without what the renderer does not read.
            prints ? askFor(output, piecesOf(body, memberOf(body, 'document')), block) : piecesOf(body),
            place.signal,
          );
          clearTimeout(timer);
          place.signal.throwIfAborted();
          // The file is made, and nobody has any of it yet. What is left is the time that it takes to be sent.
          try {
            await judgePrints(request, present.definition, prints);
          } catch (error) {
            await file.return?.();
            throw error;
          }
          timer = setTimeout(() => {
            // The answer has started: nothing else tells why it stops.
            request.log.error({ reason: 'FILE_NOT_TAKEN' }, 'request failed');
            raw.destroy();
          }, TAKING_MS);
          // The person has the file even when its copy cannot be kept.
          // One who only reads could not ask for it: see files/routes.ts.
          const isOwner = present.access === 'own';
          const copy =
            isOwner && (await files.hasRoom(username, size).catch(() => false))
              ? files.open(
                  {
                    ...{ owner: username, definition: id, edition: null, job: null },
                    ...{ output, type: TYPES[output] },
                    expiresAt: new Date(now().getTime() + KEPT_MS),
                  },
                  size,
                )
              : null;
          const parts = passOn(file, copy, async (sha256) => {
            const trace = async (trx: Kysely<Database>, file_id: string | null) => {
              place.signal.throwIfAborted();
              const at = now();
              // Only now: an export refused, failed or cancelled does not count.
              // Except one that is cut while a slow database writes this line: it counts, though nobody has the file.
              await trx
                .insertInto('exports')
                .values({
                  ...{ id: newId(), definition_id: id, output, author: username, revision },
                  ...{ sha256, created_at: at, file_id },
                })
                .execute();
              const detail = { output, revision };
              await audit(trx, { at, actor: username, action: 'export', target: id, detail });
            };
            try {
              if (isOwner && !copy) throw new ApiFailure('storage-quota');
              await database.transaction().execute(async (trx) => {
                await copy?.finish(trx);
                await trace(trx, copy?.id ?? null);
              });
            } catch (error) {
              request.log.warn({ reason: reasonOf(error) }, 'export not kept');
              await database.transaction().execute((trx) => trace(trx, null));
            }
            // Nobody waits for it.
            void counters.add(`export-${output}`, now().getTime() - start);
          });
          if (warnings.length > 0) reply.header(EXPORT_WARNINGS_HEADER, warnings.join());
          // The address of the copy, once the file is received. Absent: there is no room for one.
          if (copy) reply.header('X-Kept-File', copy.id);
          reply
            .type(TYPES[output])
            .header('Content-Length', size)
            // Never opened in a tab of the application.
            .header('Content-Disposition', 'attachment');
          return Readable.from(parts);
        }),
    );
  };
