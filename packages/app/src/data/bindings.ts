import {
  type Block,
  type BlockOf,
  type ChartInput,
  type ChartOptions,
  type DataRequest,
  type DataResult,
  type Definition,
  type Entity,
  type Indicator,
  inputOf,
  MAX_ZONES,
  neutralOptions,
  type Period,
  type TypedCells,
  type ZoneShapes,
} from '@mapstudio/core';

/** A block that shows data, asked for or typed on the page. */
export type DataBlock = BlockOf<'kpi' | 'chart' | 'table'>;
export const isData = (block: Block | undefined): block is DataBlock =>
  block?.type === 'kpi' || block?.type === 'chart' || block?.type === 'table';

/** Of all the pages. */
export const dataBlocksOf = (definition: Definition): DataBlock[] =>
  definition.pages.flatMap(({ blocks }) => blocks.filter(isData));

/** All that decides of the results of the pages. */
export const questionOf = (definition: Definition): string => {
  const { period, entity } = definition.parameters;
  return JSON.stringify([...[period, entity], ...dataBlocksOf(definition).map(({ data }) => data)]);
};

/** What a block shows. */
export type Loaded = {
  result: DataResult;
  // Of its other indicators, in their order. With groups, under the same keys as `result`, « Autres » included.
  others: readonly DataResult[];
  // Named after what it is: « Son secteur ». Null: none is asked, there is nothing wider, or it failed.
  reference: DataResult | null;
  // The contours of the zones of a map. Without them: it is not one, or they failed.
  shapes?: ZoneShapes;
  // The cells of a table typed on the page.
  typed?: TypedCells;
};

export type BlockData =
  // `previous`: the last value of this block, to show dimmed.
  (
    | { status: 'loading'; previous?: Loaded }
    | { status: 'error'; message: string; isLasting?: true }
    // `failed`: what is missing beside the value, each with its cause. The block is shown all the same.
    | { status: 'ready'; loaded: Loaded; failed?: readonly string[]; isLasting?: true }
  ) & {
    // `isLasting`: another try would fail the same way. The settings must change.
    // Of its indicator on the page, which gives its colour: see `ranked`. The first one without it.
    rank?: number;
  };
/** What is on the page: the last value while the next one loads. */
export const shownIn = (data: BlockData | null | undefined): Loaded | undefined =>
  data?.status === 'ready' ? data.loaded : data?.status === 'loading' ? data.previous : undefined;

export type Ask = {
  role: 'main' | 'with' | 'reference';
  /** `id@version`. */
  ref: string;
  /** Undefined: this version is not read yet. */
  indicator: Indicator | undefined;
  /** Without its period nor its entity: they are below, whoever says them. Two blocks that ask the same share it. */
  request: DataRequest;
  period: Period;
  entity: Entity | null;
};

/** Everything that a block asks for: itself, its other indicators, its reference. */
export function asksOf(
  block: Block,
  { parameters }: Definition,
  indicators: ReadonlyMap<string, Indicator>,
): Ask[] {
  if (!isData(block) || block.data.from !== 'catalogue') return [];
  const {
    period = parameters.period,
    entity = parameters.entity,
    with: refs,
    reference,
    ...asked
  } = block.data.request;
  // A zone left out of a map would look like one without data: they are all asked for, and the rows without a zone.
  if (block.type === 'chart' && block.kind === 'schematic-map' && asked.groupBy.kind === 'dimension')
    asked.groupBy = { ...asked.groupBy, limit: MAX_ZONES + 1 };
  // The one of a single map draws nothing: crossed with every zone, it would take long, and protect more of them.
  if (
    block.type === 'chart' &&
    (block.kind === 'locator-map' || (block.kind === 'schematic-map' && !block.options.multiples))
  )
    asked.splitBy = null;
  const ask = (role: Ask['role'], ref: string, changes: Partial<DataRequest> = {}): Ask => ({
    ...{ role, ref, period, entity, indicator: indicators.get(ref) },
    request: { ...asked, indicator: ref, with: [], reference: null, ...changes },
  });
  const others = refs.map((ref) => {
    const { measure, date } = indicators.get(ref) ?? {};
    return ask('with', ref, {
      ...{ splitBy: null, spread: false },
      ...(date === null ? { compare: 'none' } : {}),
      // As the choice of a denominator: only what adds up.
      ...(measure?.kind === 'count' || measure?.kind === 'sum' ? {} : { normaliseBy: null }),
    });
  });
  const main = asked.indicator;
  return [
    ask('main', main),
    ...others,
    // Compared with something wider than an entity: without one there is nothing to compare.
    ...(reference !== null && entity ? [ask('reference', main, { reference })] : []),
  ];
}

/** What the author calls an annotation: a line and a zone are of two kinds. */
export const markOf = (one: ChartOptions['annotations'][number]) => {
  if (one.kind === 'line') return one.at === 'mean' ? 'mean' : 'value';
  if (one.kind === 'band') return one.at === 'previous' ? 'previous' : 'band';
  return one.kind;
};

export const chartInputOf = (
  { result, others, reference, shapes, typed }: Loaded,
  options: ChartOptions,
): ChartInput =>
  inputOf(result, { others, reference, shapes: shapes ?? null, options, ...(typed && { typed }) });
/** What a block draws: only a chart has every option, and the target of a key figure is one of them. */
export const inputIn = (block: DataBlock, loaded: Loaded): ChartInput =>
  chartInputOf(
    loaded,
    block.type === 'chart'
      ? block.options
      : { ...neutralOptions(), ...(block.type === 'kpi' && { target: block.target }) },
  );
