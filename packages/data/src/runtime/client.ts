import type { DataRequest, DataResult, Indicator } from '@mapstudio/core';
import { type LayerCapabilities, parseCapabilities } from '../planner/capabilities.ts';
import { DataError, type DataScope, MAX_ROWS, type PlannedQuery, planRequest } from '../planner/plan.ts';
import { type ComputeInput, columnsOf, compute, countOf, type Table } from './compute.ts';
import type { WorkerMessage } from './compute.worker.ts';
import { abortable, createRequester, type Json, objectOf } from './request.ts';
import type { TokenSource } from './token.ts';

/** Rejects or not when the signal aborts: its answer is then dropped. */
export type ComputeRunner = (input: ComputeInput, signal: AbortSignal) => Promise<DataResult>;
export type DataClientDeps = {
  tokens: TokenSource;
  // The portal and its federated servers, from the configuration. Any other server is asked without a token.
  trustedUrls: readonly string[];
  now: () => number;
  // By default, a Worker beyond MAX_INLINE_ROWS.
  compute?: ComputeRunner;
};
/** Once its signal aborts, a call sends nothing more and always rejects with `aborted`. */
export type DataClient = {
  /** What a layer can do, read again each time. */
  describe(layerUrl: string, signal: AbortSignal): Promise<LayerCapabilities>;
  /** Changes when the layer does: a part of the key of the cache, never to be shown. */
  fingerprint(indicator: Indicator, signal: AbortSignal): Promise<string>;
  run(indicator: Indicator, request: DataRequest, scope: DataScope, signal: AbortSignal): Promise<DataResult>;
};

const MAX_INLINE_ROWS = 2000;
// Masking over two groupings takes longer.
const MAX_INLINE_CROSSED_ROWS = 500;
const SLICE_ROWS = 20_000;
// For all the queries of one request: a layer whose answers never end must not hold the page.
const MAX_PAGES = 1000;

export const queryKey = (
  indicator: Indicator,
  request: DataRequest,
  scope: DataScope,
  fingerprint: string,
): readonly unknown[] => ['data', indicator, request, scope, fingerprint];

/** Copying 100,000 rows at once holds a slow page for 100 ms. */
async function sendInSlices(worker: Worker, input: ComputeInput, signal: AbortSignal) {
  const post = (message: WorkerMessage) => worker.postMessage(message);
  for (const [rank, table] of input.tables.entries()) {
    for (let from = 0; from < table.length; from += SLICE_ROWS) {
      post({ table: rank, rows: table.slice(from, from + SLICE_ROWS) });
      await new Promise((resolve) => setTimeout(resolve));
      if (signal.aborted) return;
    }
  }
  post({ input: { ...input, tables: [] } });
}
const runInWorker: ComputeRunner = async (input, signal) => {
  let worker: Worker | undefined;
  try {
    return await abortable(signal, () => {
      const started = new Worker(new URL('./compute.worker.ts', import.meta.url), { type: 'module' });
      worker = started;
      return new Promise<DataResult>((resolve, reject) => {
        started.onmessage = ({ data }) =>
          data.result ? resolve(data.result) : reject(new DataError(data.code, data.reason));
        started.onerror = started.onmessageerror = () => reject(new DataError('unexpected'));
        sendInSlices(started, input, signal).catch(() => reject(new DataError('unexpected')));
      });
    });
  } finally {
    worker?.terminate();
  }
};
const runByDefault: ComputeRunner = async (input, signal) => {
  const rows = input.tables.reduce((sum, table) => sum + table.length, 0);
  const most = input.request.splitBy ? MAX_INLINE_CROSSED_ROWS : MAX_INLINE_ROWS;
  return rows > most ? runInWorker(input, signal) : compute(input);
};

const isCut = (page: Json) =>
  page.exceededTransferLimit === true || objectOf(page.properties).exceededTransferLimit === true;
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
/** The date comes from the server. Null: it is not one that a result can hold. */
const updatedAt = ({ lastEditDate }: LayerCapabilities) =>
  lastEditDate !== null && lastEditDate >= 0 && lastEditDate < Date.UTC(10_000, 0, 1)
    ? new Date(lastEditDate).toISOString()
    : null;

export function createDataClient({
  tokens,
  trustedUrls,
  now,
  compute: runner = runByDefault,
}: DataClientDeps): DataClient {
  const send = createRequester(tokens, trustedUrls);
  // What the layers can do, in memory only. `fingerprint` reads it again each time.
  const known = new Map<string, LayerCapabilities>();

  const trimmed = (layerUrl: string) => layerUrl.replace(/\/+$/, '');
  const addressOf = ({ source }: Indicator) => trimmed(source.layerUrl);
  async function describe(url: string, signal: AbortSignal) {
    const layer = parseCapabilities(await send(url, {}, signal));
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
    if (counts.reduce((sum: number, rows) => sum + (rows ?? 0), 0) > MAX_ROWS)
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
        if (loaded > MAX_ROWS) throw new DataError('refused', 'too-many-rows');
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

  return {
    describe: (layerUrl, signal) => guarded(signal, (stop) => describe(trimmed(layerUrl), stop)),
    fingerprint: (indicator, signal) =>
      guarded(signal, async (stop) => {
        const url = addressOf(indicator);
        const layer = await describe(url, stop);
        if (layer.lastEditDate !== null) return `edited ${layer.lastEditDate}`;
        const params = {
          where: '1=1',
          returnGeometry: 'false',
          // As in the planner: without it some feature services refuse every query.
          ...([...layer.timeZones.values()].includes('unknown')
            ? { timeReferenceUnknownClient: 'true' }
            : {}),
        };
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
    run: (indicator, request, scope, signal) =>
      guarded(signal, async (stop) => {
        const url = addressOf(indicator);
        /** In a guard of its own: a reading that fails stops its other requests. */
        const read = (described?: LayerCapabilities) =>
          guarded(stop, async (inner) => {
            const layer = described ?? (await describe(url, inner));
            const plan = planRequest(indicator, request, layer, scope);
            if (plan.kind === 'refused') throw new DataError('refused', plan.reason);
            const tables = await load(url, layer, plan.queries, inner);
            const queriedAt = new Date(now()).toISOString();
            return { indicator, request, plan, tables, updatedAt: updatedAt(layer), queriedAt };
          });
        const input = await read(known.get(url)).catch((error: DataError) => {
          if (error.code !== 'changed') throw error;
          // Once only: a layer that is edited all the time must not hold the page.
          return read();
        });
        return abortable(stop, () => runner(input, stop));
      }),
  };
}
