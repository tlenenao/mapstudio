import {
  type DataRequest,
  type DataResult,
  type Entity,
  formatPeriodKey,
  type Indicator,
  type LayerThreshold,
  neutralRequest,
  ofFewRows,
  withPageThreshold,
  type ZoneShapes,
  type Zoning,
} from '@mapstudio/core';
import { bucketsOf, type DayRange } from '@mapstudio/core/schema';
import { type Member, type SharedGroup, sharedGroups } from '../disclosure/groups.ts';
import { admit, type Frame } from '../disclosure/page.ts';
import { type LayerCapabilities, parseCapabilities } from '../planner/capabilities.ts';
import { inOrder } from '../planner/filter-key.ts';
import {
  DataError,
  type DataScope,
  entityOf,
  MAX_ROWS,
  type PlannedQuery,
  planRequest,
  rangesOf,
} from '../planner/plan.ts';
import { zonesOf } from '../planner/zones.ts';
import { entitiesOf, entityQuery, MAX_ENTITIES } from '../zoning/entities.ts';
import type { ZoneExtent } from '../zoning/extent.ts';
import { type Basis, basisOf, normalise } from '../zoning/normalise.ts';
import { broader, type EntityRow, inside, pathTo } from '../zoning/reference.ts';
import {
  type ComputeInput,
  cellOf,
  columnsOf,
  compute,
  countOf,
  countsOf,
  isBlank,
  NONE,
  type Table,
} from './compute.ts';
import type { WorkerMessage } from './compute.worker.ts';
import { abortable, createRequester, isCut, type Json, objectOf } from './request.ts';
import type { TokenSource } from './token.ts';

/** Rejects or not when the signal aborts: its answer is then dropped. */
/** A failure to load it is one of the network: another try may bring it. */
const filterWriter = () =>
  import('../planner/filter.ts').catch(() => {
    throw new DataError('unreachable');
  });
export type ComputeRunner = (input: ComputeInput, signal: AbortSignal) => Promise<DataResult>;
export type DataClientDeps = {
  tokens: TokenSource;
  // The portal and its federated servers, from the configuration. Any other server is asked without a token.
  trustedUrls: readonly string[];
  now: () => number;
  // Of the whole catalogue: they hold for whatever is asked here, that of a page or not. Read at each question.
  thresholds: () => readonly LayerThreshold[];
  // Those of the configuration. Without them nothing is normalised, only everything is a reference, and no entity
  // is looked for.
  zonings?: readonly Zoning[];
  // By default, a Worker beyond MAX_INLINE_ROWS.
  compute?: ComputeRunner;
  // That one request may read. `MAX_ROWS` without it.
  maxRows?: number;
};
/** What tells the layer to watch. A zoning has no date. */
export type Dated = Pick<Indicator, 'source' | 'date'>;
/** Once its signal aborts, a call sends nothing more and always rejects with `aborted`. */
export type DataClient = {
  /** What a layer can do, read again each time. */
  describe(layerUrl: string, signal: AbortSignal): Promise<LayerCapabilities>;
  /** Changes when the layer does: a part of the key of the cache, never to be shown. */
  fingerprint(indicator: Dated, signal: AbortSignal): Promise<string>;
  /**
   * Normalised already, when the request has a `normaliseBy`. `keys`: of the groups to show, those of another
   * indicator, instead of the largest ones. `frame`: for an indicator with a threshold, what `judgePage` gives for
   * the whole page. Without it, the request is a page of its own.
   */
  run(
    indicator: Indicator,
    request: DataRequest,
    scope: DataScope,
    signal: AbortSignal,
    keys?: readonly string[],
    frame?: Frame | null,
  ): Promise<DataResult>;
  /** By name, in French, those without a code included. Read once for the session. */
  entities(zoning: Zoning, signal: AbortSignal): Promise<readonly EntityRow[]>;
  /**
   * The contours of the zones that the entity holds, or of the one that holds it. `around`: with its neighbours, to
   * show where it is. `projection`: null for that of the layer. A contour that cannot be drawn is left empty.
   */
  shapes(
    zoning: Zoning,
    within: Entity | null,
    projection: number | null,
    signal: AbortSignal,
    around?: boolean,
  ): Promise<ZoneShapes>;
  /** Where an entity is, in this projection. Read once for the session. */
  extent(zoning: Zoning, entity: Entity, wkid: number, signal: AbortSignal): Promise<ZoneExtent>;
  /**
   * The total of the same indicator over the wider entity that `request.reference` names, under its label. Null:
   * no reference is asked, the request is about no entity, or this one has nothing wider at that level.
   */
  reference(
    indicator: Indicator,
    request: DataRequest,
    scope: DataScope,
    signal: AbortSignal,
  ): Promise<DataResult | null>;
};

