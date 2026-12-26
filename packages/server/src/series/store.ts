import {
  isMissing,
  type JobPlan,
  MAX_SERIES_A_DAY,
  type Series,
  type SeriesItem,
  type SeriesProblem,
} from '@mapstudio/core';
import { type ColumnType, type Generated, type Kysely, sql } from 'kysely';
import type { Dependencies } from '../app.ts';
import { unprotected } from '../atlas/job.ts';
import type { Database, Json } from '../database.ts';
import { readStored } from '../definitions/store.ts';
import { countOn, exportsToday, LONGEST_DAY_MS } from '../exports/routes.ts';
import { ApiFailure } from '../failure.ts';
import { JobFailed } from '../jobs/store.ts';
import type { QuotaStore } from '../quotas/store.ts';

export type SeriesTables = {
  series: {
    id: string;
    owner: string;
    title: string;
    source: string;
    revision: number;
    level: string;
    definition: Json<unknown>;
    created_at: Date;
  };
  series_items: {
    series_id: string;
    n: number;
    code: string;
    name: string;
    state: Generated<SeriesItem['state']>;
    job_id: string;
    definition_id: ColumnType<string | null, never, string | null>;
    failure: ColumnType<SeriesItem['failure'], never, SeriesItem['failure']>;
    problems: ColumnType<SeriesProblem[], never, string>;
    thumbnail: ColumnType<Buffer | null, never, Buffer | null>;
  };
};

/** Its infographic, for as long as the owner of the series has it: neither in the bin, nor given away. */
export const seenDefinition = sql<
  string | null
>`(select d.id from definitions d join series s on s.id = series_id
  where d.id = definition_id and d.owner = s.owner and d.deleted_at is null)`;

/** Its job is over, and did not come to this page. */
const isStopped = sql`(series_items.state = 'waiting'
  and coalesce(jobs.state not in ('prepared', 'queued', 'running'), true))`;

export type SeriesStore = ReturnType<typeof createSeries>;
export function createSeries({
  catalogue,
  log,
  database,
  config,
  now,
  quotas,
}: Pick<Dependencies, 'database' | 'config' | 'now'> &
  Parameters<typeof unprotected>[3] & { quotas: Pick<QuotaStore, 'of'> }) {
  /** Only for its owner: that of another person does not exist. */
  async function rowOf(owner: string, id: string) {
    const row = await database
      .selectFrom('series')
      .select(['id', 'title', 'source', 'revision', 'level', 'definition', 'created_at'])
      .where('id', '=', id)
      .where('owner', '=', owner)
      .executeTakeFirst();
    if (!row) throw new ApiFailure('not-found');
    return row;
  }
  /** The pictures show figures beside one another: a threshold may have been published since they were drawn. */
  async function mayShow({ id, definition }: { id: string; definition: unknown }): Promise<boolean> {
    try {
      await unprotected(readStored(id, definition), [], { by: 'code' }, { catalogue, log });
      return true;
    } catch (error) {
      if (!(error instanceof JobFailed)) throw error;
      // Of an indicator that the catalogue no longer has, nothing can be said: only closed.
      if (error.failure === 'protected') await eraseThumbnails(database, id);
      return false;
    }
  }
  const itemsOf = (id: string) =>
    database
      .selectFrom('series_items')
      .leftJoin('jobs', 'jobs.id', 'job_id')
      .select(['n', 'code', 'name', 'problems', seenDefinition.as('definition')])
      .select([
        sql<SeriesItem['state']>`case when ${isStopped} then 'stopped' else series_items.state end`.as(
          'state',
        ),
        sql<SeriesItem['failure']>`case when ${isStopped} then jobs.failure else series_items.failure end`.as(
          'failure',
        ),
        sql<boolean>`thumbnail is not null`.as('hasThumbnail'),
        sql<boolean>`exists (select from definitions d where d.id = definition_id and d.revision > 1)`.as(
          'isChanged',
        ),
      ])
      .where('series_id', '=', id);

  return {
    /** One job at a time for a person: no other series starts between this and the first page. */
    async requireRoom(owner: string): Promise<void> {
      const at = now();
      const lately = await database
        .selectFrom('series')
        .select('created_at')
        .where('owner', '=', owner)
        .where('created_at', '>', new Date(at.getTime() - LONGEST_DAY_MS))
        .execute();
      const dates = lately.map(({ created_at }) => created_at);
      if (countOn(at, dates, config.timeZone) >= MAX_SERIES_A_DAY) throw new ApiFailure('series-quota');
    },

    async read(owner: string, id: string): Promise<Series> {
      const row = await rowOf(owner, id);
      const { title, created_at } = row;
      const items = await itemsOf(id).orderBy('n').execute();
      const isShown = items.some(({ hasThumbnail }) => hasThumbnail) && (await mayShow(row));
      const most = await quotas.of(owner, 'exports');
      const exportsLeft = Math.max(0, most - (await exportsToday(owner, { database, config, now })));
      return {
        ...{ id, title, createdAt: created_at.toISOString(), exportsLeft },
        items: items.map(({ code: _, hasThumbnail, ...item }) => ({
          ...item,
          hasThumbnail: hasThumbnail && isShown,
        })),
      };
    },

    async thumbnail(owner: string, id: string, n: number): Promise<Buffer> {
      const series = await rowOf(owner, id);
      const row = await database
        .selectFrom('series_items')
        .select('thumbnail')
        .where('series_id', '=', id)
        .where('n', '=', n)
        .executeTakeFirst();
      if (!row?.thumbnail || !(await mayShow(series))) throw new ApiFailure('not-found');
      return row.thumbnail;
    },

    /**
     * The job that makes one page again, or all those that are missing. Never over an infographic that is there: its
     * author may have changed it.
     */
    async retry(owner: string, id: string, n: number | null): Promise<{ plan: JobPlan; title: string }> {
      const { title, source, revision, level } = await rowOf(owner, id);
      const items = await itemsOf(id).orderBy('n').execute();
      const asked = items.filter((item) => (n === null ? isMissing(item) : item.n === n));
      if (n !== null && asked.length === 0) throw new ApiFailure('not-found');
      const codes = asked.filter(({ definition }) => definition === null).map(({ code }) => code);
      if (codes.length === 0) throw new ApiFailure('in-use');
      const plan: JobPlan = {
        ...{ kind: 'series', definition: source, revision, level },
        ...{ codes, retry: { series: id } },
      };
      return { plan, title };
    },
  };
}

/** What was drawn before a threshold was published: the pictures show figures beside one another. */
export const eraseThumbnails = (database: Kysely<Database>, id: string) =>
  database.updateTable('series_items').set({ thumbnail: null }).where('series_id', '=', id).execute();
