import {
  type Block,
  type BlockOf,
  type ChartInput,
  type ChartOptions,
  type DataResult,
  type Definition,
  inputOf,
  neutralOptions,
  type TypedCells,
  type ZoneShapes,
} from '@mapstudio/core';

export { type Ask, asksOf } from '@mapstudio/core';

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
    // `guard`: the block whose own statistic gives a threshold to its layer, when that hides some of its values.
    | { status: 'ready'; loaded: Loaded; failed?: readonly string[]; isLasting?: true; guard?: string }
  ) & {
    // `isLasting`: another try would fail the same way. The settings must change.
    // Of its indicator on the page, which gives its colour: see `ranked`. The first one without it.
    rank?: number;
  };
/** What is on the page: the last value while the next one loads. */
export const shownIn = (data: BlockData | null | undefined): Loaded | undefined =>
  data?.status === 'ready' ? data.loaded : data?.status === 'loading' ? data.previous : undefined;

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