const MAX_INLINE_ROWS = 2000;
const SLICE_ROWS = 20_000;
// For all the queries of one request: a layer whose answers never end must not hold the page.
const MAX_PAGES = 1000;

export const queryKey = (
  indicator: Indicator,
  request: DataRequest,
  scope: DataScope,
  fingerprint: string,
  keys?: readonly string[],
  frame?: Frame | null,
): readonly unknown[] => [
  ...['data', indicator, { ...request, filter: inOrder(request.filter) }, scope, fingerprint],
  ...(keys || frame ? [keys ?? null] : []),
  ...(frame ? [frame] : []),
];
/** What a reference ignores. */
const forReference = (request: DataRequest): DataRequest => ({
  ...request,
  ...{ splitBy: null, with: [], spread: false, filter: inOrder(request.filter) },
});
/** `fingerprint`: that of the layer of the reference, which may have its own. */
export const referenceKey = (
  indicator: Indicator,
  request: DataRequest,
  scope: DataScope,
  fingerprint: string,
): readonly unknown[] => ['reference', indicator, forReference(request), scope, fingerprint];

/**
 * One work for all those who ask for the same thing at once: it only stops when the last of them leaves. `keep`: its
 * result serves for the session. A failure never does.
 */
function createShare<T>(keep: boolean) {
  const works = new Map<string, { result: Promise<T>; stop: AbortController; users: number }>();
  return async (key: string, signal: AbortSignal, start: (stop: AbortSignal) => Promise<T>): Promise<T> => {
    if (signal.aborted) throw new DataError('aborted');
    let work = works.get(key);
    if (!work) {
      const stop = new AbortController();
      work = { result: start(stop.signal), stop, users: 0 };
      works.set(key, work);
    }
    const { result, stop } = work;
    const forget = () => {
      if (works.get(key) === work) works.delete(key);
    };
    work.users++;
    try {
      const found = await abortable(signal, () => result);
      // Whoever leaves now, it is over.
      work.users = Number.POSITIVE_INFINITY;
      if (!keep) forget();
      return found;
    } catch (error) {
      if (--work.users === 0 || (error as DataError).code !== 'aborted') {
        stop.abort();
        forget();
      }
      throw error;
    }
  };
}

/** Copying 100,000 rows at once holds a slow page for 100 ms. */
async function sendInSlices(
  worker: Worker,
  tables: readonly Table[],
  last: WorkerMessage,
  signal: AbortSignal,
) {
  const post = (message: WorkerMessage) => worker.postMessage(message);
  for (const [rank, table] of tables.entries()) {
    for (let from = 0; from < table.length; from += SLICE_ROWS) {
      post({ table: rank, rows: table.slice(from, from + SLICE_ROWS) });
      await new Promise((resolve) => setTimeout(resolve));
      if (signal.aborted) return;
    }
  }
  post(last);
}
/** The result of a computation, or the entities, which come in slices. */
async function inWorker(tables: readonly Table[], last: WorkerMessage, signal: AbortSignal) {
  let worker: Worker | undefined;
  try {
    return await abortable(signal, () => {
      const started = new Worker(new URL('./compute.worker.ts', import.meta.url), { type: 'module' });
      worker = started;
      const entities: EntityRow[] = [];
      return new Promise<{ result: DataResult; entities: readonly EntityRow[] }>((resolve, reject) => {
        started.onmessage = ({ data }) => {
          if (data.entities) for (const one of data.entities) entities.push(one);
          else if (data.code) reject(new DataError(data.code, data.reason));
          else resolve({ result: data.result, entities });
        };
        started.onerror = started.onmessageerror = () => reject(new DataError('unexpected'));
        sendInSlices(started, tables, last, signal).catch(() => reject(new DataError('unexpected')));
      });
    });
  } finally {
    worker?.terminate();
  }
}
const runInWorker: ComputeRunner = async (input, signal) =>
  (await inWorker(input.tables, { input: { ...input, tables: [] } }, signal)).result;
