import {
  adviseCharts,
  askFor,
  availableCharts,
  type BlockOf,
  type ChartKind,
  type ChartProblem,
  chartRefusal,
  type DataRequest,
  type Definition,
  type Indicator,
  monthsOf,
  PANELS,
  type Question,
  questionOf,
  requestFor,
  type Zoning,
} from '@mapstudio/core';
import { chartInputOf, type DataBlock, type Loaded } from '../data/bindings.ts';
import { canSplit, dataBlock } from './data-blocks.ts';
import { canSpread, drawnBy, isCutByOwn, isMapped } from './reasons.ts';

/** What the author may ask: the questions that a form answers, and every value in a table. */
export type Asked = Question | 'detail';
export const QUESTIONS: readonly Asked[] = [
  ...(['how-much', 'over-time', 'who-leads', 'what-share', 'how-spread'] as const),
  ...(['related', 'where', 'against', 'detail'] as const),
];
/** Why a question cannot be asked: no data is needed. */
export type Obstacle =
  | ('no-zone' | 'no-contours' | 'no-date' | 'no-group' | 'one-group' | 'no-share' | 'nothing-beside')
  | ('one-period' | 'no-entity');
/** What the requests of a page have in common. For a block, its own come first. */
export type OfPage = Pick<Definition['parameters'], 'period' | 'entity'> & { zonings: readonly Zoning[] };

export function obstacleTo(question: Asked, indicator: Indicator, page: OfPage): Obstacle | null {
  const { date, dimensions, additivity } = indicator;
  if (question === 'detail') return date || dimensions.length > 0 ? null : 'no-group';
  if (requestOf(question, indicator, page)) return null;
  if (question === 'where') return dimensions.some(({ zoning }) => zoning) ? 'no-contours' : 'no-zone';
  // The indicator could: what it is asked for is too narrow.
  if (requestFor(question, null, indicator)) {
    if (question === 'related') return 'one-period';
    if (question === 'how-spread') return 'no-date';
    return page.entity ? 'one-group' : 'no-entity';
  }
  if (question === 'over-time') return 'no-date';
  if (question === 'what-share' && additivity !== 'sum') return 'no-share';
  if (dimensions.length === 0) return 'no-group';
  return question === 'against' ? 'nothing-beside' : 'one-group';
}

const UNITS = { month: 1, quarter: 3, year: 12 };
/** Crossed with periods: from two to twelve of them. */
function crossed(request: DataRequest, { period }: OfPage): DataRequest | null {
  const { splitBy } = request;
  if (splitBy?.kind !== 'time') return request;
  const months = monthsOf(period);
  // A quarter or a year cut by the start of the period would look like a fall.
  if (period.kind === 'last-months' && splitBy.unit === 'month' && months > 12)
    return { ...request, period: { kind: 'last-months', count: 12 } };
  const units = (['month', 'quarter', 'year'] as const).filter((unit) => UNITS[unit] >= UNITS[splitBy.unit]);
  const unit = units.find((unit) => months <= 12 * UNITS[unit]);
  if (unit && months >= 2 * UNITS[unit]) return { ...request, splitBy: { kind: 'time', unit } };
  // A single quarter: those of its year.
  return splitBy.unit === 'quarter' && period.kind === 'last-complete'
    ? { ...request, period: { kind: 'last-complete', unit: 'year' } }
    : null;
}
/** What to ask for. Null: this indicator cannot answer, or not here. `isKept`: the entity was chosen for the block. */
function requestOf(question: Question, asked: Indicator, page: OfPage, isKept = false): DataRequest | null {
  const { entity, zonings } = page;
  const indicator = question === 'where' ? drawnBy(asked, zonings) : asked;
  const { dimensions } = indicator;
  // An entity is alone in the groups of its level.
  const inside = entity && {
    ...indicator,
    dimensions: dimensions.filter((by) => by.zoning !== entity.level),
  };
  const ways = [inside && isKept && inside, indicator, inside, { ...indicator, references: [] }];
  let everywhere: DataRequest | null = null;
  for (const one of ways) {
    if (!one) continue;
    const plain = requestFor(question, null, one);
    // With a period of its own when that of the page holds a single point.
    const request = askFor(question, one, page) ?? (plain && crossed(plain, page));
    // A reference is wider than an entity: without one, nothing would be compared.
    // Nothing says before the data that these groups follow each other.
    if (question === 'how-spread' && request && !request.spread && request.groupBy.kind !== 'time') continue;
    if (!request || (request.reference !== null && (request.entity === null || !entity))) continue;
    const own = request.entity === undefined ? entity : null;
    if (![request.groupBy, request.splitBy].some((by) => isCutByOwn(by, indicator, own))) return request;
    everywhere ??= { ...request, entity: null };
  }
  return everywhere;
}

