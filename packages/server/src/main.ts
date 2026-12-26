import { randomUUID } from 'node:crypto';
import { buildServer } from './app.ts';
import { startPurge } from './bin/purge.ts';
import { createCatalogue } from './catalogue/store.ts';
import { loadConfig, loadIndicators } from './config.ts';
import { openDatabase } from './database.ts';
import { reasonOf } from './failure.ts';
import { createGrants } from './jobs/grants.ts';
import { migrate } from './migrate.ts';

const TIMEOUT_MS = 2000;
const STOP_TIMEOUT_MS = 8000;

const config = loadConfig(process.env);
// Before listening: no request ever meets tables of another version. On failure the process stops, and Docker
// starts it again.
await migrate(config.databaseUrl, 'up');

const renderHealth = new URL('/health', config.renderUrl);
const { pool, database } = openDatabase(config.databaseUrl);

const now = () => new Date();
// On failure the process stops, as above.
const catalogue = createCatalogue({ database, now });
await catalogue.seed(() => loadIndicators(process.env));
if (config.deployment.charter) await catalogue.seedCharter(config.deployment.charter);

const { jobsKey: key, publicUrl } = config;
const grants = key && publicUrl ? createGrants({ ...config, database, fetch, now, key, publicUrl }) : null;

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
    database,
    config,
    fetch,
    now,
    newId: randomUUID,
    ...(grants && { grants }),
  },
  {},
);
// Without a listener, an idle connection cut by PostgreSQL would stop the process.
pool.on('error', (error) => {
  app.log.warn({ reason: reasonOf(error) }, 'idle database connection lost');
});

// Works on its own, beside the requests.
const background = [startPurge({ database, now, log: app.log })];

process.once('SIGTERM', async () => {
  // Docker kills the container after 10 s. The pool waits for PostgreSQL to close idle connections, for ever if it is frozen.
  setTimeout(() => process.exit(1), STOP_TIMEOUT_MS).unref();
  for (const work of background) work.stop();
  await app.close();
  // Not `database.destroy()`, which leaves the pool open when no request has used the database yet.
  await pool.end();
});
await app.listen({ host: '0.0.0.0', port: config.port });