const runByDefault: ComputeRunner = async (input, signal) => {
  const rows = input.tables.reduce((sum, table) => sum + table.length, 0);
  return rows > MAX_INLINE_ROWS ? runInWorker(input, signal) : compute(input);
};

function rowsOf(page: Json): Json[] {
  if (!Array.isArray(page.features)) throw new DataError('unexpected');
  return page.features.map((feature) => objectOf(objectOf(feature).attributes));
}
/** Keeps only what the computation reads. */
function project(row: Json, columns: readonly string[]): Table[number] {
  return Object.fromEntries(
    columns.map((column) => {
      const cell = Object.hasOwn(row, column) ? row[column] : undefined;
      if (typeof cell !== 'string' && typeof cell !== 'number' && cell !== null)
        throw new DataError('unexpected');
      return [column, cell];
    }),
  );
}
// As in the planner: without the second one some feature services refuse every query.
const everyRow = ({ timeZones }: LayerCapabilities): PlannedQuery['params'] => ({
  where: '1=1',
  returnGeometry: 'false',
  ...([...timeZones.values()].includes('unknown') ? { timeReferenceUnknownClient: 'true' } : {}),
});
/** The keys of the groups found, those that the result folds into the others included. */
function codesIn({ plan, tables }: ComputeInput): string[] {
  const codes = new Set<string>();
  for (const [rank, { groupFields }] of plan.queries.entries()) {
    const field = groupFields.find(({ role }) => role === 'dimension')?.field;
    if (field === undefined) continue;
    for (const row of tables[rank] ?? []) {
      const code = cellOf(row, field);
      codes.add(isBlank(code) ? NONE : String(code));
    }
  }
  return [...codes];
}
/** Whether the layer gave its percentiles for two parts of one group, without a code and with a blank one. */
const splitsBlank = ({ shape, measure, spread, groupFields }: PlannedQuery, table: Table = []) => {
  if (shape !== 'groups' || (measure.kind !== 'percentile' && !spread)) return false;
  const codes = groupFields.filter(({ role }) => role === 'dimension' || role === 'split');
  const names = table
    .map((row) => codes.map(({ field }) => cellOf(row, field)))
    .filter((cells) => cells.some(isBlank))
    .map((cells) => JSON.stringify(cells.map((cell) => (isBlank(cell) ? null : cell))));
  return new Set(names).size < names.length;
};
/** The date comes from the server. Null: it is not one that a result can hold. */
const updatedAt = ({ dataEditDate }: LayerCapabilities) =>
  dataEditDate !== null && dataEditDate >= 0 && dataEditDate < Date.UTC(10_000, 0, 1)
    ? new Date(dataEditDate).toISOString()
    : null;

