import { setTimeout as sleep } from 'node:timers/promises';
import {
  blocksNaming,
  type Definition,
  entityDefinition,
  type JobFailure,
  type JobPlan,
  type JobResult,
  PAGE_WARNINGS,
  type SeriesItem,
  type SeriesProblem,
} from '@mapstudio/core';
import type { Transaction } from 'kysely';
import type { Dependencies } from '../app.ts';
import { createAssets } from '../assets/store.ts';
import { baseOf, entitiesOf, namesOf, unprotected } from '../atlas/job.ts';
import { audit } from '../audit.ts';
import type { Database } from '../database.ts';
import { createStore, imagesOf, readStored } from '../definitions/store.ts';
import { ApiFailure } from '../failure.ts';
import type { User } from '../identity.ts';
import { readImages } from '../jobs/images.ts';
import { type Made, type MakeDeps, makePage } from '../jobs/make.ts';
import { JobFailed } from '../jobs/store.ts';
import type { JobRun } from '../jobs/worker.ts';
import type { QuotaStore } from '../quotas/store.ts';
import { eraseThumbnails, seenDefinition } from './store.ts';

export type SeriesDeps = MakeDeps & Pick<Dependencies, 'database' | 'newId'> & { quotas: QuotaStore };

const TRIES = 3;
// The data of a page are read while the one before is composed.
const AT_ONCE = 2;
// Of one page: the next one may do better. Any other reason stops the series, and what is made stays.
const OF_A_PAGE: readonly JobFailure[] = ['source', 'render', 'page', 'too-many-rows'];
// The same on the original, where its author was told.
const KNOWN: readonly string[] = PAGE_WARNINGS.filter((kind) => kind !== 'no-data' && kind !== 'annotation');

type Outcome = Pick<SeriesItem, 'state' | 'failure'> & { problems: SeriesProblem[] };
/** `naming`: the blocks whose fixed words name the entity of the original. `lost`: those whose image is gone. */
function outcomeOf(
  { problems, results }: Pick<Made, 'problems' | 'results'>,
  { naming, lost }: Record<'naming' | 'lost', readonly string[]>,
): Outcome {
  const isEmpty = ({ kind, detail }: SeriesProblem) => [kind, detail].includes('no-data');
  const empty = new Set(problems.filter(isEmpty).map(({ block }) => block));
  const read = Object.keys(results);
  const told = [
    ...problems
      .filter(({ kind }) => !KNOWN.includes(kind))
      .map(({ detail, ...problem }) => ({ ...problem, detail: detail.slice(0, 500).toWellFormed() })),
    ...naming.map((block) => ({ block, kind: 'other-entity', detail: '' })),
    ...lost.map((block) => ({ block, kind: 'lost-image', detail: '' })),
  ];
  if (read.length > 0 && read.every((block) => empty.has(block)))
    return { state: 'failed', failure: 'no-data', problems: told };
  return { state: told.length > 0 ? 'review' : 'ready', failure: null, problems: told };
}

/**
 * One infographic for each entity, written as soon as its page is composed. What is written is never made again: after a
 * crash, only the pages that wait are.
 */
