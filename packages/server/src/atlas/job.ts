import { setTimeout as sleep } from 'node:timers/promises';
import {
  type AtlasEntity,
  type AtlasOrder,
  type AtlasPage,
  AtlasProtected,
  capacityOf,
  type Definition,
  entityDefinition,
  framedMaps,
  type JobFailure,
  type JobPlan,
  type JobResult,
  numbered,
  PAGE_WARNINGS,
  pageOf as pageIn,
  parseDefinition,
  planAtlas,
  serviceDefinition,
  undrawnIn,
} from '@mapstudio/core';
import { createDataClient, createTrust } from '@mapstudio/data';
import type { Kysely } from 'kysely';
import type { Dependencies } from '../app.ts';
import { audit } from '../audit.ts';
import type { Database } from '../database.ts';
import { exportsToday, KEPT_MS } from '../exports/routes.ts';
import { ApiFailure } from '../failure.ts';
import { createFiles, type KeptFile, removeFiles } from '../files/store.ts';
import { bodyOf } from '../jobs/body.ts';
import { MAX_JOB_ROWS } from '../jobs/data.ts';
import { readImages } from '../jobs/images.ts';
import { askRenderer, indicatorsOf, type MakeDeps, makePage } from '../jobs/make.ts';
import { alone, createPageMaps } from '../jobs/maps.ts';
import { JobFailed } from '../jobs/store.ts';
import type { JobRun } from '../jobs/worker.ts';
import type { Judge } from '../maps/judge.ts';
import type { MapReader } from '../maps/web-map.ts';
import type { QuotaStore } from '../quotas/store.ts';

type AtlasPlan = Extract<JobPlan, { kind: 'atlas' }>;
export type AtlasDeps = MakeDeps &
  Pick<Dependencies, 'database' | 'newId'> & {
    quotas: QuotaStore;
    judge: Pick<Judge, 'forExport'>;
    readMap: MapReader;
  };

// Those of `/join`: see join.ts of the renderer.
const MAX_PARTS = 30;
const MAX_JOINED_BYTES = 75 * 1024 * 1024;
// Longer than a job.
const PART_MS = 3 * 3_600_000;
const TRIES = 3;
// Another entity might have had its page.
const OF_A_PAGE: readonly JobFailure[] = [
  ...(['source', 'print', 'render', 'page', 'too-many-rows', 'heavy-map', 'no-place'] as const),
];
const PROTECTED: readonly unknown[] = ['protected', 'unknown-source', 'unreadable-source'];
const PDF = { output: 'pdf', type: 'application/pdf' } as const;

/**
 * One page for each entity, one after the other, in one PDF. No page is held here but the one in progress: each is kept
 * among the files until all are joined.
 */
