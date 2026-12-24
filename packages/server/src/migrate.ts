import { type Migration, Migrator } from 'kysely/migration';
import { loadDatabaseUrl } from './config.ts';
import { openDatabase } from './database.ts';
import { reasonOf } from './failure.ts';
import { migrations } from './migrations/index.ts';

/** `up`: every migration to come. `down`: the last one only. All or nothing. */
export async function migrate(
  databaseUrl: string,
  direction: 'up' | 'down',
  known: Record<string, Migration> = migrations,
): Promise<void> {
  // Its own connection, without the time limits of a request: a migration may be long, or wait for that of
  // another service that starts.
  const { pool, database } = openDatabase(databaseUrl, { max: 1, connectionTimeoutMillis: 10_000 });
  let lost: Error | undefined;
  pool.on('error', (error) => {
    lost = error;
  });
  try {
    const migrator = new Migrator({ db: database, provider: { getMigrations: async () => known } });
    const { error, results } = await (direction === 'up'
      ? migrator.migrateToLatest()
      : migrator.migrateDown());
    if (!error) return;
    // This message only holds names of migrations. That of PostgreSQL could hold anything.
    const { message } = error as Error;
    if (message?.startsWith('corrupted migrations:')) throw new Error(message);
    const failed = results?.find(({ status }) => status === 'Error')?.migrationName ?? 'connection';
    throw new Error(`Migration ${failed} failed: ${reasonOf(lost ?? error)}`);
  } finally {
    await database.destroy();
  }
}

if (import.meta.main) {
  const direction = process.argv[2];
  if (direction !== 'up' && direction !== 'down') throw new Error('Usage: node src/migrate.ts up|down');
  await migrate(loadDatabaseUrl(process.env), direction);
}
