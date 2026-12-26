import { type Catalogue, periodOf } from '../create/index.ts';
import {
  type Block,
  type BlockOf,
  type ChartOptions,
  type DataRequest,
  type Definition,
  entitySchema,
  type Indicator,
  type LayerSetting,
  type Period,
  periodSchema,
  type Renderer,
  refSchema,
  type TypedTable,
} from '../schema/index.ts';
import { z } from '../schema/zod.ts';

/** What a person answers when they begin from a model. */
export const modelAskSchema = z.enum(['entity', 'period', 'layers']);
export type ModelAsk = z.infer<typeof modelAskSchema>;
export const answersSchema = z.strictObject({
  entity: entitySchema.nullable(),
  period: periodSchema,
  // By reference of the model: the indicator that takes its place, or null to do without its blocks.
  layers: z
    .record(refSchema, refSchema.nullable())
    .refine((layers) => Object.keys(layers).length <= 200, { error: 'too many indicators' }),
});
export type Answers = z.infer<typeof answersSchema>;

const cloned = (definition: Definition): Definition => JSON.parse(JSON.stringify(definition));
const mapBlocks = (definition: Definition, change: (block: Block) => Block | null): Definition['pages'] =>
  definition.pages.map((page) => ({ ...page, blocks: page.blocks.flatMap((block) => change(block) ?? []) }));

// ---- From a page to its model

/** A title of data with a figure: that of the author's data, perhaps. The application writes its own. */
const withoutFigure = (text: string | null) => (text !== null && /\p{N}/u.test(text) ? null : text);
/** Written from the data: by hand, they may say a value of them. */
const FROM_DATA = ['title', 'subtitle', 'takeaways', 'sources', 'summary', 'method'];

/** Said again each day, a period holds no date. */
const isDated = ({ kind }: Period) => kind === 'year' || kind === 'between';

function requestOf(request: DataRequest, asks: ReadonlySet<ModelAsk>): DataRequest {
  const { period, entity, ...rest } = request;
  return {
    ...rest,
    ...(period && !(asks.has('period') && isDated(period)) && { period }),
    // Null stays: it is every place, beside that of the page.
    ...(entity !== undefined && !(asks.has('entity') && entity) && { entity }),
  };
}

const optionsOf = (options: ChartOptions): ChartOptions => ({
  ...options,
  ...{ highlight: null, target: null },
  // The others name a value, a period or a group.
  annotations: options.annotations.flatMap((one) =>
    (one.kind === 'line' && one.at === 'mean') || (one.kind === 'band' && one.at === 'previous')
      ? [{ ...one, label: withoutFigure(one.label) ?? '' }]
      : [],
  ),
});

