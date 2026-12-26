import fastifyStatic from '@fastify/static';
import {
  composeRequestSchema,
  EXPORT_WARNINGS_HEADER,
  exportRequestSchema,
  MAX_EXPORT_BYTES,
  MAX_FILE_BYTES,
  securityHeaders,
} from '@mapstudio/core';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { Browsers } from './browsers.ts';
import { composePage } from './compose.ts';
import { exportFile, exportPrinterFile } from './export.ts';
import { failure, tooLarge } from './failure.ts';
import { readFonts } from './files.ts';
import { documentToSvg } from './svg.ts';

const TIMEOUT_MS = 2000;
// Each check prints. A good answer serves for this time, so that callers cannot keep Chromium busy.
const REUSE_MS = 3000;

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
    const { statusCode = 500, block } = error as { statusCode?: number; block?: string };
    if (statusCode >= 500) request.log.error({ err: error }, 'request failed');
    // A map: our own words. Those of the parser, in `cause`, can hold a piece of the file.
    if (statusCode === 413) request.log.warn({ reason: (error as Error).message }, 'file refused');
    if (statusCode === 422) request.log.warn({ reason: (error as Error).message }, 'map refused');
    return reply.code(statusCode).send({ statusCode, block });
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
  // The service has checked the person, and says what the file is.
  app.post('/render', { bodyLimit: MAX_EXPORT_BYTES }, async (request, reply) => {
    const { success, data } = exportRequestSchema.safeParse(request.body);
    if (!success) throw failure(400, 'Not a document');
    const { output, document, block } = data;
    if (output === 'svg') return documentToSvg(document, await readFonts(), block);
    const left = new AbortController();
    // 499, as nginx: nobody reads it, and it is no failure of the renderer.
    reply.raw.once('close', () => left.abort(failure(499, 'The client left')));
    reply.type('application/octet-stream');
    const { pdf, warnings } =
      output === 'pdf-printer'
        ? await exportPrinterFile(browsers, document, left.signal, profile)
        : { pdf: await exportFile(browsers, document, output, left.signal), warnings: [] };
    if (pdf.length > MAX_FILE_BYTES) throw tooLarge();
    if (warnings.length > 0) reply.header(EXPORT_WARNINGS_HEADER, warnings.join());
    return pdf;
  });
  // A page with its figures, already masked, for a job that no browser accompanies.
  app.post('/compose', { bodyLimit: MAX_EXPORT_BYTES }, async (request, reply) => {
    // As a text from here on, and nothing else of it kept: read, the contours take several times that memory.
    const { success, data } = composeRequestSchema.safeParse(request.body);
    if (!success) throw failure(400, 'Not a page to compose');
    request.body = undefined;
    const left = new AbortController();
    reply.raw.once('close', () => left.abort(failure(499, 'The client left')));
    return composePage(browsers, JSON.stringify(data), left.signal);
  });
  return app;
}