export const atlasKind =
  (deps: AtlasDeps) =>
  async (run: JobRun): Promise<JobResult> => {
    const { database, config, quotas, judge, readMap, log, now, waitMs = 2000 } = deps;
    const { id: job, author, signal } = run;
    if (run.plan.kind !== 'atlas') throw new Error('not an atlas');
    const plan: AtlasPlan = run.plan;
    const files = createFiles(deps);

    // Made by a run that died just before it could say so: neither made nor counted twice.
    const made = await database
      .selectFrom('exports')
      .innerJoin('files', 'files.id', 'exports.file_id')
      .select('files.id')
      .where('files.job_id', '=', job)
      .executeTakeFirst();
    if (made) return { file: made.id };
    // ponytail: such a run starts again at its first page. To go on where it stopped, keep the rank of each page.
    while ((await removeFiles(database, (of) => of.where('job_id', '=', job))) > 0);
    await run.step(0, 'data');

    if ((await exportsToday(author, deps)) >= (await quotas.of(author, 'exports')))
      throw new JobFailed('export-quota');
    const definition = await baseOf(database, author, plan);
    if (undrawnIn(definition)) throw new JobFailed('pages');
    const drawn = pageIn(definition).blocks.flatMap(({ id, type }) => (type === 'map' ? [id] : []));
    const { prints = [] } = plan;
    // The author agreed to these ones.
    if (new Set(drawn).symmetricDifference(new Set(prints.map(({ block }) => block))).size > 0)
      throw new JobFailed('print');
    const maps = drawn.length > 0 ? createPageMaps(definition, prints, run, deps) : null;
    const planOf = (entities: readonly AtlasEntity[]) =>
      unprotected(definition, entities, { by: plan.order }, deps);
    const seeMap = async (item: string, isFresh: boolean) => {
      const see = (token: string) => readMap({ username: author }, token, item, log, isFresh);
      const { token } = await run.lease.freshToken();
      // The Portal says the same of a token that it no longer takes and of a map that it does not show.
      return (await see(token)) ?? see((await run.lease.refresh(token)).token);
    };
    /** The same judge as before the agreement: a threshold or the web map may have changed since. */
    const judgeMaps = async () => {
      for (let left = TRIES; ; left--)
        try {
          return void (await judge.forExport({ log, seeMap }, definition, prints, { isAtlas: true }));
        } catch (error) {
          signal.throwIfAborted();
          if (!(error instanceof ApiFailure)) throw error;
          const { kind, block } = error.body;
          if (left === 1 || !(error.code === 'unavailable' || kind === 'map-not-seen')) {
            log.warn({ job, block, reason: kind ?? error.reason }, 'maps refused');
            throw new JobFailed(PROTECTED.includes(kind) ? 'protected' : 'print');
          }
          await sleep(waitMs, undefined, { signal });
        }
    };
    // Before any layer is asked.
    await planOf([]);
    await judgeMaps();
    const zoning = config.deployment.zonings.find(({ id }) => id === plan.level);
    if (framedMaps(pageIn(definition).blocks).framed.length > 0 && zoning && !zoning.hasShapes)
      throw new JobFailed('no-place');
    const entities = await entitiesOf(plan, run, deps);
    const [pages, ...others] = await planOf(entities);
    if (!pages || others.length > 0) throw new JobFailed('too-large');

    const images = await readImages(definition, run, deps);
    const words = {
      title: definition.title.text || 'Atlas',
      date: dayIn(now(), config.timeZone),
      ranking: null,
    };
    /** Piece by piece from the renderer to the files. `before`: once all are there. `trace`: in the transaction that keeps them. */
    const keep = async (
      response: Response,
      expiresAt: Date,
      trace?: (trx: Kysely<Database>, file: KeptFile) => Promise<void>,
      before?: () => Promise<void>,
    ): Promise<KeptFile> => {
      const kept = { owner: author, definition: plan.definition, edition: null, job, expiresAt };
      const file = files.open({ ...kept, ...PDF }, Number(response.headers.get('content-length')));
      try {
        for await (const part of response.body ?? []) await file.add(part);
        await before?.();
        return await database.transaction().execute(async (trx) => {
          const whole = await file.finish(trx);
          await trace?.(trx, whole);
          return whole;
        });
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof ApiFailure && error.code === 'storage-quota')
          throw new JobFailed('storage-quota');
        throw error;
      } finally {
        await file.drop();
      }
    };
    const partEnd = () => new Date(now().getTime() + PART_MS);

    let done = 0;
    const pageOf = async (page: AtlasPage, rank: number): Promise<KeptFile> => {
      const own =
        page.kind === 'entity'
          ? entityDefinition(definition, plan.level, page.entity)
          : serviceDefinition(definition, page, words);
      const isMapped = maps !== null && page.kind === 'entity';
      const {
        document,
        problems,
        maps: placed,
      } = await makePage(
        {
          ...{ definition: own, layout: null, run: { ...run, done } },
          images: page.kind === 'entity' ? images : [],
          ...(isMapped && { mapsOf: maps.of }),
          ...((page.kind === 'summary' || page.kind === 'index') && { isList: true }),
        },
        deps,
      );
      // An entity without data keeps its page, which says so.
      const problem = problems.find(({ kind }) => !(PAGE_WARNINGS as readonly string[]).includes(kind));
      if (problem) {
        log.warn({ job, block: problem.block, reason: problem.kind }, 'page not complete');
        throw new JobFailed('page');
      }
      if (!isMapped) {
        await run.step(done, 'file');
        const init = bodyOf({ output: 'pdf', document: numbered(document, rank + 1) });
        return keep(await askRenderer('/render', init, signal, deps, { 413: 'too-large' }), partEnd());
      }
      return alone(signal, async () => {
        await run.step(done, 'maps');
        // Before its blocks take the number of the page.
        const { document: printed, files } = await maps.printed(document, placed ?? []);
        await run.step(done, 'file');
        const init = bodyOf({ output: 'pdf', document: numbered(printed, rank + 1) }, files);
        const failures = { 413: 'heavy-map', 422: 'print' } as const;
        return keep(await askRenderer('/render', init, signal, deps, failures), partEnd());
      });
    };
    let parts: KeptFile[] = [];
    for (const [rank, page] of pages.entries()) {
      const code = page.kind === 'entity' ? page.entity.code : undefined;
      for (let left = TRIES; ; left--)
        try {
          parts.push(await pageOf(page, rank));
          break;
        } catch (error) {
          signal.throwIfAborted();
          const failure = error instanceof JobFailed ? error.failure : 'render';
          // A layer, a print or the renderer may answer the next time. Nothing else would change.
          if (left === 1 || !['source', 'print', 'render'].includes(failure))
            throw new JobFailed(failure, OF_A_PAGE.includes(failure) ? code : undefined);
          await sleep(waitMs, undefined, { signal });
        }
      if (code !== undefined) done++;
    }

    const join = async (some: readonly KeptFile[], ...how: DropFirst<Parameters<typeof keep>>) => {
      const init = () => ({
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(sizeOf(some)),
          'x-lengths': some.map(({ size }) => size).join(),
          'x-title': Buffer.from(words.title).toString('base64url'),
        },
        body: endToEnd(some) as unknown as BodyInit,
        duplex: 'half',
      });
      const response = await askRenderer('/join', init, signal, deps, { 413: 'too-large' });
      const joined = await keep(response, ...how);
      const ids = some.map(({ id }) => id);
      while ((await removeFiles(database, (of) => of.where('id', 'in', ids))) > 0);
      return joined;
    };
    async function* endToEnd(some: readonly KeptFile[]) {
      for (const { id } of some) yield* files.pieces(id);
    }
    for (;;) {
      await run.step(done, 'file');
      const groups = grouped(parts);
      if (groups.length === 1) break;
      // Nothing gets shorter: two of them are already too heavy together.
      if (groups.length === parts.length) throw new JobFailed('too-large');
      const next: KeptFile[] = [];
      for (const group of groups)
        next.push(group.length > 1 ? await join(group, partEnd()) : (group[0] as KeptFile));
      parts = next;
    }
    // Before the work of joining them, then again after it.
    const judgeAll = async () => {
      await judgeMaps();
      await planOf([]);
    };
    await judgeAll();
    const at = now();
    const { id } = await join(
      parts,
      new Date(at.getTime() + KEPT_MS),
      async (trx, { id: file_id, sha256 }) => {
        signal.throwIfAborted();
        const { definition: definition_id, revision } = plan;
        await trx
          .insertInto('exports')
          .values({
            ...{ id: deps.newId(), definition_id, output: 'pdf', author, revision, sha256 },
            ...{ created_at: at, file_id },
          })
          .execute();
        const detail = { output: 'pdf' as const, revision };
        await audit(trx, { at, actor: author, action: 'export', target: definition_id, detail });
      },
      // Again, at the last moment, with the whole file there: a threshold published meanwhile holds for all of it. What
      // is left is between this reading and the transaction that follows. The indicators last: they are the quickest.
      judgeAll,
    );
    return { file: id };
  };
