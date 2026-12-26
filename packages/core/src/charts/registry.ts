import {
  type Block,
  type ChartKind,
  type ChartOptions,
  chartKindSchema,
  type DataResult,
  neutralOptions,
} from '../schema/index.ts';
import { isAxisIgnored } from './axis.ts';
import type { DrawContext, Pen } from './draw.ts';
import type { FigureKind } from './figures.ts';
import { marksOf, valuesOf } from './points.ts';
import type { ChartInput, ChartProblem, Drawn, Family, Question, Shape } from './shape.ts';

const basic = () => import('./shapes/basic.ts').then(({ BASIC }): Family => BASIC);
const amounts = () => import('./shapes/amounts.ts').then(({ AMOUNTS }): Family => AMOUNTS);
const time = () => import('./shapes/time.ts').then(({ TIME }): Family => TIME);
const relations = () => import('./shapes/relations.ts').then(({ RELATIONS }): Family => RELATIONS);
const dots = () => import('./shapes/dots.ts').then(({ DOTS }): Family => DOTS);
const maps = () => import('./shapes/maps.ts').then(({ MAPS }): Family => MAPS);
// The file of each form: loaded on demand.
const FAMILIES: Record<ChartKind, () => Promise<Family>> = {
  bar: basic,
  'grouped-bar': basic,
  'stacked-bar-100': basic,
  line: basic,
  area: basic,
  donut: basic,
  histogram: basic,
  lollipop: amounts,
  dumbbell: amounts,
  ranking: amounts,
  'reference-bar': amounts,
  bullet: amounts,
  'stacked-area': time,
  slope: time,
  timeline: time,
  waffle: time,
  pictograms: time,
  'box-plot': relations,
  pyramid: relations,
  scatter: dots,
  bubble: dots,
  heatmap: relations,
  'schematic-map': maps,
  'locator-map': maps,
};

// What the options need: most pages do without.
const loadExtras = () => import('./annotate.ts');
let extras: Awaited<ReturnType<typeof loadExtras>> | null = null;

const loaded: Family = {};
const families = new Set<() => Promise<Family>>();
/**
 * Before drawing, checking or describing these forms, which is synchronous. Without it, they are `not-loaded`. Fails
 * when a file does not come: another call asks for it again. `withExtras`: for an input whose options need them.
 */
export async function prepareCharts(kinds: Iterable<ChartKind>, withExtras = true): Promise<void> {
  const needed = new Set(Array.from(kinds, (kind) => FAMILIES[kind]));
  // Modules are only read once, whatever the number of calls.
  const answers = await Promise.allSettled([
    ...[...needed].map(async (load) => {
      Object.assign(loaded, await load());
      families.add(load);
    }),
    withExtras &&
      loadExtras().then((all) => {
        extras = all;
      }),
  ]);
  // Once the others are there.
  for (const answer of answers) if (answer.status === 'rejected') throw answer.reason;
}
let table: typeof import('./table.ts') | null = null;
/** Null: not loaded. */
export const loadedTable = () => table;
export const loadTable = async () => {
  table = await import('./table.ts');
  return table;
};
/** What takes the place of a table, as `chartRefusal` for a form. */
export const tableProblem = (): 'not-loaded' | null => (table ? null : 'not-loaded');
let figures: typeof import('./figures.ts') | null = null;
/** Null: not loaded. */
export const loadedFigures = () => figures;
/** Too heavy for a page that has none of the figures that need them. */
export const loadFigures = async () => {
  figures = await import('./figures.ts');
  return figures;
};
/** Why this key figure cannot be drawn. The first kind is always there. */
export const figureProblem = (kind: FigureKind, input: ChartInput): ChartProblem | null =>
  kind === 'figure' ? null : figures ? figures.figureProblem(kind, input) : 'not-loaded';
const needsExtras = ({ annotations, highlight, multiples }: ChartOptions) =>
  annotations.length > 0 || highlight !== null || multiples;
/** `prepareCharts` for what is on a page, and nothing more. */
export async function prepareBlocks(blocks: readonly Block[]): Promise<void> {
  const charts = blocks.filter((block) => block.type === 'chart');
  const answers = await Promise.allSettled([
    prepareCharts(
      charts.map(({ kind }) => kind),
      charts.some(({ options }) => needsExtras(options)),
    ),
    blocks.some(({ type }) => type === 'table') && loadTable(),
    blocks.some((block) => block.type === 'kpi' && block.kind !== 'figure') && loadFigures(),
  ]);
  for (const answer of answers) if (answer.status === 'rejected') throw answer.reason;
}
export const shapeOf = (kind: ChartKind): Shape | undefined => loaded[kind];
/** What the form answers. Undefined: it is not loaded. */
export const questionOf = (kind: ChartKind): Question | undefined => shapeOf(kind)?.question;
/** Those that can be offered. All of them, once `prepareCharts` has been given every form. */
export const availableCharts = (): ChartKind[] => chartKindSchema.options.filter(shapeOf);

/** Those whose file is not there, or not yet. */
export const missingCharts = (): ChartKind[] =>
  chartKindSchema.options.filter((kind) => !extras || !families.has(FAMILIES[kind]));

