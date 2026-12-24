import {
  type ChartKind,
  type ChartOptions,
  chartKindSchema,
  type DataResult,
  DEFAULT_THEME,
  neutralOptions,
  type SvgNode,
} from '../schema/index.ts';
import { type DrawContext, fit, type Pen } from './draw.ts';
import { marksOf, valuesOf } from './points.ts';
import type { ChartInput, ChartProblem, Family, Question, Shape } from './shape.ts';
import { BASIC } from './shapes/basic.ts';

const amounts = () => import('./shapes/amounts.ts').then(({ AMOUNTS }): Family => AMOUNTS);
const time = () => import('./shapes/time.ts').then(({ TIME }): Family => TIME);
const relations = () => import('./shapes/relations.ts').then(({ RELATIONS }): Family => RELATIONS);
const maps = () => import('./shapes/maps.ts').then(({ MAPS }): Family => MAPS);
// The file of each form that is not in `basic.ts`: loaded on demand.
const FAMILIES: Record<Exclude<ChartKind, keyof typeof BASIC>, () => Promise<Family>> = {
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
  scatter: relations,
  bubble: relations,
  heatmap: relations,
  'schematic-map': maps,
  'locator-map': maps,
};

// What the options need: loaded with the first chart, whatever its form.
const loadExtras = async () => ({
  ...(await import('./annotate.ts')),
  ...(await import('./shapes/multiples.ts')),
});
let extras: Awaited<ReturnType<typeof loadExtras>> | null = null;

const loaded: Family = { ...BASIC };
/** Before drawing, checking or describing these forms, which is synchronous. Without it, they are `unavailable`. */
export async function prepareCharts(kinds: Iterable<ChartKind>): Promise<void> {
  const needed = new Set(
    [...kinds].flatMap((kind) => (kind in BASIC ? [] : FAMILIES[kind as keyof typeof FAMILIES])),
  );
  // Modules are only read once, whatever the number of calls.
  const answers = await Promise.allSettled([
    ...[...needed].map(async (load) => Object.assign(loaded, await load())),
    loadExtras().then((all) => {
      extras = all;
    }),
  ]);
  // Once the others are there.
  for (const answer of answers) if (answer.status === 'rejected') throw answer.reason;
}
export const shapeOf = (kind: ChartKind): Shape | undefined => loaded[kind];
/** Those that can be offered. All of them, once `prepareCharts` has been given every form. */
export const availableCharts = (): ChartKind[] => chartKindSchema.options.filter(shapeOf);

export const inputOf = (result: DataResult, more: Partial<ChartInput> = {}): ChartInput => ({
  ...{ result, others: [], reference: null, shapes: null, icon: null, options: neutralOptions() },
  ...more,
});

/** The forms that can be drawn once for each series. For the others, the option waits for another form. */
export const PANELS: readonly ChartKind[] = ['bar', 'line', 'area', 'lollipop'];
const hasPanels = (kind: ChartKind, { options }: ChartInput) => options.multiples && PANELS.includes(kind);

// Far above any real figure, and low enough for a sum or a difference to stay finite.
const LIMIT = 1e300;
export const isTooLarge = ({ result }: ChartInput): boolean =>
  [...marksOf(result), ...(result.series ?? []).flatMap(({ points }) => points)].some(
    ({ value, previous }) => Math.max(Math.abs(value ?? 0), Math.abs(previous ?? 0)) > LIMIT,
  );

type Annotation = ChartOptions['annotations'][number];
export type DrawnChart = {
  // Null: the frame is too small.
  drawing: SvgNode | null;
  // `room`: it would be shown in a larger frame.
  hidden: { annotation: Annotation; room: boolean }[];
};
/** Once nothing refuses the form. */
export function drawChart(kind: ChartKind, input: ChartInput, context: DrawContext): DrawnChart {
  const form =
    extras && hasPanels(kind, input) ? extras.multiples(kind, input) : (shapeOf(kind) as Shape).draw(input);
  const asked = extras ? extras.annotationsOf(kind, input) : input.options.annotations;
  let hidden: DrawnChart['hidden'] = asked.map((annotation) => ({ annotation, room: false }));
  const annotated = asked.length > 0 ? extras?.annotate(form, asked, input) : undefined;
  const draw = (pen: Pen) => {
    if (!annotated) return form(pen)?.nodes ?? null;
    const drawn = annotated(pen);
    if (drawn) hidden = drawn.hidden;
    return drawn?.nodes ?? null;
  };
  const from = context.body * 0.9;
  const drawing = fit(context, from, draw) ?? fit(context, from, (pen) => draw({ ...pen, cutMiddle: true }));
  return { drawing, hidden };
}

// Where only the data can hide an annotation, not the lack of room.
const LARGE: DrawContext = {
  ...{ size: { width: 180, height: 120 }, theme: DEFAULT_THEME, body: 10 },
  measureText: (text, { size }) => text.length * size * 0.18,
};
/**
 * The annotations that are not drawn. Without a context, only those that no frame would show: the form has no
 * place for them, or the data have no such key nor such a value.
 */
export function hiddenAnnotations(kind: ChartKind, input: ChartInput, context?: DrawContext): Annotation[] {
  if (input.options.annotations.length === 0 || chartRefusal(kind, input) || isTooLarge(input)) return [];
  return drawChart(kind, input, context ?? LARGE)
    .hidden.filter(({ room }) => context !== undefined || !room)
    .map(({ annotation }) => annotation);
}
/** What the annotations say. Empty: there are none. */
export function annotationsText(kind: ChartKind, input: ChartInput): string {
  const asked = extras?.annotationsOf(kind, input) ?? [];
  return asked.length === 0
    ? ''
    : (extras?.describeAnnotations(asked, input, hiddenAnnotations(kind, input)) ?? '');
}

/**
 * What is wrong with these data in this form. See `chartRefusal` for what takes the place of the drawing.
 * With the context of the drawing, also says that an annotation finds no room.
 */
export function chartProblems(kind: ChartKind, input: ChartInput, context?: DrawContext): ChartProblem[] {
  const problems = problemsOf(kind, input);
  const advice = !problems.some(isAdvice) && hiddenAnnotations(kind, input, context).length > 0;
  return advice ? [...problems, 'annotation-hidden'] : problems;
}
function problemsOf(kind: ChartKind, input: ChartInput): ChartProblem[] {
  const shape = shapeOf(kind);
  if (!shape) return ['unavailable'];
  // It shows where a place is, not a value.
  if (kind !== 'locator-map') {
    // Added up, the groups would give a masked total away: none of them is shown.
    if (input.result.totalMasked) return ['all-masked'];
    const marks = marksOf(input.result);
    if (valuesOf(marks).length === 0) return [marks.some(({ masked }) => masked) ? 'all-masked' : 'no-data'];
  }
  const problems = shape.problems(input);
  if (!hasPanels(kind, input) || problems.some((problem) => !isAdvice(problem))) return problems;
  if (!extras) return ['unavailable'];
  return (input.result.series?.length ?? 0) < 2 ? ['needs-series'] : problems;
}

// The drawing stays, without one of its details.
export const isAdvice = (problem: string): boolean => problem === 'annotation-hidden';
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
