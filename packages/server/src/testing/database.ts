import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe } from 'vitest';
import { openDatabase } from '../database.ts';

const url = process.env.TEST_DATABASE_URL;
if (!url) {
  if (process.env.CI) throw new Error('TEST_DATABASE_URL is required: the tests of the database must run');
  console.warn('TEST_DATABASE_URL is missing: the tests of the database are SKIPPED');
}

export const describeWithDatabase = describe.skipIf(!url);

export async function asAdmin(run: (client: pg.Client) => Promise<unknown>): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await run(client);
  } finally {
    await client.end();
  }
}

// One database for each file, not one schema: Kysely looks for its own tables in every schema, and would
// find those of another test.
export function useDatabase(migrated = true) {
  const name = `mapstudio_test_${randomUUID().replaceAll('-', '')}`;
  const address = new URL(url ?? 'postgres://skipped');
  address.pathname = name;
  const pools: ReturnType<typeof openDatabase>[] = [];
  const context = {
    name,
    url: address.href,
    open(options?: pg.PoolConfig, to = address.href) {
      const opened = openDatabase(to, options);
      opened.pool.on('error', () => {});
      pools.push(opened);
      return opened;
    },
    // Cuts every connection of the service, with the error that a restart of PostgreSQL gives.
    cut: () =>
      asAdmin((client) =>
        client.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = $1', [name]),
      ),
    // Connections of the service that hold a transaction.
    async transactions(): Promise<number> {
      let count = 0;
      await asAdmin(async (client) => {
        const { rows } = await client.query(
          "select count(*)::int as count from pg_stat_activity where datname = $1 and state <> 'idle'",
          [name],
        );
        count = rows[0].count;
      });
      return count;
    },
  };
  beforeAll(async () => {
    await asAdmin((client) => client.query(`create database ${name}`));
    if (!migrated) return;
    const { migrate } = await import('../migrate.ts');
    await migrate(address.href, 'up');
  });
  afterAll(async () => {
    await Promise.all(pools.map(({ database }) => database.destroy()));
    await asAdmin((client) => client.query(`drop database ${name} with (force)`));
  });
  return context;
}