/**
 * The pages of these entities, or `protected`: see `planAtlas`. The thresholds are read each time: one may have been
 * published since.
 */
export async function unprotected(
  definition: Definition,
  entities: readonly AtlasEntity[],
  order: AtlasOrder,
  deps: Pick<MakeDeps, 'catalogue' | 'log'>,
): Promise<ReturnType<typeof planAtlas>> {
  const indicators = [...(await indicatorsOf(definition, deps)).values()];
  const { thresholds } = await deps.catalogue.offered(deps.log);
  try {
    return planAtlas(
      { definition, catalogue: { indicators, thresholds } },
      entities,
      { order, summary: true, index: true, synthesis: false, indicator: null },
      capacityOf(definition.parameters.format),
    );
  } catch (error) {
    if (error instanceof AtlasProtected) throw new JobFailed('protected');
    // An indicator that the catalogue no longer has.
    if (error instanceof RangeError) throw new JobFailed('source');
    throw error;
  }
}
type DropFirst<T extends unknown[]> = T extends [unknown, ...infer Rest] ? Rest : never;

const sizeOf = (files: readonly KeptFile[]) => files.reduce((sum, { size }) => sum + size, 0);
/** In their order, as few groups as the renderer takes. */
function grouped(files: readonly KeptFile[]): KeptFile[][] {
  const groups: KeptFile[][] = [];
  for (const file of files) {
    const last = groups.at(-1);
    if (last && last.length < MAX_PARTS && sizeOf(last) + file.size <= MAX_JOINED_BYTES) last.push(file);
    else groups.push([file]);
  }
  return groups;
}

