import { setTimeout as sleep } from 'node:timers/promises';
import {
  type AtlasEntity,
  type AtlasOrder,
  type AtlasPage,
  AtlasProtected,
  capacityOf,
  type Definition,
  EXPORT_WARNINGS,
  EXPORT_WARNINGS_HEADER,
  type ExportOutput,
  type ExportWarning,
  entityDefinition,
  exportWarningsOf,
  framedMaps,
  isPageWarning,
  type JobFailure,
  type JobPlan,
  type JobResult,
  numbered,
  pageOf as pageIn,
  parseDefinition,
  planAtlas,
  serviceDefinition,
  undrawnIn,
  unheardIn,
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
import { cutTo, MAX_NAME, readable, zipOf } from './zip.ts';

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
  ...([
    'source',
    'print',
    'render',
    'page',
    'not-accessible',
    'not-printable',
    'too-many-rows',
    'heavy-map',
    'no-place',
  ] as const),
];
const PROTECTED: readonly unknown[] = ['protected', 'unknown-source', 'unreadable-source'];
const ZIP = { output: 'zip', type: 'application/zip' } as const;
type Kind = { output: ExportOutput; type: 'application/pdf' } | typeof ZIP;

/**
 * One page for each entity, one after the other, in one PDF or in a file of its own. No page is held here but
 * the one in progress: each is kept among the files until all are joined, or put in an archive.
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
    if (made) {
      const { result } =
        (await database.selectFrom('jobs').select('result').where('id', '=', job).executeTakeFirst()) ?? {};
      return { ...result, file: made.id };
    }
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
    const [planned, ...others] = await planOf(entities);
    if (!planned || others.length > 0) throw new JobFailed('too-large');
    // What tells the pages of one file says nothing beside files of one page.
    const isZip = plan.output === 'zip';
    const PDF = { output: plan.pdf ?? 'pdf', type: 'application/pdf' } as const;
    const pages = isZip ? planned.filter(({ kind }) => kind === 'entity') : planned;

    const images = await readImages(definition, run, deps);
    const words = {
      title: definition.title.text || 'Atlas',
      date: dayIn(now(), config.timeZone),
      ranking: null,
    };
    /**
     * Piece by piece to the files, from the renderer or from an archive. `size`: the one it must have. `before`: once
     * all are there. `trace`: in the transaction that keeps them.
     */
    const keep = async (
      { kind, body, size }: { kind: Kind; body: AsyncIterable<Uint8Array>; size?: number },
      expiresAt: Date,
      trace?: (trx: Kysely<Database>, file: KeptFile) => Promise<void>,
      before?: () => Promise<void>,
    ): Promise<KeptFile> => {
      const kept = { owner: author, definition: plan.definition, edition: null, job, expiresAt };
      const file = files.open({ ...kept, ...kind }, size);
      try {
        for await (const part of body) await file.add(part);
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
    const warnings = new Set<ExportWarning>();
    /** A page as a file. `failures`: those of its maps. */
    const drawnAs = async (
      init: Parameters<typeof askRenderer>[1],
      failures: Parameters<typeof askRenderer>[4],
    ) => {
      const isPrinter = PDF.output === 'pdf-printer';
      const told = { ...failures, ...(isPrinter && { 422: 'not-printable' as const }) };
      const response = await askRenderer('/render', init, signal, deps, told);
      const part = await keep(sentIn(response), partEnd());
      for (const warning of exportWarningsOf(response.headers.get(EXPORT_WARNINGS_HEADER)))
        warnings.add(warning);
      return part;
    };
    const sentIn = ({ body, headers }: Response) => ({
      ...{ kind: PDF, size: Number(headers.get('content-length')) },
      body: body ?? (async function* () {})(),
    });
    const partEnd = () => new Date(now().getTime() + PART_MS);

    let done = 0;
    const pageOf = async (page: AtlasPage, rank: number): Promise<KeptFile> => {
      const own =
        page.kind === 'entity'
          ? entityDefinition(definition, plan.level, page.entity)
          : serviceDefinition(definition, page, words);
      const isMapped = maps !== null && page.kind === 'entity';
      const {
        definition: made,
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
      const missing = problems.find(({ kind }) => !isPageWarning(kind));
      // As the editor before an export.
      const unheard =
        PDF.output === 'pdf-accessible'
          ? [...problems, ...unheardIn(made, document.pages)].find(
              ({ kind }) => !isPageWarning(kind, PDF.output),
            )
          : undefined;
      const problem = missing ?? unheard;
      if (problem) {
        log.warn({ job, block: problem.block, reason: problem.kind }, 'page not complete');
        throw new JobFailed(missing ? 'page' : 'not-accessible');
      }
      if (!isMapped) {
        await run.step(done, 'file');
        const init = bodyOf({ output: PDF.output, document: numbered(document, rank + 1) });
        return drawnAs(init, { 413: 'too-large' });
      }
      return alone(signal, async () => {
        await run.step(done, 'maps');
        // Before its blocks take the number of the page.
        const { document: printed, files } = await maps.printed(document, placed ?? []);
        await run.step(done, 'file');
        const init = bodyOf({ output: PDF.output, document: numbered(printed, rank + 1) }, files);
        return drawnAs(init, { 413: 'heavy-map', 422: 'print' });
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
          if (left === 1 || !['source', 'print', 'not-printable', 'render'].includes(failure))
            throw new JobFailed(failure, OF_A_PAGE.includes(failure) ? code : undefined);
          await sleep(waitMs, undefined, { signal });
        }
      if (code !== undefined) done++;
      // As heavy as one PDF may be. Nothing gets shorter in an archive: known before the other pages are made.
      if (isZip && sizeOf(parts) > MAX_JOINED_BYTES) throw new JobFailed('too-large');
    }

    const drop = async (some: readonly KeptFile[]) => {
      const ids = some.map(({ id }) => id);
      while ((await removeFiles(database, (of) => of.where('id', 'in', ids))) > 0);
    };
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
      const joined = await keep(sentIn(response), ...how);
      await drop(some);
      return joined;
    };
    /** One file at a time in memory. */
    const archive = async (some: readonly KeptFile[], ...how: DropFirst<Parameters<typeof keep>>) => {
      const names = filesOf(pages);
      async function* entries() {
        for (const [i, { id }] of some.entries()) {
          signal.throwIfAborted();
          yield { name: names[i] as string, bytes: Buffer.concat(await Array.fromAsync(files.pieces(id))) };
        }
      }
      const whole = await keep({ kind: ZIP, body: zipOf(entries(), now()) }, ...how);
      await drop(some);
      return whole;
    };
    async function* endToEnd(some: readonly KeptFile[]) {
      for (const { id } of some) yield* files.pieces(id);
    }
    await run.step(done, 'file');
    while (!isZip) {
      const groups = grouped(parts);
      if (groups.length === 1) break;
      // Nothing gets shorter: two of them are already too heavy together.
      if (groups.length === parts.length) throw new JobFailed('too-large');
      const next: KeptFile[] = [];
      for (const group of groups)
        next.push(group.length > 1 ? await join(group, partEnd()) : (group[0] as KeptFile));
      parts = next;
      await run.step(done, 'file');
    }
    // Before the work of joining them, then again after it.
    const judgeAll = async () => {
      await judgeMaps();
      await planOf([]);
    };
    await judgeAll();
    const at = now();
    const told = warnings.size > 0 && { warnings: EXPORT_WARNINGS.filter((one) => warnings.has(one)) };
    const { output } = isZip ? ZIP : PDF;
    const { id } = await (isZip ? archive : join)(
      parts,
      new Date(at.getTime() + KEPT_MS),
      async (trx, { id: file_id, sha256 }) => {
        signal.throwIfAborted();
        const { definition: definition_id, revision } = plan;
        await trx
          .insertInto('exports')
          .values({
            ...{ id: deps.newId(), definition_id, output, author, revision, sha256 },
            ...{ created_at: at, file_id },
          })
          .execute();
        const detail = { output, revision };
        await audit(trx, { at, actor: author, action: 'export', target: definition_id, detail });
        // For the run that would only find the file.
        if (told)
          await trx
            .updateTable('jobs')
            .set({ result: JSON.stringify(told) })
            .where('id', '=', job)
            .execute();
      },
      // Again, at the last moment, with the whole file there: a threshold published meanwhile holds for all of it. What
      // is left is between this reading and the transaction that follows. The indicators last: they are the quickest.
      judgeAll,
    );
    return { ...told, file: id };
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

// As those of the application: a long path is refused by some systems.
const MAX_LETTERS = 60;
/**
 * In the order of the pages, which the number keeps in a folder. Two entities whose names are one in a file: their code
 * tells which. It stands for a name that is not seen, and is never cut.
 */
function filesOf(pages: readonly AtlasPage[]): string[] {
  const entities = pages.flatMap((page) => (page.kind === 'entity' ? [page.entity] : []));
  const shortOf = ({ name, code }: AtlasEntity) =>
    [...readable(name).trim()].slice(0, MAX_LETTERS).join('').trimEnd() || readable(code);
  const count = Map.groupBy(entities, (entity) => shortOf(entity).toLowerCase());
  return entities.map((entity, i) => {
    const short = shortOf(entity);
    const isAlone = count.get(short.toLowerCase())?.length === 1;
    const start = `${String(i + 1).padStart(3, '0')}-`;
    const end = `${isAlone ? '' : ` (${readable(entity.code)})`}.pdf`;
    return start + cutTo(short, MAX_NAME - Buffer.byteLength(start + end)) + end;
  });
}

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
