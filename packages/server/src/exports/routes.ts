import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import {
  EXPORT_WARNINGS_HEADER,
  type ExportOutput,
  exportRequestSchema,
  exportWarningsOf,
  idSchema,
  MAX_EXPORT_BYTES,
  MAX_FILE_BYTES,
} from '@mapstudio/core';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import type { Dependencies } from '../app.ts';
import { audit } from '../audit.ts';
import type { Database } from '../database.ts';
import { idOf } from '../definitions/routes.ts';
import type { createStore } from '../definitions/store.ts';
import { editionRoutes } from '../editions/routes.ts';
import { ApiFailure, parse, reasonOf } from '../failure.ts';
import { createFiles, type OpenFile } from '../files/store.ts';
import { outline, readOnce } from './body.ts';

const EXPORTS_PER_DAY = 30;
// The memory of the service holds no more: scripts/pdf-checks/run.mjs measures it.
const EXPORTS_AT_ONCE = 2;
// The renderer gives itself 60 seconds for an A3 page. It answers before this.
const TIMEOUT_MS = 75_000;
// To take the file. A proxy takes it at once; without a limit, one person would keep both places.
const TAKING_MS = 60_000;
const KEPT_MS = 90 * 24 * 3_600_000;
const TYPES: Record<ExportOutput, string> = {
  pdf: 'application/pdf',
  'pdf-accessible': 'application/pdf',
  'pdf-printer': 'application/pdf',
  png: 'image/png',
  svg: 'image/svg+xml',
};

function read(body: unknown) {
  if (!Buffer.isBuffer(body)) throw new ApiFailure('invalid');
  const { output, document } = parse(exportRequestSchema, outline(body));
  // Not the document: the work that follows is long.
  return { output, revision: document.metadata.revision };
}