const dayIn = (at: Date, timeZone: string): string =>
  Temporal.Instant.fromEpochMilliseconds(at.getTime()).toZonedDateTimeISO(timeZone).toPlainDate().toString();

/** That of the plan, or nothing: the author agreed to this one. */
export async function baseOf(
  database: Kysely<Database>,
  author: string,
  { definition: id, revision }: Pick<AtlasPlan, 'definition' | 'revision'>,
): Promise<Definition> {
  const row = await database
    .selectFrom('definitions')
    .select(['revision', 'definition'])
    .where('id', '=', id)
    .where('owner', '=', author)
    .where('deleted_at', 'is', null)
    .executeTakeFirst();
  // ponytail: also after a restart in the middle of an atlas whose page was changed since. Keep the definition with the
  // job if this happens.
  if (row?.revision !== revision) throw new JobFailed('changed');
  return parseDefinition(row.definition);
}

/** By code, the names that the zoning gives, read with the token of the job. */
export async function namesOf(
  level: string,
  run: Pick<JobRun, 'lease' | 'signal'>,
  { config, now }: Pick<MakeDeps, 'config' | 'now'>,
): Promise<Map<string, string>> {
  const { signal } = run;
  const trustedUrls = [config.portalUrl, ...config.trustedUrls];
  const isTrusted = createTrust(trustedUrls);
  const zonings = config.deployment.zonings.filter(({ source }) => isTrusted(source.layerUrl));
  const zoning = zonings.find(({ id }) => id === level);
  if (!zoning) throw new JobFailed('source');
  const client = createDataClient({
    ...{ tokens: run.lease, trustedUrls, zonings, thresholds: () => [], maxRows: MAX_JOB_ROWS },
    now: () => now().getTime(),
  });
  const rows = await client.entities(zoning, signal).catch(() => {
    signal.throwIfAborted();
    throw new JobFailed('source');
  });
  return new Map(rows.map(({ code, name }) => [code, name]));
}
/** No code of the plan goes into a query. */
export async function entitiesOf(
  plan: Pick<AtlasPlan, 'level' | 'codes'>,
  run: JobRun,
  deps: MakeDeps,
): Promise<AtlasEntity[]> {
  const names = await namesOf(plan.level, run, deps);
  return plan.codes.map((code) => {
    const name = names.get(code);
    if (name === undefined) throw new JobFailed('source', code);
    return { code, name, value: null };
  });
}
