import { bucketOf } from '@mapstudio/core';
import type { FastifyBaseLogger } from 'fastify';
import { sql } from 'kysely';
import type { Dependencies } from '../app.ts';
import { reasonOf } from '../failure.ts';

const KEPT_DAYS = 400;

type Sample = { name: string; ms?: number };
/** Neither ever throws: a lost count stops nothing. `name`: from a closed list, since each one is a row a day. */
export type Counters = {
  add(name: string, ms?: number): Promise<void>;
  /** In one query. */
  addAll(samples: readonly Sample[]): Promise<void>;
};

export function createCounters(
  { database, now }: Pick<Dependencies, 'database' | 'now'>,
  log: FastifyBaseLogger,
): Counters {
  // The last day whose old rows were erased. Again after a restart, for nothing.
  let cleaned = '';

  async function write(samples: readonly Sample[]): Promise<void> {
    // In UTC: the days of a count, not those of a person.
    const day = now().toISOString().slice(0, 10);
    const rows = new Map<string, { day: string; name: string; bucket: number; count: number }>();
    for (const { name, ms } of samples) {
      const bucket = bucketOf(ms);
      const row = rows.get(`${name} ${bucket}`) ?? { day, name, bucket, count: 0 };
      row.count++;
      rows.set(`${name} ${bucket}`, row);
    }
    // Always in the same order: two queries would otherwise each hold a row that the other waits for.
    const values = [...rows].toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row);
    await database
      .insertInto('counters')
      .values(values)
      .onConflict((conflict) =>
        conflict.columns(['day', 'name', 'bucket']).doUpdateSet({
          // Full, it stays there: an error would lose the other rows too.
          count: sql`least(counters.count::bigint + excluded.count, 2147483647)::int`,
        }),
      )
      .execute();
    if (day === cleaned) return;
    await database
      .deleteFrom('counters')
      .where('day', '<', sql<Date>`${day}::date - ${KEPT_DAYS}::int`)
      .execute();
    cleaned = day;
  }
  const addAll = async (samples: readonly Sample[]) => {
    if (samples.length === 0) return;
    await write(samples).catch((error) => log.warn({ reason: reasonOf(error) }, 'not counted'));
  };
  return { add: (name, ms) => addAll([{ name, ...(ms === undefined ? {} : { ms }) }]), addAll };
}
