import type FeatureLayer from '@arcgis/core/layers/FeatureLayer.js';
import type MapView from '@arcgis/core/views/MapView.js';
import type { Bin, LayerFacts, Renderer, Statistics, StatisticsRequest } from '@mapstudio/core';
import { MapError, mapError } from './errors.ts';
import { answersOfNow, onAnswer } from './session.ts';
import { plainAddress } from './state.ts';
import { type OpenMap, viewOf } from './view.ts';

/** The layer of an open map whose values are read. */
export type StatisticsSource = {
  key: string;
  /**
   * What the policies say of this layer: whether `policyProblems` has nothing against it. Called before each question,
   * even one whose answer is known. False: nothing is asked, and the question fails with `forbidden`.
   */
  mayRead: (layer: LayerFacts) => boolean;
};
type Value = Pick<StatisticsRequest, 'field' | 'normalise'>;
type Range = { min: number; max: number };
type Reading = {
  layer: FeatureLayer;
  view: MapView;
  signal: AbortSignal;
  /** The name of a field, as the layer writes it. */
  named(field: string | null, isNumber?: boolean): string;
  /** Asks only what is not known yet. */
  once<T>(question: readonly unknown[], ask: () => Promise<T>): Promise<T>;
};

const BINS = 30;
// The SDK keeps six decimals of a limit.
const NARROWEST = 1e-4;

async function read<T>(
  map: OpenMap,
  source: StatisticsSource,
  signal: AbortSignal,
  work: (reading: Reading) => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  const { key, mayRead } = source;
  const facts = map.layers().find((layer) => layer.key === key);
  if (!facts) throw new MapError('not-found', key);
  if (!mayRead(facts)) throw new MapError('forbidden', key, 'policy');
  const view = viewOf(map);
  const layer = view.map?.findLayerById(key) as FeatureLayer | null | undefined;
  const { url, fields } = facts;
  if (layer?.type !== 'feature' || !url) throw new MapError('unsupported', key);
  // Those of another person are in another list.
  const answers = answersOfNow();
  // With the filter that the map has now.
  const rowsOf = () => JSON.stringify([url, layer.createQuery()]);
  const rows = rowsOf();
  const isSame = () => viewOf(map) === view && rowsOf() === rows;
  let failure: unknown;
  const stopListening = onAnswer((address, _query, error) => {
    // The drawing gives up some of its requests when the map moves.
    if (!error || (error as Error).name === 'AbortError') return;
    if (plainAddress(address, null)?.startsWith(`${url}/`)) failure ??= error;
  });
  try {
    const found = await work({
      ...{ layer, view, signal },
      named(field, isNumber = true) {
        const known = fields.find(({ name }) => name.toLowerCase() === field?.toLowerCase());
        if (!known || known.kind === 'date' || (isNumber && known.kind !== 'number'))
          throw new MapError('unsupported', key, 'wrong field');
        return known.name;
      },
      // ponytail: two questions at the same time are two requests. To share when a screen does so.
      async once<T>(question: readonly unknown[], ask: () => Promise<T>) {
        const name = rows + JSON.stringify(question);
        if (answers.has(name)) return answers.get(name) as T;
        const answer = await ask();
        signal.throwIfAborted();
        // The SDK then looks at the view, or finds no value, and does not say it.
        if (failure) throw failure;
        if (isSame()) answers.set(name, answer);
        return answer;
      },
    });
    signal.throwIfAborted();
    // Another filter came meanwhile.
    return isSame() ? found : await read(map, source, signal, work);
  } catch (error) {
    signal.throwIfAborted();
    // What the SDK says then is that it has no view.
    if (failure) throw mapError(failure, key);
    const { name = '' } = error as Partial<Error>;
    throw /:(not-supported|invalid|insufficient)/.test(name)
      ? new MapError('unsupported', key)
      : mapError(error, key);
  } finally {
    stopListening();
  }
}

