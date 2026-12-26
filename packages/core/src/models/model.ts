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
    // Its values are those of the data.
    filter: null,
  };
}

const optionsOf = (options: ChartOptions): ChartOptions => ({
  ...options,
  ...{ highlight: null, target: null },
  axis: { from: null, to: null, title: withoutFigure(options.axis.title) },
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
/**
 * Null: a code to scan leads to one content, and has no form without its address. Nor does a statistic of the author:
 * its layer, its names and the list of its values are theirs.
 */
function blockOf(whole: Block, asks: ReadonlySet<ModelAsk>): Block | null {
  const block = { ...whole, alt: altOf(whole) };
  if (block.type === 'qr') return null;
  if (block.type === 'text' && FROM_DATA.includes(block.role)) return { ...block, mode: 'auto', text: [] };
  if (block.type === 'map') return mapOf(block, asks);
  if (!('data' in block)) return block;
  // One by one: the type of the data goes with that of the block.
  const { data } = block;
  if (data.from === 'own') return null;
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

// ---- From a version to the next one

/** Whatever the order of the keys: one of the two was read from the service. */
function isSame(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return a === b;
  const other = new Map(Object.entries(b));
  const mine = Object.entries(a);
  return (
    mine.length === other.size && mine.every(([key, one]) => other.has(key) && isSame(one, other.get(key)))
  );
}
/** Without its place, nor what the application writes by itself. */
function writtenOf({ mode, placement: _, group: _group, ...block }: Block): object {
  if (block.type === 'text' && mode === 'auto' && FROM_DATA.includes(block.role))
    return { ...block, text: [] };
  if (block.type !== 'map') return block;
  const layers = block.layers.map((layer) =>
    layer.style?.spec && !layer.style.edited
      ? { ...layer, style: { ...layer.style, renderer: null } }
      : layer,
  );
  return { ...block, layers };
}
const isChanged = (mine: Block, was: Block | undefined) =>
  !was || (mine.mode === 'locked' && was.mode === 'auto') || !isSame(writtenOf(mine), writtenOf(was));
const isMoved = (mine: Block, was: Block | undefined) =>
  !isSame([mine.placement, mine.group], [was?.placement, was?.group]);
/** Each part that the person changed, and the others as they are now. */
function mergedOf<T extends object>(mine: T, was: T, next: T): T {
  const own = Object.keys(mine).filter((key) => !isSame(mine[key as keyof T], was[key as keyof T]));
  return { ...next, ...Object.fromEntries(own.map((key) => [key, mine[key as keyof T]])) };
}
const blocksIn = ({ pages }: Definition) =>
  new Map(pages.flatMap(({ blocks }) => blocks.map((block) => [block.id, block] as const)));

/**
 * The page once a new version of its model is applied. `was`: the version that it follows, `next`: the new one, both
 * with the answers. What the person added, changed, moved or removed stays so. The rest is that of the new version.
 */
export function updatedFrom(current: Definition, next: Definition, was: Definition): Definition {
  const [mine, before, after] = [blocksIn(current), blocksIn(was), blocksIn(next)];
  const merged = (block: Block): Block | null => {
    const [own, old] = [mine.get(block.id), before.get(block.id)];
    if (!own) return old ? null : block;
    const { placement, group } = isMoved(own, old) ? own : block;
    return { ...(isChanged(own, old) ? own : block), placement, group };
  };
  const known = new Set(was.pages.map(({ id }) => id));
  const isThere = ({ id }: { id: string }) => !known.has(id) || current.pages.some((page) => page.id === id);
  const all = mapBlocks(next, merged);
  const pages = all.some(isThere) ? all.filter(isThere) : all.slice(0, 1);
  // One for the whole page, that nobody writes.
  const isSummary = (block: Block) => block.type === 'text' && block.role === 'summary';
  const hasSummary = [...after.values()].some(isSummary);
  current.pages.forEach(({ id, grid, blocks }, index) => {
    const left = blocks.filter((block) => {
      const old = before.get(block.id);
      const isOwn = isChanged(block, old) || isMoved(block, old);
      return isOwn && !after.has(block.id) && !(hasSummary && isSummary(block));
    });
    const page = pages.find((one) => one.id === id) ?? (known.has(id) ? (pages[index] ?? pages[0]) : null);
    if (page) page.blocks.push(...left);
    else pages.push({ id, grid, blocks: left });
    const old = was.pages.find((one) => one.id === id);
    if (page?.id === id && old && !isSame(grid, old.grid)) page.grid = grid;
  });
  // In the order of the person if they changed it, else of the model. The pages of the other come after their neighbour.
  const ranks = current.pages.map((page) => was.pages.findIndex(({ id }) => id === page.id));
  const isTurned = ranks.some((rank, index) => rank >= 0 && ranks.slice(0, index).some((one) => one > rank));
  const [first, other] = isTurned ? [current, next] : [next, current];
  const order = first.pages.map(({ id }) => id);
  let place = 0;
  for (const { id } of other.pages) {
    if (!order.includes(id)) order.splice(place, 0, id);
    place = order.indexOf(id) + 1;
  }
  pages.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  for (const page of pages) {
    const free = new Set(page.blocks.flatMap((one) => (one.type === 'map' && !one.link ? one.id : [])));
    page.blocks = page.blocks.map((one) =>
      one.type === 'map' && one.link && !free.has(one.link.block) ? { ...one, link: null } : one,
    );
  }
  const used = new Set(
    pages.flatMap(({ blocks }) =>
      blocks.flatMap((block) => ('data' in block && block.data.from === 'table' ? block.data.table : [])),
    ),
  );
  const tables = new Map(next.tables.map((table): [string, TypedTable] => [table.id, table]));
  for (const table of current.tables) {
    const isOwn = !was.tables.some((one) => isSame(one, table));
    if (isOwn || (used.has(table.id) && !tables.has(table.id))) tables.set(table.id, table);
  }
  const isAuto = current.title.mode === 'auto' && was.title.mode === 'auto';
  return {
    ...mergedOf(current, was, next),
    title: isAuto || isSame(current.title, was.title) ? next.title : current.title,
    parameters: mergedOf(current.parameters, was.parameters, next.parameters),
    tables: [...tables.values()],
    pages,
  };
}