export const exportRoutes =
  (
    store: ReturnType<typeof createStore>,
    { database, config, fetch, now, newId }: Dependencies,
  ): ((app: FastifyInstance) => Promise<void>) =>
  async (app) => {
    const dayOf = new Intl.DateTimeFormat('en', { timeZone: config.timeZone, dateStyle: 'short' });
    // The person of each export in progress. In memory: one process only (ADR-30).
    const running: string[] = [];
    const files = createFiles({ database, now, newId });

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
    async function render(request: { body: unknown }, signal: AbortSignal) {
      const response = await fetch(new URL('/render', config.renderUrl), {
        method: 'POST',
        // Nothing of the request of the person but its body.
        headers: { 'content-type': 'application/json' },
        // A stream: `fetch` would copy the 40 MB. Nothing else keeps them once they are sent.
        body: new ReadableStream({
          start(stream) {
            for (const part of [request.body].flat()) stream.enqueue(part);
            stream.close();
            request.body = null;
          },
        }),
        duplex: 'half',
        redirect: 'error',
        signal,
      } as RequestInit);
      const { ok, status, headers, body } = response;
      // `fetch` fails when the file has another size.
      const size = Number(headers.get('content-length'));
      if (ok && body && size > 0 && size <= MAX_FILE_BYTES)
        return { body, size, warnings: exportWarningsOf(headers.get(EXPORT_WARNINGS_HEADER)) };
      if (status === 422) {
        // Of its answer, only an identifier: its words may come from the file.
        const answer =
          size > 0 && size <= 1000 ? await response.json().catch(() => null) : await body?.cancel();
        const block = idSchema.safeParse(answer?.block);
        throw new ApiFailure('map-refused', block.success ? { block: block.data } : {});
      }
      await body?.cancel();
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
        await keep(hash.digest('hex'));
      } catch (error) {
        // Fastify writes it in the log.
        throw new ApiFailure('unavailable', { reason: reasonOf(error) });
      } finally {
        // Also when the person leaves. Nothing, once it is kept.
        await copy?.drop();
      }
      yield last;
    }

    // As received: the renderer reads the very same bytes, and nothing is written again.
    // The parser of plain text too: it takes several times the size of the body.
    app.removeAllContentTypeParsers();
    app.addContentTypeParser('application/json', (request: FastifyRequest, stream: IncomingMessage) =>
      readOnce(stream, request.headers['content-length'], MAX_EXPORT_BYTES),
    );
    // Before the body is read. `check`: that the person may ask for this.
    const takePlace =
      (check: (request: FastifyRequest) => Promise<unknown>) =>
      async (request: FastifyRequest, { raw }: FastifyReply): Promise<void> => {
        const { username } = request.user;
        // The client left while the Portal answered: no event will give the place back.
        if (raw.closed) return;
        // One for each person: the other place is for someone else, and the count of the day needs no more.
        if (running.length >= EXPORTS_AT_ONCE || running.includes(username)) throw new ApiFailure('busy');
        running.push(username);
        raw.once('close', () => running.splice(running.indexOf(username), 1));
        await check(request);
        if ((await countToday(username)) >= EXPORTS_PER_DAY) throw new ApiFailure('export-quota');
      };
    editionRoutes(app, store, { database, config, now, newId }, { files, takePlace, render, types: TYPES });
    app.post(
      '/definitions/:id/exports',
      {
        bodyLimit: MAX_EXPORT_BYTES,
        config: { ownLimit: true },
        onRequest: takePlace((request) => store.revisionOf(request.user, idOf(request))),
      },
      async (request, reply) => {
        const { user } = request;
        const id = idOf(request);
        const { output, revision } = read(request.body);
        // A file never tells a revision that does not exist, nor does its trace.
        if (revision > (await store.revisionOf(user, id))) throw new ApiFailure('invalid');
        const { raw } = reply;
        const stop = new AbortController();
        const stopFor = (reason: string) => stop.abort(new ApiFailure('unavailable', { reason }));
        let timer = setTimeout(() => stopFor('RENDER_SILENT'), TIMEOUT_MS);
        const leave = () => {
          clearTimeout(timer);
          stopFor('CLIENT_LEFT');
        };
        if (raw.closed) leave();
        raw.once('close', leave);
        const { body, size, warnings } = await render(request, stop.signal);
        clearTimeout(timer);
        timer = setTimeout(() => {
          // The answer has started: nothing else tells why it stops.
          request.log.error({ reason: 'FILE_NOT_TAKEN' }, 'request failed');
          raw.destroy();
        }, TAKING_MS);
        // The person has the file even when its copy cannot be kept.
        const copy = (await files.hasRoom(user.username, size).catch(() => false))
          ? files.open(
              {
                ...{
                  owner: user.username,
                  definition: id,
                  edition: null,
                  job: null,
                  output,
                  type: TYPES[output],
                },
                expiresAt: new Date(now().getTime() + KEPT_MS),
              },
              size,
            )
          : null;
        const file = passOn(body, copy, async (sha256) => {
          const trace = async (trx: Kysely<Database>, file_id: string | null) => {
            stop.signal.throwIfAborted();
            const at = now();
            // Only now: an export refused, failed or cancelled does not count.
            // Except one that is cut while a slow database writes this line: it counts, though nobody has the file.
            await trx
              .insertInto('exports')
              .values({
                ...{ id: newId(), definition_id: id, output, author: user.username, revision },
                ...{ sha256, created_at: at, file_id },
              })
              .execute();
            const detail = { output, revision };
            await audit(trx, { at, actor: user.username, action: 'export', target: id, detail });
          };
          try {
            if (!copy) throw new ApiFailure('storage-quota');
            await database.transaction().execute(async (trx) => {
              await copy.finish(trx);
              await trace(trx, copy.id);
            });
          } catch (error) {
            request.log.warn({ reason: reasonOf(error) }, 'export not kept');
            await database.transaction().execute((trx) => trace(trx, null));
          }
        });
        if (warnings.length > 0) reply.header(EXPORT_WARNINGS_HEADER, warnings.join());
        // The address of the copy, once the file is received. Absent: there is no room for one.
        if (copy) reply.header('X-Kept-File', copy.id);
        return (
          reply
            .type(TYPES[output])
            .header('Content-Length', size)
            // Never opened in a tab of the application.
            .header('Content-Disposition', 'attachment')
            .send(Readable.from(file))
        );
      },
    );
  };
