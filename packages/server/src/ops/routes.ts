import { BUDGETS, bucketOf, EDGES, exportOutputSchema, measureNameSchema, type Ops } from '@mapstudio/core';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type { Dependencies } from '../app.ts';
import { ApiFailure } from '../failure.ts';

const DAYS = 30;
// All of them, also those without any measure yet.
const NAMES: readonly string[] = [
  ...measureNameSchema.options,
  ...exportOutputSchema.options.map((output) => `export-${output}`),
];

/** `counts`: of each bucket, by its rank. */
function summaryOf(name: string, counts: ReadonlyMap<number, number>): Ops['measures'][number] {
  const budget = (BUDGETS as Record<string, number>)[name] ?? null;
  const upTo = (rank: number) =>
    [...counts].reduce((sum, [bucket, count]) => sum + (bucket <= rank ? count : 0), 0);
  const count = upTo(Number.POSITIVE_INFINITY);
  if (count === 0) return { name, count, budget, within: null, p75: null };
  return {
    ...{ name, count, budget },
    within: budget === null ? null : upTo(bucketOf(budget)) / count,
    p75: EDGES.find((_, i) => upTo(i + 1) >= 0.75 * count) ?? null,
  };
}

/** For the person who looks after the service. Whether it answers at all is for `/health`, asked from outside. */
export function opsRoutes(
  app: FastifyInstance,
  // The person of each export in progress: only their number leaves.
  running: readonly string[],
  { database, now }: Pick<Dependencies, 'database' | 'now'>,
): void {
  app.get('/ops', async ({ user }): Promise<Ops> => {
    if (!user.rights.includes('settings')) throw new ApiFailure('forbidden');
    const since = new Date(now().getTime() - (DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
    const [rows, { bytes }] = await Promise.all([
      database
        .selectFrom('counters')
        .select(['name', 'bucket', sql<number>`sum(count)::float8`.as('count')])
        .where('day', '>=', sql<Date>`${since}::date`)
        .groupBy(['name', 'bucket'])
        .orderBy('name')
        .execute(),
      database
        .selectNoFrom(sql<number>`pg_database_size(current_database())::float8`.as('bytes'))
        .executeTakeFirstOrThrow(),
    ]);
    const countsOf = (name: string) =>
      new Map(rows.filter((row) => row.name === name).map(({ bucket, count }) => [bucket, count]));
    return {
      ...{ since, days: DAYS, exports: { running: running.length } },
      measures: NAMES.map((name) => summaryOf(name, countsOf(name))),
      // What has no duration.
      failures: rows.flatMap(({ name, bucket, count }) => (bucket === 0 ? [{ name, count }] : [])),
      databaseBytes: bytes,
    };
  });
}
