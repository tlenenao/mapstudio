import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import {
  type ApiErrorCode,
  EXPORT_WARNINGS_HEADER,
  type ExportOutput,
  exportRequestSchema,
  exportWarningsOf,
  idSchema,
  MAX_EXPORT_BYTES,
  MAX_FILE_BYTES,
} from '@mapstudio/core';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Dependencies } from '../app.ts';
import { idOf } from '../definitions/routes.ts';
import type { createStore } from '../definitions/store.ts';
import { ApiFailure, parse, reasonOf } from '../failure.ts';
import type { Judge } from '../maps/judge.ts';
import type { Counters } from '../ops/counters.ts';
import type { QuotaStore } from '../quotas/store.ts';
import { outline, piecesOf, readOnce, release } from './body.ts';

// The memory of the service holds no more: scripts/pdf-checks/run.mjs measures it.
const EXPORTS_AT_ONCE = 2;
// The renderer gives itself 60 seconds for an A3 page. It answers before this.
const TIMEOUT_MS = 75_000;
// To take the file. A proxy takes it at once; without a limit, one person would keep both places.
const TAKING_MS = 60_000;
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

function read(body: Buffer) {
  const { output, document } = parse(exportRequestSchema, outline(body));
  // Not the document: the work that follows is long.
  const drawnMaps = document.pages.flatMap(({ blocks }) =>
    blocks.flatMap(({ id, content }) => (content.kind === 'map' ? [id] : [])),
  );
  return { output, revision: document.metadata.revision, drawnMaps };
}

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
    const dayOf = new Intl.DateTimeFormat('en', { timeZone: config.timeZone, dateStyle: 'short' });
    // An error in the middle of a file may also reach the hook: once is enough.
    const counted = new WeakSet<object>();
    function failed(error: unknown): void {
      const failure = error instanceof ApiFailure ? error : new ApiFailure('unavailable');
      if (NOT_FAILED.has(failure.code) || failure.reason === LEFT || counted.has(failure)) return;
      counted.add(failure);
      void counters.add(`export-failed-${failure.code}`);
    }
    app.addHook('onError', async (_, { raw }, error) => {
      // Of a body cut because the client left, the code says « invalid ».
      if (!raw.closed) failed(error);
    });

    async function countToday(username: string): Promise<number> {
      const at = now();
      const lately = await database
        .selectFrom('exports')
        .select('created_at')
        .where('author', '=', username)
        // The longest day, when the clocks go back.
        .where('created_at', '>', new Date(at.getTime() - 25 * 3_600_000))
        .execute();
      return lately.filter(({ created_at }) => dayOf.format(created_at) === dayOf.format(at)).length;
    }

    // The file as it comes: held here, two of them would not fit in the memory beside the requests.
    async function render(body: Buffer, signal: AbortSignal) {
      const response = await fetch(new URL('/render', config.renderUrl), {
        method: 'POST',
        // Nothing of the request of the person but its body.
        headers: { 'content-type': 'application/json' },
        body: piecesOf(body),
        duplex: 'half',
        redirect: 'error',
        signal,
      } as RequestInit);
      const { ok, status, headers, body: file } = response;
      // `fetch` fails when the file has another size.
      const size = Number(headers.get('content-length'));
      if (ok && file && size > 0 && size <= MAX_FILE_BYTES)
        return { file, size, warnings: exportWarningsOf(headers.get(EXPORT_WARNINGS_HEADER)) };
      if (status === 422) {
        // Of its answer, only an identifier: its words may come from the file.
        const answer =
          size > 0 && size <= 1000 ? await response.json().catch(() => null) : await file?.cancel();
        const block = idSchema.safeParse(answer?.block);
        throw new ApiFailure('map-refused', block.success ? { block: block.data } : {});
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
    async function* passOn(parts: AsyncIterable<Uint8Array>, keep: (sha256: string) => Promise<unknown>) {
      const hash = createHash('sha256');
      let last: Uint8Array | null = null;
      try {
        for await (const part of parts) {
          hash.update(part);
          if (last) yield last;
          last = part;
        }
        await keep(hash.digest('hex'));
      } catch (error) {
        // Fastify writes it in the log.
        const failure = new ApiFailure('unavailable', { reason: reasonOf(error) });
        failed(failure);
        throw failure;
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
    app.post(
      '/definitions/:id/exports',
      { bodyLimit: MAX_EXPORT_BYTES, config: { ownLimit: true } },
      async (request, reply) => {
        const start = now().getTime();
        const { user } = request;
        const { username } = user;
        const id = idOf(request);
        const { raw } = reply;
        // The client left while the Portal answered: no event will give the place back.
        if (raw.closed) throw new ApiFailure('unavailable', { reason: LEFT });
        // One for each person: the other place is for someone else, and the count of the day needs no more.
        if (running.length >= EXPORTS_AT_ONCE || running.includes(username)) throw new ApiFailure('busy');
        running.push(username);
        const stop = new AbortController();
        const stopFor = (reason: string) => stop.abort(new ApiFailure('unavailable', { reason }));
        let timer: NodeJS.Timeout | undefined;
        const closed = new Promise<void>((resolve) => {
          raw.once('close', () => {
            clearTimeout(timer);
            stopFor(LEFT);
            resolve();
          });
        });
        let body: Buffer | undefined;
        try {
          const present = await store.read(user, id);
          const quota = await quotas.of(username, 'exports');
          // Tomorrow would change nothing.
          if (quota === 0) throw new ApiFailure('forbidden');
          if ((await countToday(username)) >= quota) throw new ApiFailure('export-quota');
          const judged = await judge.forExport(request, present.definition);
          stop.signal.throwIfAborted();
          body = await readOnce(request.raw, request.headers['content-length'], MAX_EXPORT_BYTES);
          const { output, revision, drawnMaps } = read(body);
          // A file never tells a revision that does not exist, nor does its trace.
          if (revision > present.revision) throw new ApiFailure('invalid');
          // Not judged: the present one says nothing of it.
          if (revision < present.revision) throw new ApiFailure('conflict', { revision: present.revision });
          // Nobody could judge it.
          if (drawnMaps.some((one) => !judged.has(one))) throw new ApiFailure('invalid');
          timer = setTimeout(() => stopFor('RENDER_SILENT'), TIMEOUT_MS);
          const { file, size, warnings } = await render(body, stop.signal);
          clearTimeout(timer);
          timer = setTimeout(() => {
            // The answer has started: nothing else tells why it stops.
            request.log.error({ reason: 'FILE_NOT_TAKEN' }, 'request failed');
            raw.destroy();
          }, TAKING_MS);
          const parts = passOn(file, async (sha256) => {
            stop.signal.throwIfAborted();
            // Only now: an export refused, failed or cancelled does not count.
            // Except one that is cut while a slow database writes this line: it counts, though nobody has the file.
            await database
              .insertInto('exports')
              .values({
                ...{ id: newId(), definition_id: id, output, author: username, revision },
                ...{ sha256, created_at: now() },
              })
              .execute();
            // Nobody waits for it.
            void counters.add(`export-${output}`, now().getTime() - start);
          });
          if (warnings.length > 0) reply.header(EXPORT_WARNINGS_HEADER, warnings.join());
          return (
            reply
              .type(TYPES[output])
              .header('Content-Length', size)
              // Never opened in a tab of the application.
              .header('Content-Disposition', 'attachment')
              .send(Readable.from(parts))
          );
        } finally {
          release(body);
          // The only place where one is given back: neither the body nor the connection is there any more.
          void closed.then(() => running.splice(running.indexOf(username), 1));
        }
      },
    );
  };