function finite(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new MapError('unreachable', null, 'not a number');
  return value;
}
const valueIn = ({ named }: Reading, { field, normalise }: Value) => ({
  field: named(field),
  ...(normalise && {
    normalizationType: 'field' as const,
    normalizationField: named(normalise.field),
  }),
});
/** Null: every value is missing. */
function extentOf(reading: Reading, wanted: Value): Promise<(Range & { count: number }) | null> {
  const { layer, signal, once } = reading;
  const value = valueIn(reading, wanted);
  return once(['range', value], async () => {
    const { default: summaryStatistics } = await import(
      '@arcgis/core/smartMapping/statistics/summaryStatistics.js'
    );
    const outStatisticTypes = { include: ['min', 'max', 'count'] as ('min' | 'max' | 'count')[] };
    // Never with the view: the SDK would use what it shows when the server fails.
    const { count, min, max } = await summaryStatistics({ layer, signal, ...value, outStatisticTypes });
    return finite(count) === 0 ? null : { min: finite(min), max: finite(max), count: finite(count) };
  });
}
async function rangeOf(reading: Reading, wanted: Value): Promise<Range | null> {
  const extent = await extentOf(reading, wanted);
  return extent && { min: extent.min, max: extent.max };
}

async function limitsOf(
  reading: Reading,
  { method, classes: numClasses, ...wanted }: StatisticsRequest,
  { min, max }: Range,
): Promise<number[]> {
  // Those that the author moves by hand ask for nothing.
  if (method === 'manual' || min === max) return [];
  const { layer, signal, once } = reading;
  if (max - min < NARROWEST) throw new MapError('unsupported', null, 'values too close');
  const value = valueIn(reading, wanted);
  return once(['limits', value, method, numClasses], async () => {
    const { default: classBreaks } = await import('@arcgis/core/smartMapping/statistics/classBreaks.js');
    const { classBreakInfos } = await classBreaks({
      ...{ layer, signal, ...value, classificationMethod: method, numClasses },
    });
    return classBreakInfos.slice(0, -1).map(({ maxValue }) => finite(maxValue));
  });
}

async function categoriesOf({ layer, signal, named, once }: Reading, wanted: string | null) {
  const field = named(wanted, false);
  return once(['values', field], async () => {
    const { default: uniqueValues } = await import('@arcgis/core/smartMapping/statistics/uniqueValues.js');
    const { uniqueValueInfos } = await uniqueValues({ layer, field, signal });
    // The server cuts its answer there, in no order: the most frequent value is perhaps not in it.
    if (uniqueValueInfos.length >= (layer.capabilities?.query.maxRecordCount ?? Number.POSITIVE_INFINITY))
      throw new MapError('unsupported', null, 'too many values');
    return uniqueValueInfos.map(({ value, count }) => ({ value: value ?? '', count: finite(count) }));
  });
}

// Both depend on the scale of the view, and the heat on what it shows: a density has no other meaning.
async function densityOf(reading: Reading, { type, field: wanted }: StatisticsRequest): Promise<Statistics> {
  const { layer, view, signal, named, once } = reading;
  const field = wanted === null ? null : named(wanted);
  const isEmpty =
    field === null
      ? (await once(['count'], () => layer.queryFeatureCount(layer.createQuery() as never, { signal }))) === 0
      : (await rangeOf(reading, { field, normalise: null })) === null;
  if (isEmpty) return { kind: 'none' };
  return once([type, field, view.viewpoint], async (): Promise<Statistics> => {
    if (type === 'heatmap') {
      const { createRenderer } = await import('@arcgis/core/smartMapping/renderers/heatmap.js');
      const { default: FeatureFilter } = await import('@arcgis/core/layers/support/FeatureFilter.js');
      // Without a filter, the SDK looks at a few places of the drawing: a density ten times too low, and 0 for a field
      // that the drawing did not load.
      // ponytail: one page of points when they are not all loaded. To read more, one query for each page.
      const filter = new FeatureFilter({ geometry: view.extent });
      // Without a point in view, the density is that of the SDK by default.
      const { renderer } = await createRenderer({ layer, view, signal, filter, ...(field && { field }) });
      const { radius, maxDensity } = renderer;
      return { kind: 'heat', radius: finite(radius), maxDensity: finite(maxDensity) };
    }
    const { createRenderer } = await import('@arcgis/core/smartMapping/renderers/dotDensity.js');
    const { renderer } = await createRenderer({
      ...{ layer, view, signal, attributes: [{ field: field as string }] },
      outlineOptimizationEnabled: false,
    });
    return { kind: 'dots', perDot: finite(renderer.dotValue) };
  });
}

