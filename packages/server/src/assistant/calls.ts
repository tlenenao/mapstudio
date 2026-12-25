import type { Dependencies } from '../app.ts';
import type { Database } from '../database.ts';
import { ApiFailure } from '../failure.ts';
import type { Usage } from './gateway.ts';

const KEPT_MS = 90 * 24 * 3_600_000;
// Far more than the longest call.
const LOST_MS = 10 * 60_000;

type Call = Omit<
  Database['assistant_calls'],
  'id' | 'status' | 'input_tokens' | 'output_tokens' | 'ms' | 'created_at'
>;

/** The count of the day and the log of the calls, in one table that holds no text. */
export function createCalls(
  { database, config, now, newId }: Pick<Dependencies, 'database' | 'config' | 'now' | 'newId'>,
  perDay: number,
) {
  const dayOf = new Intl.DateTimeFormat('en', { timeZone: config.timeZone, dateStyle: 'short' });
  async function countToday(author: string, at: Date): Promise<number> {
    const lately = await database
      .selectFrom('assistant_calls')
      .select('created_at')
      .where('author', '=', author)
      // The longest day, when the clocks go back.
      .where('created_at', '>', new Date(at.getTime() - 25 * 3_600_000))
      .execute();
    return lately.filter(({ created_at }) => dayOf.format(created_at) === dayOf.format(at)).length;
  }
  return {
    /** Before the call, so that one that is cut counts. Gives what ends its row. */
    async open(call: Call) {
      const start = now();
      if ((await countToday(call.author, start)) >= perDay) throw new ApiFailure('assistant-quota');
      await database
        .deleteFrom('assistant_calls')
        .where('created_at', '<', new Date(start.getTime() - KEPT_MS))
        .execute();
      // The database did not answer at their end, or the service was cut.
      await database
        .updateTable('assistant_calls')
        .set({ status: 'unavailable' })
        .where('status', '=', 'open')
        .where('created_at', '<', new Date(start.getTime() - LOST_MS))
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
