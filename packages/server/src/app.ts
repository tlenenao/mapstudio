import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';

type Check = () => Promise<void>;

const TIMEOUT_MS = 2000;

async function withTimeout(check: Check): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(Object.assign(new Error('Dependency check timed out'), { code: 'TIMEOUT' })),
      TIMEOUT_MS,
    );
  });
  try {
    await Promise.race([check(), expired]);
  } finally {
    clearTimeout(timer);
  }
}

// Messages and properties of driver errors can hold a connection string: only a code or a class name is kept.
function reasonOf(error: unknown): string {
  const { code, name, cause } = error as { code?: string; name?: string; cause?: { code?: string } };
  return code ?? cause?.code ?? name ?? 'unknown';
}

export function buildServer(
  dependencies: { ping: Check; render: Check },
  logger: FastifyServerOptions['logger'] = false,
): FastifyInstance {
  const app = Fastify({ logger });
  app.get('/health', { logLevel: 'warn' }, async (request, reply) => {
    const stateOf = async (dependency: string, check: Check) => {
      try {
        await withTimeout(check);
        return 'ok';
      } catch (error) {
        request.log.warn({ dependency, reason: reasonOf(error) }, 'dependency down');
        return 'down';
      }
    };
    const [database, render] = await Promise.all([
      stateOf('database', dependencies.ping),
      stateOf('render', dependencies.render),
    ]);
    const status = database === 'ok' && render === 'ok' ? 'ok' : 'down';
    return reply.code(status === 'ok' ? 200 : 503).send({ status, database, render });
  });
  return app;
}
