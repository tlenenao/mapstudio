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
  type Question,
  questionOf,
  requestFor,
} from '@mapstudio/core';
import { chartInputOf, type DataBlock, type Loaded } from '../data/bindings.ts';
import { dataBlock } from './data-blocks.ts';

/** What the author may ask: the questions that a form answers, and every value in a table. */
export type Asked = Question | 'detail';
export const QUESTIONS: readonly Asked[] = [
  ...(['how-much', 'over-time', 'who-leads', 'what-share', 'how-spread'] as const),
  ...(['related', 'where', 'against', 'detail'] as const),
];
/** Why a question cannot be asked. From the indicator only: no data is needed. */
export type Obstacle = 'maps' | 'no-date' | 'no-group' | 'one-group' | 'no-share' | 'nothing-beside';
/** What the requests of a page have in common. */
export type OfPage = Pick<Definition['parameters'], 'period' | 'entity'>;

export function obstacleTo(question: Asked, indicator: Indicator): Obstacle | null {
  const { date, dimensions, additivity } = indicator;
  // No screen reads the shapes of the zones yet.
  if (question === 'where') return 'maps';
  if (question === 'detail') return date || dimensions.length > 0 ? null : 'no-group';
  if (requestFor(question, null, indicator)) return null;
  if (question === 'over-time') return 'no-date';
  if (question === 'what-share' && additivity !== 'sum') return 'no-share';
  if (dimensions.length === 0) return 'no-group';
  return question === 'against' ? 'nothing-beside' : 'one-group';
}

/** What to ask for. Null: this indicator cannot answer. */
function requestOf(question: Question, indicator: Indicator, page: OfPage): DataRequest | null {
  // With a period of its own when that of the page holds a single point. Otherwise, the page says what is missing.
  return askFor(question, indicator, page) ?? requestFor(question, null, indicator);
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
  if (obstacleTo(question, indicator)) return null;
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
  { data, options }: Pick<BlockOf<'chart'>, 'data' | 'options'>,
  loaded: Loaded | undefined,
): Advice[] {
  const forms = availableCharts().filter((kind) => questionOf(kind) === question);
  const first = data.from === 'catalogue' ? firstForm(question, data.request) : null;
  const firstOf = (kinds: ChartKind[]) => kinds.toSorted((a, b) => Number(b === first) - Number(a === first));
  // Nothing is known of the data yet.
  if (!loaded) return firstOf(forms).map((kind) => ({ kind, problem: null }));
  const input = chartInputOf(loaded, options);
  // What even bars cannot show is a lack of data, not a matter of form.
  const lack = chartRefusal('bar', input);
  if (lack === 'no-data' || lack === 'all-masked')
    return firstOf(forms).map((kind) => ({ kind, problem: null }));
  const advised = firstOf(adviseCharts(question, input));
  const refused = forms.filter((kind) => !advised.includes(kind));
  return [
    ...advised.map((kind) => ({ kind, problem: null })),
    ...refused.map((kind) => ({ kind, problem: chartRefusal(kind, input) })),
  ];
}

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
  const next = requestOf(question, indicator, page);
  if (!next) return;
  // The data on the page may answer already.
  if (loaded && next.groupBy.kind === now.groupBy.kind) {
    const [best] = adviceFor(question, block, loaded);
    if (best?.problem === null && chartRefusal(best.kind, chartInputOf(loaded, block.options)) === null) {
      block.kind = best.kind;
      return;
    }
  }
  const isSameGroups = JSON.stringify(now.groupBy) === JSON.stringify(next.groupBy);
  block.kind = firstForm(question, next);
  block.data.request = {
    ...next,
    ...(next.period === undefined && now.period && { period: now.period }),
    ...(next.entity === undefined && now.entity !== undefined && { entity: now.entity }),
    // They were chosen for these groups.
    ...(isSameGroups && { with: now.with, normaliseBy: next.spread ? null : now.normaliseBy }),
  };
}
