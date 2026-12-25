import type { Dependencies } from '../app.ts';
import type { Database } from '../database.ts';
import { ApiFailure } from '../failure.ts';
import { createDayCount } from '../quotas/store.ts';
import type { Usage } from './gateway.ts';

const KEPT_MS = 90 * 24 * 3_600_000;

type Call = Omit<
  Database['assistant_calls'],
  'id' | 'status' | 'input_tokens' | 'output_tokens' | 'ms' | 'created_at'
>;

/** The count of the day and the log of the calls, in one table that holds no text. */
export function createCalls(
  { database, config, now, newId }: Pick<Dependencies, 'database' | 'config' | 'now' | 'newId'>,
  perDay: number,
) {
  const countToday = createDayCount(database, config.timeZone);
  return {
    /** Before the call, so that one that is cut counts. Gives what ends its row. */
    async open(call: Call) {
      const start = now();
      if ((await countToday('assistant_calls', call.author, start)) >= perDay)
        throw new ApiFailure('assistant-quota');
      await database
        .deleteFrom('assistant_calls')
        .where('created_at', '<', new Date(start.getTime() - KEPT_MS))
        .execute();
      const id = newId();
      const unknown = { input_tokens: null, output_tokens: null, ms: null };
      await database
        .insertInto('assistant_calls')
        .values({ ...call, ...unknown, id, status: 'open', created_at: start })
        .execute();
      return (status: Database['assistant_calls']['status'], usage: Usage) =>
        database
          .updateTable('assistant_calls')
          .set({
            ...{ status, input_tokens: usage?.input ?? null, output_tokens: usage?.output ?? null },
            ms: now().getTime() - start.getTime(),
          })
          .where('id', '=', id)
          .execute();
    },
  };
}
