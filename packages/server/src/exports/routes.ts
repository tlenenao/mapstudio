import { createHash } from 'node:crypto';
import { type ExportOutput, exportRequestSchema, MAX_EXPORT_BYTES } from '@mapstudio/core';
import type { FastifyInstance } from 'fastify';
import type { Dependencies } from '../app.ts';
import { idOf } from '../definitions/routes.ts';
import type { createStore } from '../definitions/store.ts';
import { ApiFailure, parse } from '../failure.ts';

const EXPORTS_PER_DAY = 30;
// The memory of the service holds no more: scripts/pdf-checks/run.mjs measures it.
const EXPORTS_AT_ONCE = 2;
// The renderer gives itself 60 seconds for an A3 page. It answers before this.
const TIMEOUT_MS = 75_000;
// Far above a document of 50,000 values, commas of its texts and drawings included.
const MAX_MARKS = 1_000_000;

// Those that the renderer can make.
const TYPES: Partial<Record<ExportOutput, string>> = {
  pdf: 'application/pdf',
  png: 'image/png',
  svg: 'image/svg+xml',
};

/** Refuses what would fill the memory once read: 40 MB can hold 13 million empty objects. */
function read(body: unknown) {
  if (!Buffer.isBuffer(body)) throw new ApiFailure('invalid');
  let marks = 0;
  for (let i = 0; i < body.length; i++) {
    const byte = body[i];
    // , [ {
    if (byte === 0x2c || byte === 0x5b || byte === 0x7b) marks++;
  }
  if (marks > MAX_MARKS) throw new ApiFailure('invalid');
  let input: unknown;
  try {
    input = JSON.parse(body.toString());
  } catch {
    // Its message repeats the text.
    throw new ApiFailure('invalid');
  }
  const { output, document } = parse(exportRequestSchema, input);
  // Not the document: it can be as large as the body, and the work that follows is long.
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

    async function render(body: Buffer, left: AbortSignal): Promise<Buffer> {
      const response = await fetch(new URL('/render', config.renderUrl), {
        method: 'POST',
        // Nothing of the request of the person but its body.
        headers: { 'content-type': 'application/json' },
        // A stream: `fetch` would copy the 40 MB.
        body: new ReadableStream({
          start(stream) {
            stream.enqueue(body);
            stream.close();
          },
        }),
        duplex: 'half',
        redirect: 'error',
        signal: AbortSignal.any([left, AbortSignal.timeout(TIMEOUT_MS)]),
      } as RequestInit);
      if (!response.ok) {
        await response.body?.cancel();
        throw new ApiFailure('unavailable', { reason: `RENDER_HTTP_${response.status}` });
      }
      return Buffer.from(await response.arrayBuffer());
    }

    // As received: the renderer reads the very same bytes, and nothing is written again.
    app.removeContentTypeParser('application/json');
    app.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer' },
      async (_request: unknown, body: Buffer) => body,
    );
    app.post(
      '/definitions/:id/exports',
      {
        bodyLimit: MAX_EXPORT_BYTES,
        config: { ownLimit: true },
        // Before the body is read.
        onRequest: async (request, { raw }) => {
          const { username } = request.user;
          // The client left while the Portal answered: no event will give the place back.
          if (raw.closed) return;
          if (running.length >= EXPORTS_AT_ONCE) throw new ApiFailure('unavailable', { reason: 'BUSY' });
          // Counted before the question to the database: one that ends meanwhile counts twice rather than never.
          const mine = running.filter((name) => name === username).length;
          running.push(username);
          raw.once('close', () => running.splice(running.indexOf(username), 1));
          await store.revisionOf(request.user, idOf(request));
          if (mine + (await countToday(username)) >= EXPORTS_PER_DAY) throw new ApiFailure('quota');
        },
      },
      async (request, reply) => {
        const { user } = request;
        const id = idOf(request);
        const { output, revision } = read(request.body);
        // A file never tells a revision that does not exist, nor does its trace.
        if (revision > (await store.revisionOf(user, id))) throw new ApiFailure('invalid');
        const type = TYPES[output];
        if (!type) throw new ApiFailure('unsupported');
        const left = new AbortController();
        const leave = () => left.abort(new ApiFailure('unavailable', { reason: 'CLIENT_LEFT' }));
        if (reply.raw.closed) leave();
        reply.raw.once('close', leave);
        const file = await render(request.body as Buffer, left.signal);
        left.signal.throwIfAborted();
        // Only now: an export refused, failed or cancelled does not count.
        await database
          .insertInto('exports')
          .values({
            ...{ id: newId(), definition_id: id, output, author: user.username, revision },
            ...{ sha256: createHash('sha256').update(file).digest('hex'), created_at: now() },
          })
          .execute();
        // Never opened in a tab of the application.
        return reply.type(type).header('Content-Disposition', 'attachment').send(file);
      },
    );
  };
