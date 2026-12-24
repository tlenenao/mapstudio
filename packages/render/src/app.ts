import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';

const TIMEOUT_MS = 2000;

export function buildRender(
  { print }: { print: () => Promise<Uint8Array> },
  logger: FastifyServerOptions['logger'] = false,
): FastifyInstance {
  const app = Fastify({ logger });

  async function printsPdf(): Promise<boolean> {
    try {
      const pdf = await print();
      if (Buffer.from(pdf.subarray(0, 5)).toString('latin1') === '%PDF-') return true;
      app.log.warn('Chromium did not print a PDF');
    } catch (error) {
      app.log.warn({ err: error }, 'Chromium failed to print');
    }
    return false;
  }

  let printing: Promise<boolean> | undefined;
  app.get('/health', { logLevel: 'warn' }, async (request, reply) => {
    // Concurrent checks share one print, so that callers cannot pile up pages.
    printing ??= printsPdf().finally(() => {
      printing = undefined;
    });
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<false>((resolve) => {
      timer = setTimeout(() => {
        request.log.warn('Chromium is still printing');
        resolve(false);
      }, TIMEOUT_MS);
    });
    const healthy = await Promise.race([printing, expired]);
    clearTimeout(timer);
    return reply.code(healthy ? 200 : 503).send({ status: healthy ? 'ok' : 'down' });
  });
  return app;
}