/** What a highlight or an annotation names may be in a group: the group stands for it, but on a map. */
function withGroups(options: ChartOptions, { points }: DataResult): ChartOptions {
  const groups = points.filter(({ members }) => members);
  if (groups.length === 0) return options;
  const keyOf = (key: string) => groups.find(({ members }) => members?.includes(key))?.key ?? key;
  const annotations = options.annotations.map((one) =>
    'key' in one ? { ...one, key: keyOf(one.key) } : one,
  );
  return { ...options, annotations, highlight: options.highlight && keyOf(options.highlight) };
}
export function inputOf(result: DataResult, more: Partial<ChartInput> = {}): ChartInput {
  const { shapes = null, options = neutralOptions() } = more;
  return {
    ...{ result, others: [], reference: null, icon: null },
    ...more,
    ...{ shapes, options: shapes ? options : withGroups(options, result) },
  };
}

/** The forms that can be drawn once for each series. For the others, the option waits for another form. */
export const PANELS: readonly ChartKind[] = ['bar', 'line', 'area', 'lollipop'];
export const hasPanels = (kind: ChartKind, { options }: ChartInput) =>
  options.multiples && PANELS.includes(kind);

// Far above any real figure, and low enough for a sum or a difference to stay finite.
const LIMIT = 1e300;
export const isTooLarge = ({ result }: ChartInput): boolean =>
  [...marksOf(result), ...(result.series ?? []).flatMap(({ points }) => points)].some(
    ({ value, previous }) => Math.max(Math.abs(value ?? 0), Math.abs(previous ?? 0)) > LIMIT,
  );

/** What draws the form, with its options, once nothing refuses it. */
export function formOf(kind: ChartKind, input: ChartInput): (pen: Pen) => Drawn | null {
  const form =
    extras && hasPanels(kind, input) ? extras.multiples(kind, input) : (shapeOf(kind) as Shape).draw(input);
  const tint = FAMILIES[kind] === basic && !hasPanels(kind, input) && extras?.highlighted(kind, input);
  const tinted = tint ? (pen: Pen) => form(tint(pen)) : form;
  return extras?.annotate(kind, tinted, input) ?? tinted;
}
/**
 * The annotations that are not drawn. Without a context, only those that no frame would show: the form has no
 * place for them, or the data have no such key nor such a value.
 */
export const hiddenAnnotations = (
  kind: ChartKind,
  input: ChartInput,
  context?: DrawContext,
): ChartOptions['annotations'] =>
  extras ? extras.hiddenAnnotations(kind, input, context) : input.options.annotations;
/** What the annotations say. Empty: there are none. */
export const annotationsText = (kind: ChartKind, input: ChartInput, context?: DrawContext): string =>
  extras?.describeAnnotations(kind, input, context) ?? '';
/** The key of the mark that is drawn there. Null: none is, or the form does not say where its marks are. */
export const markAt = (
  kind: ChartKind,
  input: ChartInput,
  context: DrawContext,
  point: { x: number; y: number },
): string | null =>
  chartRefusal(kind, input) ? null : (extras?.markAt(kind, input, context, point) ?? null);
/** What the panels show. Without them, the form is refused before. */
export const panelsText = ({ result }: ChartInput): string => extras?.describePanels(result) ?? '';

/**
 * What is wrong with these data in this form. See `chartRefusal` for what takes the place of the drawing.
 * With the context of the drawing, also says that an annotation finds no room.
 */
export function chartProblems(kind: ChartKind, input: ChartInput, context?: DrawContext): ChartProblem[] {
  const problems = problemsOf(kind, input);
  if (problems.length > 0 && !problems.every(isAdvice)) return problems;
  return [
    ...problems,
    ...(isAxisIgnored(kind, input.options) ? (['axis-ignored'] as const) : []),
    ...(outsideOf(kind, input) > 0 ? (['values-outside'] as const) : []),
    ...(!problems.includes('annotation-hidden') && hiddenAnnotations(kind, input, context).length > 0
      ? (['annotation-hidden'] as const)
      : []),
  ];
}
function problemsOf(kind: ChartKind, input: ChartInput): ChartProblem[] {
  const shape = shapeOf(kind);
  if (!shape) return [families.has(FAMILIES[kind]) ? 'unavailable' : 'not-loaded'];
  if (!extras && needsExtras(input.options)) return ['not-loaded'];
  // It shows where a place is, not a value.
  if (kind !== 'locator-map') {
    if (input.result.totalMasked) return ['all-masked'];
    if (valuesOf(marksOf(input.result)).length === 0) return ['no-data'];
  }
  const { split, series = [] } = input.result;
  // Asked, but there is no row.
  const lacking = split && series.length === 0 ? 'no-data' : 'needs-series';
  const problems = shape.problems(input).map((problem) => (problem === 'needs-series' ? lacking : problem));
  if (!hasPanels(kind, input) || problems.some((problem) => !isAdvice(problem))) return problems;
  return series.length < 2 ? [lacking] : problems;
}

// The drawing stays, without one of its details.
export const isAdvice = (problem: string): boolean =>
  ['annotation-hidden', 'values-outside', 'axis-ignored'].includes(problem);
/** How many values are not drawn, out of the axis that the author chose. */
export const outsideOf = (kind: ChartKind, input: ChartInput): number => shapeOf(kind)?.outside?.(input) ?? 0;
/** Why this form cannot show these data: what is said in the place of the drawing. */
export const chartRefusal = (kind: ChartKind, input: ChartInput): ChartProblem | null =>
  problemsOf(kind, input).find((problem) => !isAdvice(problem)) ?? null;

/** The loaded forms that answer the question with these data, the best first. */
export function adviseCharts(question: Question, input: ChartInput): ChartKind[] {
  return chartKindSchema.options
    .flatMap((kind) => {
      const shape = shapeOf(kind);
      const fits = shape?.question === question && chartRefusal(kind, input) === null;
      return fits ? [{ kind, score: shape.score(input) }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .map(({ kind }) => kind);
}
