import type { Readable } from 'node:stream';
import fastifyStatic from '@fastify/static';
import {
  composeRequestSchema,
  EXPORT_WARNINGS_HEADER,
  exportRequestSchema,
  MAX_EXPORT_BYTES,
  MAX_FILE_BYTES,
  securityHeaders,
} from '@mapstudio/core';
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import type { Browsers } from './browsers.ts';
import { composePage } from './compose.ts';
import { exportFile, exportPrinterFile } from './export.ts';
import { failure, tooLarge } from './failure.ts';
import { readFonts } from './files.ts';
import { joinFiles, readParts } from './join.ts';
import { TOO_LONG } from './printer/black.ts';
import { documentToSvg } from './svg.ts';

const TIMEOUT_MS = 2000;
// Each check prints. A good answer serves for this time, so that callers cannot keep Chromium busy.
const REUSE_MS = 3000;
// Of the request of a file. A page without a map is far below.
const HEAVY_BYTES = 10 * 1024 * 1024;

// Of the parts, end to end in the body: "1234,5678".
function lengthsOf(told: unknown, size: string | undefined): number[] {
  const lengths = typeof told === 'string' && /^\d+(,\d+)*$/.test(told) ? told.split(',').map(Number) : [];
  // `size` is what Node lets in, no more and no less.
  if (lengths.length === 0 || lengths.includes(0) || lengths.reduce((a, b) => a + b, 0) !== Number(size))
    throw failure(400, 'Not the lengths of the body');
  return lengths;
}
// A header holds neither an accent nor a line break: in base64url.
function titleOf(told: unknown): string {
  try {
    const bytes = Uint8Array.fromBase64(String(told), { alphabet: 'base64url' });
    const title = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (title.length > 0 && title.length <= 200) return title;
  } catch {
    // Neither base64url nor UTF-8.
  }
  throw failure(400, 'Not a title');
}
/** 499, as nginx: nobody reads it, and it is no failure of the renderer. */
function leavingOf(reply: FastifyReply): AbortSignal {
  const left = new AbortController();
  reply.raw.once('close', () => left.abort(failure(499, 'The client left')));
  return left.signal;
}

/**
 * `appDir`: the build of the application, whose page `/render` is opened by Chromium. `profile`: the ICC profile of the
 * PDF for a printer, in place of ours.
 */