/** The form that `requestFor` had in mind. */
function firstForm(question: Question, { spread, reference }: DataRequest): ChartKind {
  switch (question) {
    case 'how-much':
      return 'bullet';
    case 'over-time':
      return 'line';
    case 'who-leads':
      return 'bar';
    case 'what-share':
      return 'stacked-bar-100';
    case 'how-spread':
      return spread ? 'box-plot' : 'histogram';
    case 'related':
      return 'heatmap';
    case 'where':
      return 'schematic-map';
    case 'against':
      return reference === null ? 'grouped-bar' : 'reference-bar';
  }
}

/** The new block that answers a question. Null: nothing can. */
export function blockFor(question: Asked, id: string, indicator: Indicator, page: OfPage): DataBlock | null {
  if (obstacleTo(question, indicator, page)) return null;
  if (question === 'detail') return dataBlock('table', id, indicator);
  const request = requestOf(question, indicator, page);
  if (!request) return null;
  const block = dataBlock(question === 'how-much' ? 'kpi' : 'chart', id, indicator);
  if (block.type === 'chart') block.kind = firstForm(question, request);
  block.data = { from: 'catalogue', request };
  return block;
}

export type Advice = { kind: ChartKind; problem: ChartProblem | null };
/** The loaded forms that answer a question: those that can be drawn, the best first, then the others with their problem. */
export function adviceFor(
  question: Question,
  { kind: chosen, data, options }: Pick<BlockOf<'chart'>, 'kind' | 'data' | 'options'>,
  loaded: Loaded | undefined,
  indicator: Indicator | undefined,
  zonings: readonly Zoning[],
): Advice[] {
  const forms = availableCharts().filter((kind) => questionOf(kind) === question);
  const first = data.from === 'catalogue' ? firstForm(question, data.request) : null;
  const firstOf = (kinds: ChartKind[]) => kinds.toSorted((a, b) => Number(b === first) - Number(a === first));
  // Nothing is known of the data yet.
  if (!loaded) return firstOf(forms).map((kind) => ({ kind, problem: null }));
  const input = chartInputOf(loaded, options);
  // What even bars cannot show is a lack of data, not a matter of form.
  const lack = chartRefusal('bar', input);
  // Its contours are only read once a map is chosen: until then, the groups say whether there will be any.
  const mayDraw =
    !indicator || data.from !== 'catalogue' || isMapped(data.request.groupBy, indicator, zonings);
  if (lack === 'no-data' || lack === 'all-masked')
    return firstOf(forms).map((kind) => ({
      kind,
      problem: question === 'where' && !mayDraw ? 'needs-zones' : null,
    }));
  const advised = firstOf(adviseCharts(question, input));
  const others = forms.flatMap((kind) => {
    if (advised.includes(kind)) return [];
    const problem = chartRefusal(kind, input);
    if (problem === 'needs-zones' && !loaded.shapes && mayDraw) {
      const lacksEntity =
        kind === 'locator-map' && options.highlight === null && loaded.result.points.length > 1;
      return [{ kind, problem: lacksEntity ? ('needs-entity' as const) : null }];
    }
    // A single map does not read the second grouping.
    if (
      problem === 'needs-series' &&
      data.from === 'catalogue' &&
      data.request.splitBy &&
      !loaded.result.split
    )
      return [{ kind, problem: null }];
    // Choosing it asks for the spread.
    const isEnough = problem === 'needs-spread' && kind !== chosen && data.from === 'catalogue';
    return [{ kind, problem: isEnough && mayAskSpread(data.request, indicator) ? null : problem }];
  });
  return [
    ...advised.map((kind) => ({ kind, problem: null })),
    ...others.toSorted((a, b) => Number(a.problem !== null) - Number(b.problem !== null)),
  ];
}
const mayAskSpread = ({ groupBy, splitBy, normaliseBy, spread }: DataRequest, indicator?: Indicator) =>
  !spread &&
  indicator !== undefined &&
  canSpread(indicator) &&
  groupBy.kind !== 'none' &&
  splitBy === null &&
  normaliseBy === null;