const symbolOf = (renderer: Renderer) => {
  if (renderer.type === 'simple') return renderer.symbol;
  if (renderer.type === 'classBreaks') return renderer.classBreakInfos[0]?.symbol;
  return renderer.type === 'uniqueValue' ? renderer.uniqueValueInfos[0]?.symbol : undefined;
};
/** Its limits and its categories are values of the layer. What the author wanted stays, to be computed again. */
function styleOf(style: LayerSetting['style']): LayerSetting['style'] {
  const symbol = style && symbolOf(style.renderer);
  if (!style?.spec || !symbol) return null;
  const { spec } = style;
  return {
    ...style,
    edited: false,
    spec: {
      ...spec,
      ...(spec.method === 'manual' && { method: 'natural-breaks', limits: null }),
      breaks: 'recompute',
      palette: spec.palette.kind === 'diverging' ? { ...spec.palette, center: 0 } : spec.palette,
      title: withoutFigure(spec.title),
    },
    renderer: { type: 'simple', symbol },
  };
}
/** A formula with a text or a number compares with a value, or says one. So may a remark. */
const labelsOf = (labels: LayerSetting['labels']): LayerSetting['labels'] =>
  labels &&
  labels !== 'none' &&
  labels.text.from === 'arcade' &&
  /["'`\d]|\/[/*]/.test(labels.text.expression)
    ? null
    : labels;
const mapOf = (block: BlockOf<'map'>, asks: ReadonlySet<ModelAsk>): Block => ({
  ...block,
  extent: asks.has('entity') ? 'auto' : block.extent,
  layers: block.layers.map((layer) => ({
    ...layer,
    style: styleOf(layer.style),
    labels: labelsOf(layer.labels),
    filters: layer.filters.flatMap((filter) => {
      const { test } = filter;
      if (test.is === 'entity') return [filter];
      if (test.is !== 'period') return [];
      const isOld = test.period && asks.has('period') && isDated(test.period);
      return [isOld ? { ...filter, test: { ...test, period: null } } : filter];
    }),
  })),
});

/** Null: that of the application, as for all that shows data. */
const altOf = (block: Block): string | null =>
  'data' in block || block.type === 'map' || (block.type === 'text' && FROM_DATA.includes(block.role))
    ? null
    : withoutFigure(block.alt);
/** Null: a code to scan leads to one content, and has no form without its address. */
function blockOf(whole: Block, asks: ReadonlySet<ModelAsk>): Block | null {
  const block = { ...whole, alt: altOf(whole) };
  if (block.type === 'qr') return null;
  if (block.type === 'text' && FROM_DATA.includes(block.role)) return { ...block, mode: 'auto', text: [] };
  if (block.type === 'map') return mapOf(block, asks);
  if (!('data' in block)) return block;
  // One by one: the type of the data goes with that of the block.
  const { data } = block;
  if (data.from === 'catalogue') data.request = requestOf(data.request, asks);
  if (block.type === 'kpi') return { ...block, target: null, label: withoutFigure(block.label) };
  const title = withoutFigure(block.title);
  return block.type === 'chart'
    ? { ...block, title, options: optionsOf(block.options) }
    : { ...block, title };
}

/** To begin with, as long as the one of the page. */
function usualOf(period: Period): Period {
  if (!isDated(period)) return period;
  if (period.kind !== 'between') return { kind: 'last-complete', unit: 'year' };
  const days = Temporal.PlainDate.from(period.from).until(period.to).days + 1;
  return { kind: 'last-complete', unit: days >= 365 ? 'year' : days >= 90 ? 'quarter' : 'month' };
}

/**
 * The page without its values: neither those of a typed table, nor the texts, limits, filters and marks that the data
 * gave. What is asked goes too. The other texts stay, whatever they say: `keptTexts` shows them first.
 */
export function modelOf(definition: Definition, asked: readonly ModelAsk[]): Definition {
  const asks = new Set(asked);
  const { title, parameters, tables } = definition;
  return {
    ...definition,
    title:
      title.mode === 'locked' && withoutFigure(title.text) ? title : { mode: 'auto', text: 'Sans titre' },
    parameters: {
      ...parameters,
      entity: asks.has('entity') ? null : parameters.entity,
      period: asks.has('period') ? usualOf(parameters.period) : parameters.period,
    },
    // The schema wants a date: one that nobody takes for that of the data.
    tables: tables.map((table) => ({ ...table, rows: [], source: 'À compléter', date: '1900-01-01' })),
    pages: mapBlocks(cloned(definition), (block) => blockOf(block, asks)),
  };
}

// ---- From a model to a page

function answered(block: Block, { entity, period, layers }: Answers): Block | null {
  if (!('data' in block) || block.data.from !== 'catalogue') return block;
  const { request } = block.data;
  const placeOf = (ref: string) => (Object.hasOwn(layers, ref) ? layers[ref] : ref);
  const indicator = placeOf(request.indicator);
  if (!indicator) return null;
  Object.assign(request, { indicator, with: request.with.flatMap((ref) => placeOf(ref) ?? []) });
  const { groupBy, splitBy } = request;
  const time = [groupBy, splitBy].find((by) => by?.kind === 'time');
  // As on a new page: a curve of a single point takes a longer period.
  if (time?.kind === 'time' && !request.period) Object.assign(request, periodOf(time.unit, period));
  // Every place, on a page about one: it stands out among them. A key that has no value changes nothing.
  if (block.type === 'chart' && entity && request.entity === null && groupBy.kind === 'dimension')
    block.options.highlight ??= entity.code;
  return block;
}
/** A page of its own: what becomes of the model never changes it. */
export function fromModel(model: Definition, answers: Answers): Definition {
  const definition = cloned(model);
  const { entity, period } = answers;
  return {
    ...definition,
    parameters: { ...definition.parameters, entity, period },
    pages: mapBlocks(definition, (block) => answered(block, answers)),
  };
}

const refOf = ({ id, version }: Indicator) => `${id}@${version}`;
const idOf = (ref: string) => ref.split('@')[0] as string;
/** It can be grouped, dated and compared as this request asks. */
function canAnswer({ dimensions, date, references }: Indicator, request: DataRequest): boolean {
  const { groupBy, splitBy, compare, reference } = request;
  return (
    [groupBy, splitBy].every((by) =>
      by?.kind === 'dimension'
        ? dimensions.some(({ id }) => id === by.dimension)
        : by?.kind !== 'time' || date !== null,
    ) &&
    (compare === 'none' || date !== null) &&
    (reference === null || references.some(({ id }) => id === reference))
  );
}
export type Missing = { ref: string; blocks: string[]; candidates: string[] };
/**
 * The indicators that this person cannot use, with what could replace them. `known`: what is read of the retired ones.
 * `refused`: those whose layer does not open to this person. An older version of one that is offered still works.
 */
export function missingIn(
  { pages, parameters }: Definition,
  { indicators }: Pick<Catalogue, 'indicators'>,
  {
    known = new Map(),
    refused = new Set(),
  }: { known?: ReadonlyMap<string, Indicator>; refused?: ReadonlySet<string> } = {},
): Missing[] {
  const offered = new Map(indicators.map((one) => [one.id, one]));
  const found = new Map<string, { blocks: string[]; requests: DataRequest[] }>();
  for (const block of pages.flatMap(({ blocks }) => blocks)) {
    if (!('data' in block) || block.data.from !== 'catalogue') continue;
    const { request } = block.data;
    for (const ref of new Set([request.indicator, ...request.with])) {
      if (offered.has(idOf(ref)) && !refused.has(ref)) continue;
      const { blocks, requests } = found.get(ref) ?? { blocks: [], requests: [] };
      found.set(ref, { blocks: [...blocks, block.id], requests: [...requests, request] });
    }
  }
  return [...found].map(([ref, { blocks, requests }]) => {
    const old = known.get(ref) ?? offered.get(idOf(ref));
    const candidates = indicators.filter(
      (one) =>
        one.id !== idOf(ref) &&
        !refused.has(refOf(one)) &&
        one.subject === (old ? old.subject : parameters.subject) &&
        (!old || one.unit === old.unit) &&
        requests.every((request) => canAnswer(one, request)),
    );
    return { ref, blocks, candidates: candidates.map(refOf) };
  });
}

/**
 * The page once a new version of its model is applied. `next`: that version, with the answers. What the author locked
 * stays if the model still has it, and so does every row that they typed.
 */
export function updatedFrom(current: Definition, next: Definition): Definition {
  const locked = new Map(
    current.pages.flatMap(({ blocks }) =>
      blocks.flatMap((block) => (block.mode === 'locked' ? [[block.id, block] as const] : [])),
    ),
  );
  const pages = mapBlocks(next, (block) => {
    const mine = locked.get(block.id);
    return mine?.type === block.type ? mine : block;
  });
  const used = new Set(
    pages.flatMap(({ blocks }) =>
      blocks.flatMap((block) => ('data' in block && block.data.from === 'table' ? block.data.table : [])),
    ),
  );
  const tables = new Map(next.tables.map((table): [string, TypedTable] => [table.id, table]));
  for (const table of current.tables)
    if (used.has(table.id) || tables.has(table.id)) tables.set(table.id, table);
  return {
    ...next,
    title: current.title.mode === 'locked' ? current.title : next.title,
    tables: [...tables.values()],
    pages,
  };
}