export function createDataClient({
  tokens,
  trustedUrls,
  now,
  thresholds,
  zonings: configured,
  compute: runner = runByDefault,
  maxRows = MAX_ROWS,
}: DataClientDeps): DataClient {
  const zonings = configured ?? [];
  const send = createRequester(tokens, trustedUrls);
  // What the layers can do, in memory only. `fingerprint` reads it again each time.
  const known = new Map<string, LayerCapabilities>();
  // Those that announce percentiles, and fail to give them.
  const failing = new Set<string>();
  const shareLayer = createShare<LayerCapabilities>(false);
  // Whether they count the empty values of a field. Only what an empty value has shown.
  const countingEmpty = new Map<string, boolean>();
  const shareEmpty = createShare<boolean>(false);
  // Two blocks may ask for the same rows at once. What is shown is always read again.
  const shareRows = createShare<ComputeInput>(false);
  const shareEntities = createShare<readonly EntityRow[]>(true);
  const shareShapes = createShare<ZoneShapes>(false);
  const shareExtents = createShare<ZoneExtent>(true);

  const trimmed = (layerUrl: string) => layerUrl.replace(/\/+$/, '');
  const addressOf = ({ source }: Pick<Indicator, 'source'>) => trimmed(source.layerUrl);
  async function describe(url: string, signal: AbortSignal) {
    const json = await send(url, {}, signal);
    // Without the table of the time zones, the days would be others: nothing is read, and the block offers to try again.
    const zones = await zonesOf(json).catch(() => {
      throw new DataError('unreachable');
    });
    const read = parseCapabilities(json, zones);
    const layer = failing.has(url) ? { ...read, percentiles: false } : read;
    known.set(url, layer);
    return layer;
  }

  /** One failure stops the other requests, and nothing comes out after a cancellation. */
  async function guarded<T>(signal: AbortSignal, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const stop = new AbortController();
    try {
      const result = await work(AbortSignal.any([signal, stop.signal]));
      if (!signal.aborted) return result;
    } catch (error) {
      if (!signal.aborted) throw error instanceof DataError ? error : new DataError('unexpected');
    } finally {
      stop.abort();
    }
    throw new DataError('aborted');
  }

  async function load(
    url: string,
    layer: LayerCapabilities,
    queries: readonly PlannedQuery[],
    signal: AbortSignal,
    most = maxRows,
  ): Promise<Table[]> {
    const count = async ({ params }: PlannedQuery) => {
      const {
        outFields: _,
        orderByFields: __,
        outStatistics: ___,
        groupByFieldsForStatistics: ____,
        ...rest
      } = params;
      return countOf(
        project(await send(`${url}/query`, { ...rest, returnCountOnly: 'true' }, signal), ['count']),
        'count',
      );
    };
    const counts = await Promise.all(queries.map((query) => (query.shape === 'rows' ? count(query) : null)));
    if (counts.reduce((sum: number, rows) => sum + (rows ?? 0), 0) > most)
      throw new DataError('refused', 'too-many-rows');

    let pages = 0;
    let loaded = 0;
    const read = async (query: PlannedQuery, index: number) => {
      const expected = counts[index] ?? null;
      const columns = columnsOf(query);
      const table: Table[number][] = [];
      const ids = new Set<string>();
      let full = false;
      for (let more = true; more; ) {
        if (++pages > MAX_PAGES) throw new DataError('refused', 'too-many-rows');
        const next = table.length > 0 ? { resultOffset: String(table.length) } : {};
        const page = await send(`${url}/query`, { ...query.params, ...next }, signal);
        const rows = rowsOf(page);
        loaded += rows.length;
        if (loaded > most) throw new DataError('refused', 'too-many-rows');
        for (const row of rows) {
          table.push(project(row, columns));
          const id = expected === null ? query.groupFields.map(({ field }) => field) : [layer.objectIdField];
          ids.add(JSON.stringify(Object.values(project(row, id))));
        }
        more = isCut(page);
        full ||= more || rows.length >= layer.maxRecordCount;
        if (more && !(expected === null ? layer.aggregatedPagination : layer.pagination))
          throw new DataError('refused', 'no-pagination');
        if (more && rows.length === 0) throw new DataError('unexpected');
        if (expected !== null && ids.has('[null]')) throw new DataError('unexpected');
        // A row given twice would hide a missing one.
        if (expected !== null && (ids.size < table.length || table.length > expected))
          throw new DataError('changed');
      }
      if (expected !== null && table.length !== expected) throw new DataError('changed');
      // Some layers cut a list without saying so, and a group can move from one page to another. Only a list that
      // fills a page can be cut.
      if (query.shape === 'groups' && full) {
        const rows = table.reduce((sum, row) => sum + countOf(row, 'n'), 0);
        if (ids.size < table.length || rows !== (await count(query))) throw new DataError('changed');
      }
      return table;
    };
    return Promise.all(queries.map(read));
  }

  /** Once more if the layer changes meanwhile, but only once: one that is edited all the time must not hold the page. */
  async function reading<T>(
    url: string,
    stop: AbortSignal,
    work: (layer: LayerCapabilities, inner: AbortSignal) => Promise<T>,
  ): Promise<T> {
    /** In a guard of its own: a reading that fails stops its other requests. */
    const read = (layerOf: (inner: AbortSignal) => LayerCapabilities | Promise<LayerCapabilities>) =>
      guarded(stop, async (inner) => work(await layerOf(inner), inner));
    return read((inner) => known.get(url) ?? shareLayer(url, inner, (shared) => describe(url, shared))).catch(
      (error: DataError) => {
        if (error.code !== 'changed') throw error;
        return read((inner) => describe(url, inner));
      },
    );
  }
  /**
   * Whether the server counts the empty values of a field too, as it does for the data of a file: a mean would be
   * wrong without a sign. Only asked of a layer without percentiles: a file has none. Kept once an empty value has
   * shown it: before that, the first one may come later.
   */
  const countsEmpty = (url: string, layer: LayerCapabilities, field: string, signal: AbortSignal) => {
    const name = `${url} ${field}`;
    return (
      countingEmpty.get(name) ??
      shareEmpty(name, signal, async (stop) => {
        const count = (onStatisticField: string, outStatisticFieldName: string) => ({
          ...{ statisticType: 'count', onStatisticField, outStatisticFieldName },
        });
        const outStatistics = JSON.stringify([count(layer.objectIdField, 'n'), count(field, 'c')]);
        const params = { ...everyRow(layer), where: `(${field} IS NULL)`, outStatistics };
        const [row] = rowsOf(await send(`${url}/query`, params, stop));
        if (!row || countOf(project(row, ['n']), 'n') === 0) return false;
        const counts = countOf(project(row, ['c']), 'c') > 0;
        countingEmpty.set(name, counts);
        return counts;
      })
    );
  };
  /** The tables of these queries, whose `c` never counts an empty value. */
  async function loadCounted(
    url: string,
    layer: LayerCapabilities,
    queries: readonly PlannedQuery[],
    signal: AbortSignal,
  ): Promise<Table[]> {
    const fieldOf = ({ shape, measure }: PlannedQuery) =>
      shape === 'rows' || ['count', 'distinct', 'percentile', 'rate'].includes(measure.kind)
        ? null
        : (measure as { field: string }).field;
    const fields = layer.percentiles
      ? []
      : [...new Set(queries.map(fieldOf))].filter((field) => field !== null);
    const counting = await Promise.all(fields.map((field) => countsEmpty(url, layer, field, signal)));
    const wrong = fields.filter((_, rank) => counting[rank]);
    const again = queries.filter((query) => wrong.includes(fieldOf(query) ?? ''));
    // The same groups, over the rows that have a value: their `n` is the `c` that was asked for.
    const filled = again.map((query): PlannedQuery => {
      const { where, outStatistics = '[]' } = query.params;
      const rows = JSON.parse(outStatistics).filter((one: Json) => one.outStatisticFieldName === 'n');
      const params = {
        ...query.params,
        ...{
          where: `${where === '1=1' ? '' : `${where} AND `}(${fieldOf(query)} IS NOT NULL)`,
          outStatistics: JSON.stringify(rows),
        },
      };
      return { ...query, measure: { kind: 'count' }, params };
    });
    const tables = await load(url, layer, [...queries, ...filled], signal);
    return queries.map((query, rank) => {
      const table = tables[rank] ?? [];
      const at = again.indexOf(query);
      if (at < 0) return table;
      const nameOf = (row: Table[number]) =>
        JSON.stringify(query.groupFields.map(({ field }) => cellOf(row, field)));
      const counts = new Map(
        (tables[queries.length + at] ?? []).map((row) => [nameOf(row), countOf(row, 'n')] as const),
      );
      const counted = table.map((row) => ({ ...row, c: counts.get(nameOf(row)) ?? 0 }));
      const isWhole = counted.filter((row) => counts.has(nameOf(row))).length === counts.size;
      // Between the two answers.
      if (!isWhole || counted.some((row) => row.c > countOf(row, 'n'))) throw new DataError('changed');
      return counted;
    });
  }
  function gather(
    indicator: Indicator,
    asked: DataRequest,
    scope: DataScope,
    signal: AbortSignal,
  ): Promise<ComputeInput> {
    const url = addressOf(indicator);
    // Said in one way, and without what changes nothing to the rows.
    const { entity: _, period = scope.period, ...rest } = asked;
    const request: DataRequest = {
      ...rest,
      ...{ entity: entityOf(asked, scope), period },
      ...{ with: [], reference: null, normaliseBy: null, filter: inOrder(asked.filter) },
    };
    const { today, timeZone } = scope;
    const key = JSON.stringify([indicator, request, today, timeZone]);
    return shareRows(key, signal, (stop) =>
      reading(url, stop, async (layer, inner) => {
        const writer = request.filter && (await filterWriter());
        const planFor = (able: LayerCapabilities) => {
          const plan = planRequest(indicator, request, able, scope, writer);
          if (plan.kind === 'refused') throw new DataError('refused', plan.reason, plan.about);
          return plan;
        };
        type Read = Pick<ComputeInput, 'plan' | 'tables'>;
        const read = async (able: LayerCapabilities): Promise<Read> => {
          const plan = planFor(able);
          const tables = await loadCounted(url, able, plan.queries, inner);
          // Two percentiles cannot be merged: from the rows.
          return plan.queries.some((query, rank) => splitsBlank(query, tables[rank]))
            ? read({ ...able, percentiles: false })
            : { plan, tables };
        };
        const { plan, tables } = await read(layer).catch(async (error: DataError) => {
          const asked = planFor(layer).queries.some(({ params }) =>
            params.outStatistics?.includes('PERCENTILE'),
          );
          if (error.code !== 'query' || !asked) throw error;
          const able = { ...layer, percentiles: false };
          const found = await read(able);
          failing.add(url);
          known.set(url, able);
          return found;
        });
        const queriedAt = new Date(now()).toISOString();
        const { domains } = layer;
        return { indicator, request, plan, tables, domains, updatedAt: updatedAt(layer), queriedAt };
      }),
    );
  }
  const computed = (input: ComputeInput, stop: AbortSignal) => abortable(stop, () => runner(input, stop));

  const entities = (zoning: Zoning, signal: AbortSignal) =>
    shareEntities(JSON.stringify(zoning), signal, (stop) => {
      const url = addressOf(zoning);
      return reading(url, stop, async (layer, inner) => {
        const query = entityQuery(zoning, layer, everyRow(layer));
        const [found = []] = await load(url, layer, [query], inner, MAX_ENTITIES);
        // The service has no `Worker`.
        if (found.length <= MAX_INLINE_ROWS || typeof Worker === 'undefined')
          return entitiesOf(zoning, found);
        return (await inWorker([found], { zoning }, inner)).entities;
      }).catch((error: DataError) => {
        // The figures may be allowed, and a shorter period would change nothing.
        if (error.reason === 'too-many-rows') throw new DataError('refused', 'too-many-entities');
        throw error.code === 'denied' ? new DataError('denied', 'entities-denied') : error;
      });
    });
  const tablesOf = async (path: readonly Zoning[], stop: AbortSignal) =>
    new Map(await Promise.all(path.map(async (one) => [one.id, await entities(one, stop)] as const)));
  /** The entities of a zoning that are in this one, or all of them. */
  async function entitiesIn(zoning: Zoning, entity: Entity | null, stop: AbortSignal) {
    const path = entity ? pathTo(zoning.id, entity.level, zonings) : [];
    if (entity && path?.length) return inside(entity.code, path, await tablesOf(path, stop));
    const all = await entities(zoning, stop);
    return entity ? all.filter(({ code }) => code === entity.code) : all;
  }
  /** Nothing is counted for one that is gone, or whose code changed: that zero would be read as a real figure. */
  async function find(entity: Entity | null, stop: AbortSignal): Promise<void> {
    if (!entity || !configured) return;
    const zoning = zonings.find(({ id }) => id === entity.level);
    const rows = zoning ? await entities(zoning, stop) : [];
    if (!rows.some(({ code }) => code !== '' && code === entity.code))
      throw new DataError('refused', 'unknown-entity');
  }
  function dividedBy(indicator: Indicator, request: DataRequest, entity: Entity | null) {
    if (request.normaliseBy === null) return null;
    const basis = basisOf(indicator, request, entity, zonings);
    if (!basis) throw new DataError('refused', 'not-normalisable');
    return basis;
  }

  /** The codes of the zoning found in the data of an entity: some may be missing from its table. */
  async function codesOf(
    indicator: Indicator,
    request: DataRequest,
    { zoning, field }: Basis,
    scope: DataScope,
    stop: AbortSignal,
  ) {
    // Those of the indicator stay, for the filter. No identifier has a space.
    const codes = { id: 'the codes', name: zoning.singular, field, zoning: null };
    const dimensions = [codes, ...indicator.dimensions];
    const groupBy = { kind: 'dimension', dimension: codes.id, limit: 2 } as const;
    return codesIn(await gather({ ...indicator, dimensions }, { ...request, groupBy }, scope, stop));
  }

  /** The members of the grouping of a page, in an order that says nothing: the same for everyone. */
  async function membersOf(
    { groupBy }: Frame,
    period: DayRange,
    entity: Entity | null,
    stop: AbortSignal,
  ): Promise<Member[]> {
    if (groupBy?.kind === 'time')
      return bucketsOf(period, groupBy.unit).map(({ key }) => ({ key, name: formatPeriodKey(key) }));
    // Every row has a place, or the total would tell how many have none.
    const outside = { key: NONE, name: 'Non renseigné ou hors liste' };
    if (!groupBy) return [outside];
    const { zoning: level, values = [] } = groupBy;
    if (level === null)
      return [
        ...values.filter(({ code }) => !isBlank(code)).map(({ code, label }) => ({ key: code, name: label })),
        outside,
      ];
    const zoning = zonings.find(({ id }) => id === level);
    if (!zoning) throw new DataError('refused', 'protected-list');
    const isApart = entity !== null && pathTo(level, entity.level, zonings) === null;
    const rows = await entitiesIn(zoning, isApart ? null : entity, stop);
    // The rows without a code are outside, and so is a zone that has none: nothing can be its own.
    return [...rows.filter(({ code }) => code).map(({ code, name }) => ({ key: code, name })), outside];
  }
  /** The groups that are safe for the whole page, counted for all the conditions that it asks. */
  async function groupsFor(
    indicator: Indicator,
    frame: Frame,
    scope: DataScope,
    stop: AbortSignal,
  ): Promise<SharedGroup[] | null> {
    const { conditions, groupBy, compare } = frame;
    const named = conditions.filter(Boolean);
    const sets = [
      ...(conditions.includes('') ? [[]] : []),
      ...named.map((one) => [one]),
      ...(named.length > 1 ? [named] : []),
    ];
    const by = groupBy?.kind === 'dimension' ? groupBy.field : null;
    const request: DataRequest = {
      ...neutralRequest(),
      ...{ indicator: `${indicator.id}@${indicator.version}`, compare },
      groupBy:
        by !== null
          ? { kind: 'dimension', dimension: 'members', limit: 2 }
          : groupBy?.kind === 'time'
            ? groupBy
            : { kind: 'none' },
    };
    const [listed, inputs] = await Promise.all([
      membersOf(frame, rangesOf(indicator, request, scope).period, scope.entity, stop),
      Promise.all(
        sets.map((of) => {
          const { where: _, ...plain } = indicator;
          const counted: Indicator = {
            ...plain,
            ...(of.length > 0 && { where: of.join(' AND ') }),
            measure: { kind: 'count' },
            dimensions: by === null ? [] : [{ id: 'members', name: 'members', field: by, zoning: null }],
          };
          return gather(counted, request, scope, stop);
        }),
      ),
    ]);
    // A code that the public list does not name has the name that the layer gives to everyone.
    const domain = by === null ? undefined : inputs[0]?.domains?.get(by);
    const members = listed.map(({ key, name }) => ({
      key,
      name: name === key ? domain?.get(key)?.trim() || key : name,
    }));
    const keys = members.map(({ key }) => key);
    const tables = sets.map((of, i) => ({ of, counts: countsOf(inputs[i] as ComputeInput, keys) }));
    return sharedGroups(conditions, tables, members, indicator.disclosureThreshold ?? Number.NaN);
  }

  return {
    describe: (layerUrl, signal) => guarded(signal, (stop) => describe(trimmed(layerUrl), stop)),
    fingerprint: (indicator, signal) =>
      guarded(signal, async (stop) => {
        const url = addressOf(indicator);
        const layer = await describe(url, stop);
        if (layer.lastEditDate !== null) return `edited ${layer.lastEditDate}`;
        const params = everyRow(layer);
        const date = indicator.date?.field;
        if (!layer.statistics || date === undefined || !layer.fields.has(date)) {
          const answer = await send(`${url}/query`, { ...params, returnCountOnly: 'true' }, stop);
          return `rows ${countOf(project(answer, ['count']), 'count')}`;
        }
        const outStatistics = JSON.stringify([
          { statisticType: 'count', onStatisticField: layer.objectIdField, outStatisticFieldName: 'n' },
          { statisticType: 'max', onStatisticField: date, outStatisticFieldName: 'latest' },
        ]);
        const [row = {}] = rowsOf(await send(`${url}/query`, { ...params, outStatistics }, stop));
        const cells = project(row, ['n', 'latest']);
        return `rows ${countOf(cells, 'n')}, latest ${cells.latest}`;
      }),
    run: (received, request, scope, signal, keys, frame = null) =>
      guarded(signal, async (stop) => {
        const [raised = received] = withPageThreshold(
          [{ indicator: received, spread: request.spread }],
          thresholds(),
        );
        const few = ofFewRows(received, request.filter, thresholds());
        if (few) throw new DataError('refused', few === 'filter' ? 'protected-request' : 'protected-measure');
        const isFree = raised.disclosureThreshold === null;
        const judged = isFree ? null : admit(frame, { indicator: raised, request }, scope);
        if (judged && 'reason' in judged) throw new DataError('refused', judged.reason);
        // What the page was judged with holds this request already.
        if (judged && frame && JSON.stringify(judged.frame) !== JSON.stringify(frame))
          throw new DataError('unexpected');
        // Names come from the public list, not from the rows.
        const dimensions = raised.dimensions.map(({ labelField: _, ...one }) => one);
        const indicator = judged ? { ...raised, dimensions } : raised;

        const entity = entityOf(request, scope);
        const basis = dividedBy(indicator, request, entity);
        const [input, rows, shared] = await Promise.all([
          gather(indicator, request, scope, stop),
          basis && entitiesIn(basis.zoning, entity, stop),
          judged ? groupsFor(indicator, judged.frame, scope, stop) : undefined,
          find(entity, stop),
        ]);
        const result = await computed(
          { ...input, ...(keys && { keys }), ...(shared !== undefined && { shared }) },
          stop,
        );
        if (!basis || !rows) return result;
        const one = basis.each ? null : (entity?.code ?? null);
        // With a threshold, codes that the table does not have are not said to be there. The others can be divided
        // if nothing but listed entities is among them, and that is only said of a group that is empty for the page.
        const rest = shared?.find(({ key }) => key === NONE);
        const isEmpty = !!rest && Object.values(rest.counts).every((count) => count === 0);
        return normalise(
          ...([result, rows, basis.denominator, one] as const),
          judged ? (isEmpty ? [] : [NONE]) : codesIn(input),
        );
      }),
    entities,
    shapes: (zoning, within, projection, signal, around = false) =>
      shareShapes(JSON.stringify([zoning, within, projection, around]), signal, (stop) =>
        guarded(stop, async (inner) => {
          // On demand: few pages have a map.
          const { aimOf, readShapes } = await import('../zoning/shapes.ts').catch(() => {
            throw new DataError('unreachable');
          });
          const aim = await aimOf(zoning, within, around, zonings, (path) => tablesOf(path, inner));
          const url = addressOf(zoning);
          return reading(url, inner, (layer, own) =>
            readShapes({ zoning, aim, projection }, layer, everyRow(layer), (params, room) =>
              send(`${url}/query`, params, own, room),
            ),
          );
        }),
      ),
    extent: (zoning, { code, level }, wkid, signal) =>
      shareExtents(JSON.stringify([zoning, code, wkid]), signal, (stop) =>
        guarded(stop, async (inner) => {
          const { readExtent } = await import('../zoning/extent.ts').catch(() => {
            throw new DataError('unreachable');
          });
          const url = addressOf(zoning);
          return reading(url, inner, (layer, own) =>
            readExtent({ zoning, entity: { code, level }, wkid }, layer, everyRow(layer), (params) =>
              send(`${url}/query`, params, own),
            ),
          );
        }),
      ),
    reference: (asked, received, scope, signal) =>
      guarded(signal, async (stop) => {
        if (received.reference === null) return null;
        const [indicator = asked] = withPageThreshold([{ indicator: asked, spread: false }], thresholds());
        // The rest of a wider entity is a number that the page does not show.
        if (indicator.disclosureThreshold !== null) throw new DataError('refused', 'protected-reference');
        const request: DataRequest = { ...forReference(received), reference: null, normaliseBy: null };
        const own = entityOf(request, scope);
        if (!own) return null;
        const found = indicator.references.find(({ id }) => id === received.reference);
        if (!found) throw new DataError('refused');
        const { label: name, level } = found;
        let wide: Entity | null = null;
        if (level !== null) {
          const path = pathTo(own.level, level, zonings);
          wide = path && broader(own, level, zonings, await tablesOf(path, stop));
          if (!wide) return null;
        }
        const basis = dividedBy(indicator, forReference(received), own);
        const there = { ...indicator, name, source: found.source ?? indicator.source };
        // One value to compare with: groups would not be the same at another scale.
        const whole: DataRequest = { ...request, entity: wide, groupBy: { kind: 'none' } };
        const [total, rows, codes] = await Promise.all([
          gather(there, whole, scope, stop).then((input) => computed(input, stop)),
          basis && entitiesIn(basis.zoning, wide, stop),
          basis && codesOf(there, whole, basis, scope, stop),
        ]);
        return basis && rows && codes ? normalise(total, rows, basis.denominator, null, codes) : total;
      }),
  };
}