export const seriesKind =
  (deps: SeriesDeps) =>
  async (run: JobRun): Promise<JobResult> => {
    const { database, log, waitMs = 2000 } = deps;
    const { id: job, author } = run;
    if (run.plan.kind !== 'series') throw new Error('not a series');
    const plan: Extract<JobPlan, { kind: 'series' }> = run.plan;
    const id = plan.retry?.series ?? job;
    const store = createStore(deps);
    const assets = createAssets(deps);
    // A job has the rights of its author only, without those of their groups.
    const user = { username: author, groups: [] } as unknown as User;
    const stop = new AbortController();
    const signal = AbortSignal.any([run.signal, stop.signal]);
    const own: JobRun = { ...run, signal };

    const known = await database
      .selectFrom('series')
      .select('definition')
      .where('id', '=', id)
      .where('owner', '=', author)
      .executeTakeFirst();
    if (!known && plan.retry) throw new JobFailed('changed');
    let base = known ? readStored(id, known.definition) : await baseOf(database, author, plan);
    const requireUnprotected = async () => void (await unprotected(base, [], { by: 'code' }, deps));

    /** Rejects with what stops the series. */
    async function make(): Promise<void> {
      await run.step(run.done, 'data');
      // Before any layer is asked. A small count hidden on one page could be found again with the others: see `planAtlas`.
      await requireUnprotected();
      if (!known) base = await begin(base);
      if (plan.retry) await reset(plan.retry.n);
      const { entity } = base.parameters;
      const name = entity && (await namesOf(entity.level, own, deps)).get(entity.code);
      const naming = name === undefined || name === null ? [] : blocksNaming(base, name);
      const images = await readImages(base, own, deps);

      const waiting = await database
        .selectFrom('series_items')
        .select(['n', 'code', 'name'])
        .where('series_id', '=', id)
        .where('job_id', '=', job)
        .where('state', '=', 'waiting')
        .orderBy('n')
        .execute();
      let done = plan.codes.length - waiting.length;
      const step: JobRun['step'] = (_, step) => run.step(done, step);
      let last: Promise<unknown> = Promise.resolve();
      /** One page at a time in the renderer, which the exports need too. */
      const inTurn: SeriesDeps['inTurn'] = (ask) => {
        const answer = last.then(ask);
        last = answer.catch(() => {});
        return answer;
      };
      const makeOne = async (item: (typeof waiting)[number]) => {
        const definition = entityDefinition(base, plan.level, item);
        const page = { definition, layout: null, run: { ...own, step }, images };
        const made = await makePage(page, { ...deps, inTurn });
        // One may have been published while it was made.
        await requireUnprotected();
        const isOrigin = entity !== null && entity.level === plan.level && entity.code === item.code;
        const lost = await lostIn(made.definition);
        await write(item.n, outcomeOf(made, { naming: isOrigin ? [] : naming, lost }), made);
      };
      const makeSome = async () => {
        for (let item = waiting.shift(); item; item = waiting.shift()) {
          for (let left = TRIES; ; left--)
            try {
              await makeOne(item);
              break;
            } catch (error) {
              signal.throwIfAborted();
              const failure = error instanceof JobFailed ? error.failure : 'render';
              if (!OF_A_PAGE.includes(failure)) throw error;
              if (left === 1 || !['source', 'render'].includes(failure)) {
                log.warn({ job, page: item.n, reason: failure }, 'page of a series not made');
                await write(item.n, { state: 'failed', failure, problems: [] }, null);
                break;
              }
              await sleep(waitMs, undefined, { signal });
            }
          done++;
          await run.step(done, 'page');
        }
      };
      let first: { error: unknown } | null = null;
      await Promise.all(
        Array.from({ length: AT_ONCE }, () =>
          makeSome().catch((error) => {
            first ??= { error };
            // Nothing more is written once the series has stopped.
            stop.abort();
          }),
        ),
      );
      if (first) throw (first as { error: unknown }).error;
      await run.step(done, 'page');
    }

    /** Until the end of this transaction, neither a cancellation nor a transfer comes in between. */
    async function requireOwn(trx: Transaction<Database>): Promise<void> {
      const isRunning = trx
        .selectFrom('jobs')
        .select('id')
        .where('id', '=', job)
        .where('state', '=', 'running');
      const isTheirs = trx.selectFrom('series').select('id').where('id', '=', id).where('owner', '=', author);
      // In the order of a transfer.
      if ((await isRunning.forUpdate().executeTakeFirst()) && (await isTheirs.forUpdate().executeTakeFirst()))
        return;
      stop.abort(new Error('no longer the series of this job'));
      signal.throwIfAborted();
    }
    /** The images of someone else become those of the author, as in a copy: the original may leave before the end. */
    async function withImages(trx: Transaction<Database>, definition: Definition): Promise<Definition> {
      const place = { in: 'definition', id: plan.definition } as const;
      const copies = await assets.copyTo(trx, user, place, imagesOf(definition)).catch((error) => {
        throw error instanceof ApiFailure ? new JobFailed('image-quota') : error;
      });
      const pages = definition.pages.map((page) => ({
        ...page,
        blocks: page.blocks.map((block) =>
          block.type === 'image' && block.asset !== null
            ? { ...block, asset: copies.get(block.asset) ?? block.asset }
            : block,
        ),
      }));
      return { ...definition, pages };
    }
    /** The blocks whose image the author can no longer see. */
    async function lostIn(definition: Definition): Promise<string[]> {
      const lost = [];
      for (const block of definition.pages.flatMap(({ blocks }) => blocks)) {
        if (block.type !== 'image' || block.asset === null) continue;
        const isLost = await assets.find(user, block.asset).then(
          () => false,
          (error) => {
            if (error instanceof ApiFailure) return true;
            throw error;
          },
        );
        if (isLost) lost.push(block.id);
      }
      return lost;
    }
    /** The whole board at once: its names are known before its first page. Gives the definition that the series keeps. */
    async function begin(original: Definition): Promise<Definition> {
      const entities = await entitiesOf(plan, own, deps);
      signal.throwIfAborted();
      return database.transaction().execute(async (trx) => {
        const definition = await withImages(trx, original);
        const row = {
          ...{ id, owner: author, title: definition.title.text, source: plan.definition, level: plan.level },
          ...{ revision: plan.revision, definition: JSON.stringify(definition), created_at: deps.now() },
        };
        await trx.insertInto('series').values(row).execute();
        const items = entities.map(({ code, name }, i) => ({
          // PostgreSQL refuses this character.
          ...{ series_id: id, n: i + 1, code, name: name.replaceAll('\0', ''), job_id: job },
        }));
        await trx.insertInto('series_items').values(items).execute();
        await requireOwn(trx);
        return definition;
      });
    }
    /** Once for this job, even if it starts again. Not over an infographic that came back from the bin meanwhile. */
    const reset = (n: number) =>
      database
        .updateTable('series_items')
        .set({
          ...{ state: 'waiting', job_id: job, definition_id: null, failure: null },
          ...{ problems: '[]', thumbnail: null },
        })
        .where('series_id', '=', id)
        .where('n', '=', n)
        .where('job_id', '<>', job)
        .where(seenDefinition, 'is', null)
        .execute();

    /** The infographic, its trace and its place on the board: all of them, or none. */
    const write = (n: number, { state, failure, problems }: Outcome, made: Made | null) =>
      database.transaction().execute(async (trx) => {
        await requireOwn(trx);
        const ofItem = trx
          .selectFrom('series_items')
          .select('n')
          .where('series_id', '=', id)
          .where('n', '=', n);
        // Already made by a run that is not dead after all: done.
        if (!(await ofItem.where('job_id', '=', job).where('state', '=', 'waiting').executeTakeFirst()))
          return;
        const isBorn = made !== null && state !== 'failed';
        const definition_id = isBorn ? await born(trx, made) : null;
        await trx
          .updateTable('series_items')
          .set({
            ...{ state, failure, definition_id, problems: JSON.stringify(problems) },
            thumbnail: isBorn ? Buffer.from(made.thumbnail, 'base64') : null,
          })
          .where('series_id', '=', id)
          .where('n', '=', n)
          .execute();
        signal.throwIfAborted();
      });
    async function born(trx: Transaction<Database>, { definition, layout }: Made): Promise<string> {
      const infographic = await store.insert(trx, user, { definition, layout });
      const detail = { pages: definition.pages.length };
      const { id: target, at } = infographic;
      await audit(trx, { at, actor: author, action: 'series', target, detail });
      return target;
    }

    try {
      await make();
    } catch (error) {
      if (error instanceof JobFailed && error.failure === 'protected') await eraseThumbnails(database, id);
      throw error;
    }
    return {};
  };
