import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { Browsers } from './browsers.ts';

const TIMEOUT_MS = 2000;
// Each check prints. A good answer serves for this time, so that callers cannot keep Chromium busy.
const REUSE_MS = 3000;

export function buildRender(
  { probe }: Pick<Browsers, 'probe'>,
  logger: FastifyServerOptions['logger'] = false,
): FastifyInstance {
  const app = Fastify({ logger });

  async function check(): Promise<boolean> {
    try {
      if (await probe()) return true;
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
  return app;
}