const NONE = { min: Number.NaN, max: Number.NaN };
async function answerTo(reading: Reading, request: StatisticsRequest): Promise<Statistics> {
  const { type, field, second, normalise } = request;
  switch (type) {
    case 'single':
      return { kind: 'none' };
    case 'categories': {
      const values = await categoriesOf(reading, field);
      return values.every(({ value }) => `${value}`.trim() === '')
        ? { kind: 'none' }
        : { kind: 'values', values };
    }
    case 'classes': {
      const range = await rangeOf(reading, { field, normalise });
      return range
        ? { kind: 'classes', limits: await limitsOf(reading, request, range), ...range }
        : { kind: 'none' };
    }
    case 'gradient':
    case 'size': {
      const range = await rangeOf(reading, { field, normalise });
      return range ? { kind: 'range', ...range } : { kind: 'none' };
    }
    case 'color-size': {
      const [size, color] = await Promise.all([
        rangeOf(reading, { field, normalise: null }),
        rangeOf(reading, { field: second, normalise }),
      ]);
      // `resolve` draws the sizes alone in the colour of what is missing.
      return size ? { kind: 'two-ranges', size, color: color ?? NONE } : { kind: 'none' };
    }
    case 'dot-density':
    case 'heatmap':
      return densityOf(reading, request);
  }
}

/**
 * What a style needs to know of a layer, with the filter that the map has now, and whatever it shows, but for a heat.
 * To ask once the person is calm. Once `signal` is aborted its requests end, and nothing comes.
 */
export const statisticsOf = (
  map: OpenMap,
  source: StatisticsSource,
  request: StatisticsRequest,
  signal: AbortSignal,
): Promise<Statistics> => read(map, source, signal, (reading) => answerTo(reading, request));

/** How many features have each value: of the field, or divided as the drawing does it. Empty: no value at all. */
export const binsOf = (
  map: OpenMap,
  source: StatisticsSource,
  wanted: Value,
  signal: AbortSignal,
): Promise<Bin[]> =>
  read(map, source, signal, async (reading) => {
    const extent = await extentOf(reading, wanted);
    if (!extent) return [];
    const { min, max, count } = extent;
    // The SDK would put it in no bin.
    if (min === max) return [{ from: min, to: max, count }];
    const { layer, once } = reading;
    const value = valueIn(reading, wanted);
    return once(['bins', value], async () => {
      const { default: histogram } = await import('@arcgis/core/smartMapping/statistics/histogram.js');
      const { bins } = await histogram({
        ...{ layer, signal, ...value, numBins: BINS, minValue: min, maxValue: max },
      });
      return bins.map(({ minValue, maxValue, count }) => ({
        ...{ from: finite(minValue), to: finite(maxValue), count: finite(count) },
      }));
    });
  });

/**
 * How many features each class of a drawing has: a centre, or a limit by hand, may leave one empty. By the server, for
 * the SDK gives a class to a feature without a denominator.
 */
export const countsOf = (
  map: OpenMap,
  source: StatisticsSource,
  { field, normalizationField, minValue, classBreakInfos }: Extract<Renderer, { type: 'classBreaks' }>,
  signal: AbortSignal,
): Promise<number[]> =>
  read(map, source, signal, ({ layer, named, once }) => {
    const [own, by] = [named(field), normalizationField ? named(normalizationField) : null];
    const value = by ? `CASE WHEN ${by} <> 0 THEN CAST(${own} AS FLOAT) / ${by} ELSE NULL END` : own;
    const limits = classBreakInfos.map(({ classMaxValue }) => classMaxValue);
    const outStatistics = limits.map((limit, i) => {
      const above = i > 0 ? `> ${limits[i - 1]}` : minValue === undefined ? 'IS NOT NULL' : `>= ${minValue}`;
      return {
        statisticType: 'sum' as const,
        onStatisticField: `CASE WHEN (${value}) ${above} AND (${value}) <= ${limit} THEN 1 ELSE 0 END`,
        outStatisticFieldName: `class_${i}`,
      };
    });
    return once(['counts', outStatistics], async () => {
      // The types of the SDK refuse its own query under `exactOptionalPropertyTypes`.
      const query = Object.assign(layer.createQuery(), { outStatistics, sqlFormat: 'standard' }) as never;
      const { features } = await layer.queryFeatures(query, { signal });
      // Some databases write the names in capitals.
      const found = Object.fromEntries(
        Object.entries(features[0]?.attributes ?? {}).map(([name, sum]) => [name.toLowerCase(), sum]),
      );
      // Null: the sum of no row. What is not there is a failure.
      return limits.map((_, i) => (found[`class_${i}`] === null ? 0 : finite(found[`class_${i}`])));
    });
  });