/** Another form, with the same data. */
export function draw(block: BlockOf<'chart'>, kind: ChartKind, indicator: Indicator | undefined): void {
  block.kind = kind;
  if (kind === 'box-plot' && block.data.from === 'catalogue' && mayAskSpread(block.data.request, indicator))
    block.data.request.spread = true;
}

/** What the block asks for by itself comes before the page. */
export const pageFor = ({ data }: Pick<BlockOf<'chart'>, 'data'>, page: OfPage): OfPage => {
  if (data.from !== 'catalogue') return page;
  const { period = page.period, entity = page.entity } = data.request;
  return { ...page, period, entity };
};

/** Another question on the same chart. What was chosen beside its data stays. */
export function askAgain(
  block: BlockOf<'chart'>,
  question: Question,
  indicator: Indicator,
  page: OfPage,
  loaded: Loaded | undefined,
): void {
  if (block.data.from !== 'catalogue') return;
  const now = block.data.request;
  const next = requestOf(question, indicator, pageFor(block, page), now.entity !== undefined);
  if (!next) return;
  // The data on the page may answer already.
  if (loaded && next.groupBy.kind === now.groupBy.kind) {
    const [best] = adviceFor(question, block, loaded, indicator, page.zonings);
    const lack = best?.problem === null && chartRefusal(best.kind, chartInputOf(loaded, block.options));
    // A map then asks for its contours. A second grouping would only protect more of its zones.
    if (best && (lack === null || (lack === 'needs-zones' && !now.splitBy))) {
      block.kind = best.kind;
      return;
    }
  }
  const isSameGroups = JSON.stringify(now.groupBy) === JSON.stringify(next.groupBy);
  block.kind = firstForm(question, next);
  const { multiples } = block.options;
  // The small charts stay when these groups can be cut the same way. Otherwise there would be none at all.
  const isSplit =
    multiples &&
    PANELS.includes(block.kind) &&
    now.splitBy !== null &&
    !isCutByOwn(now.splitBy, indicator, pageFor(block, page).entity) &&
    canSplit(indicator, next.groupBy, now.splitBy);
  block.options.multiples = isSplit;
  block.data.request = {
    ...next,
    filter: now.filter,
    ...(isSplit && { splitBy: now.splitBy }),
    ...(next.period === undefined && now.period && { period: now.period }),
    ...(next.entity === undefined && now.entity !== undefined && { entity: now.entity }),
    // They were chosen for these groups.
    ...(isSameGroups && { with: now.with, normaliseBy: next.spread ? null : now.normaliseBy }),
  };
}

/** How each question was answered, while the settings of a block are open. */
export type Answers = {
  byQuestion: Map<Question, Pick<BlockOf<'chart'>, 'kind'> & { multiples: boolean; request: DataRequest }>;
  /** The period and the entity after the last question. Others mean that the author chose them since. */
  asked: string | null;
};
const ownOf = ({ period, entity }: DataRequest) => JSON.stringify([period, entity]);
/** `askAgain`, or the answer that this question had before. */
export function changeQuestion(
  answers: Answers,
  block: BlockOf<'chart'>,
  question: Question,
  indicator: Indicator,
  page: OfPage,
  loaded: Loaded | undefined,
): void {
  if (block.data.from !== 'catalogue') return;
  const { byQuestion, asked } = answers;
  const now = structuredClone(block.data.request);
  if (asked !== null && asked !== ownOf(now)) byQuestion.clear();
  const current = questionOf(block.kind);
  // Not what could not be drawn.
  if (current && loaded && chartRefusal(block.kind, chartInputOf(loaded, block.options)) === null)
    byQuestion.set(current, { kind: block.kind, multiples: block.options.multiples, request: now });
  const before = byQuestion.get(question);
  if (before && before.request.indicator === now.indicator) {
    block.kind = before.kind;
    block.options.multiples = before.multiples;
    block.data.request = structuredClone(before.request);
  } else askAgain(block, question, indicator, page, loaded);
  answers.asked = ownOf(block.data.request);
}
