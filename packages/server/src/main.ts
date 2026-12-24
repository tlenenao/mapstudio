import pg from 'pg';
import { buildServer } from './app.ts';

const TIMEOUT_MS = 2000;
const STOP_TIMEOUT_MS = 8000;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

const renderHealth = new URL('/health', required('RENDER_URL'));
const pool = new pg.Pool({
  connectionString: required('DATABASE_URL'),
  connectionTimeoutMillis: TIMEOUT_MS,
  query_timeout: TIMEOUT_MS,
});

const app = buildServer(
  {
    ping: async () => {
      await pool.query('select 1');
    },
    render: async () => {
      const response = await fetch(renderHealth, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      await response.body?.cancel();
      if (!response.ok) throw new Error('Renderer unhealthy', { cause: { code: `HTTP_${response.status}` } });
    },
  },
  true,
);
// Without a listener, an idle connection cut by PostgreSQL would stop the process.
pool.on('error', (error: Error & { code?: string }) => {
  app.log.warn({ reason: error.code ?? error.name }, 'idle database connection lost');
});

process.once('SIGTERM', async () => {
  // Docker kills the container after 10 s. The pool waits for PostgreSQL to close idle connections, for ever if it is frozen.
  setTimeout(() => process.exit(1), STOP_TIMEOUT_MS).unref();
  await app.close();
  await pool.end();
});
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 21000) });