export function buildRender(
  browsers: Browsers,
  appDir: string,
  logger: FastifyServerOptions['logger'] = false,
  profile?: string,
): FastifyInstance {
  const app = Fastify({ logger });
  const headers = securityHeaders([]);
  app.addHook('onRequest', async (_request, reply) => void reply.headers(headers));
  // The status is the whole answer: a message can hold the words of Playwright, of Ghostscript or of the document.
  app.setErrorHandler((error, request, reply) => {
    const { statusCode = 500, block, code } = error as { statusCode?: number; block?: string; code?: string };
    if (statusCode >= 500) request.log.error({ err: error }, 'request failed');
    // A map: our own words. Those of the parser, in `cause`, can hold a piece of the file.
    if (statusCode === 413) request.log.warn({ reason: (error as Error).message }, 'file refused');
    if (statusCode === 422) request.log.warn({ reason: (error as Error).message }, 'map refused');
    return reply
      .code(statusCode)
      .send({ statusCode, block, kind: code === TOO_LONG ? 'too-long' : undefined });
  });

  async function check(): Promise<boolean> {
    try {
      if (await browsers.probe()) return true;
      app.log.warn('Chromium did not print a PDF, or two exports in a row expired lately');
    } catch (error) {
      app.log.warn({ err: error }, 'Chromium failed to print');
    }
    return false;
  }

  let checking: Promise<boolean> | undefined;
  let goodUntil = 0;
  app.get('/health', { logLevel: 'warn' }, async (request, reply) => {
    if (performance.now() < goodUntil) return { status: 'ok' };
    // Concurrent checks share one probe, so that callers cannot pile up browsers.
    checking ??= check().finally(() => {
      checking = undefined;
    });
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<false>((resolve) => {
      timer = setTimeout(() => {
        request.log.warn('Chromium is still printing');
        resolve(false);
      }, TIMEOUT_MS);
    });
    const healthy = await Promise.race([checking, expired]);
    clearTimeout(timer);
    if (healthy) goodUntil = performance.now() + REUSE_MS;
    return reply.code(healthy ? 200 : 503).send({ status: healthy ? 'ok' : 'down' });
  });

  app.register(fastifyStatic, { root: appDir, wildcard: false, index: false });
  app.get('/render', async (_request, reply) => reply.sendFile('index.html'));
  let composing: { over: Promise<void>; work: Promise<unknown> } | null = null;
  let heavy = 0;
  // Two exports with 28 MB of maps, and a page of a job beside them, do not fit in the memory. A person comes first: the
  // page that is being composed ends, and no other begins.
  const heavyFirst = async ({ headers }: FastifyRequest, reply: FastifyReply) => {
    // Without its size, it may be anything.
    if (Number(headers['content-length'] ?? Number.POSITIVE_INFINITY) < HEAVY_BYTES) return;
    heavy++;
    reply.raw.once('close', () => {
      heavy--;
    });
    await composing?.over;
  };
  // The service has checked the person, and says what the file is.
  app.post('/render', { bodyLimit: MAX_EXPORT_BYTES, onRequest: heavyFirst }, async (request, reply) => {
    const { success, data } = exportRequestSchema.safeParse(request.body);
    if (!success) throw failure(400, 'Not a document');
    const { output, document, block } = data;
    if (output === 'svg') return documentToSvg(document, await readFonts(), block);
    const left = leavingOf(reply);
    reply.type('application/octet-stream');
    const { pdf, warnings } =
      output === 'pdf-printer'
        ? await exportPrinterFile(browsers, document, left, profile)
        : { pdf: await exportFile(browsers, document, output, left), warnings: [] };
    if (pdf.length > MAX_FILE_BYTES) throw tooLarge();
    if (warnings.length > 0) reply.header(EXPORT_WARNINGS_HEADER, warnings.join());
    return pdf;
  });
  // A page with its figures, already masked, for a job that no browser accompanies.
  // One at a time, whatever its weight: two pages of 20 MB of contours fill the memory. Another is refused before its
  // body is read, so that those who wait hold nothing here. They ask again. The same while a heavy file is made.
  const alone = async (_request: unknown, reply: FastifyReply) => {
    if (composing || heavy > 0) throw failure(503, 'Another page fills the memory');
    const { promise, resolve } = Promise.withResolvers<void>();
    composing = { over: promise, work: Promise.resolve() };
    // Once the answer has left, or the client, and the browser is closed.
    reply.raw.once('close', () => {
      composing?.work
        .catch(() => {})
        .finally(() => {
          composing = null;
          resolve();
        });
    });
  };
  app.post('/compose', { bodyLimit: MAX_EXPORT_BYTES, onRequest: alone }, async (request, reply) => {
    // As a text from here on, and nothing else of it kept: read, the contours take several times that memory.
    const { success, data } = composeRequestSchema.safeParse(request.body);
    if (!success) throw failure(400, 'Not a page to compose');
    request.body = undefined;
    const work = composePage(browsers, JSON.stringify(data), leavingOf(reply));
    if (composing) composing.work = work;
    return work;
  });

  // The body as it comes: nothing of it is held before the checks, and a place.
  app.addContentTypeParser('application/octet-stream', (_request, body, done) => done(null, body));
  app.post<{ Body: Readable }>('/join', async ({ headers, body }, reply) => {
    const lengths = lengthsOf(headers['x-lengths'], headers['content-length']);
    const title = titleOf(headers['x-title']);
    const read = (signal: AbortSignal) => readParts(body, lengths, signal);
    const pdf = await joinFiles(browsers, lengths, read, title, leavingOf(reply));
    if (pdf.length > MAX_FILE_BYTES) throw tooLarge();
    reply.type('application/octet-stream');
    return pdf;
  });
  return app;
}
