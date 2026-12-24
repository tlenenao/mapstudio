import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';

export function buildRender(
  { print }: { print: () => Promise<Uint8Array> },
  logger: FastifyServerOptions['logger'] = false,
): FastifyInstance {
  const app = Fastify({ logger });
  let printing: Promise<Uint8Array> | undefined;
  app.get('/health', { logLevel: 'warn' }, async (request, reply) => {
    try {
      // Concurrent checks share one print, so that callers cannot pile up pages.
      printing ??= print().finally(() => {
        printing = undefined;
      });
      const pdf = await printing;
      if (Buffer.from(pdf.subarray(0, 5)).toString('latin1') === '%PDF-') return { status: 'ok' };
      request.log.warn('Chromium did not print a PDF');
    } catch (error) {
      request.log.warn({ err: error }, 'Chromium failed to print');
    }
    return reply.code(503).send({ status: 'down' });
  });
  return app;
}
