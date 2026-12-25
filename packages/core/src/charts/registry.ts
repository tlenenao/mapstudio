import { type ChartKind, chartKindSchema, type DataResult, neutralOptions } from '../schema/index.ts';
import { marksOf, valuesOf } from './points.ts';
import type { ChartInput, ChartProblem, Family, Question, Shape } from './shape.ts';

const basic = () => import('./shapes/basic.ts').then(({ BASIC }): Family => BASIC);
const amounts = () => import('./shapes/amounts.ts').then(({ AMOUNTS }): Family => AMOUNTS);
const time = () => import('./shapes/time.ts').then(({ TIME }): Family => TIME);
const relations = () => import('./shapes/relations.ts').then(({ RELATIONS }): Family => RELATIONS);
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
  scatter: relations,
  bubble: relations,
  heatmap: relations,
  'schematic-map': maps,
  'locator-map': maps,
};

const loaded: Family = {};
const families = new Set<() => Promise<Family>>();
/**
 * Before drawing, checking or describing these forms, which is synchronous. Without it, they are `not-loaded`. Fails
 * when a file does not come: another call asks for it again.
 */
export async function prepareCharts(kinds: Iterable<ChartKind>): Promise<void> {
  const needed = new Set(Array.from(kinds, (kind) => FAMILIES[kind]));
  // Modules are only read once, whatever the number of calls.
  const answers = await Promise.allSettled(
    [...needed].map(async (load) => {
      Object.assign(loaded, await load());
      families.add(load);
    }),
  );
  // Once the others are there.
  for (const answer of answers) if (answer.status === 'rejected') throw answer.reason;
}
export const shapeOf = (kind: ChartKind): Shape | undefined => loaded[kind];
/** Those that can be offered. All of them, once `prepareCharts` has been given every form. */
export const availableCharts = (): ChartKind[] => chartKindSchema.options.filter(shapeOf);

/** Those whose file is not there, or not yet. */
export const missingCharts = (): ChartKind[] =>
  chartKindSchema.options.filter((kind) => !families.has(FAMILIES[kind]));

export const inputOf = (result: DataResult, more: Partial<ChartInput> = {}): ChartInput => ({
  ...{ result, others: [], reference: null, shapes: null, icon: null, options: neutralOptions() },
  ...more,
});

/** What is wrong with these data in this form. See `chartRefusal` for what takes the place of the drawing. */
export function chartProblems(kind: ChartKind, input: ChartInput): ChartProblem[] {
  const shape = shapeOf(kind);
  if (!shape) return [families.has(FAMILIES[kind]) ? 'unavailable' : 'not-loaded'];
  // It shows where a place is, not a value.
  if (kind !== 'locator-map') {
    // Added up, the groups would give a masked total away: none of them is shown.
    if (input.result.totalMasked) return ['all-masked'];
    const marks = marksOf(input.result);
    if (valuesOf(marks).length === 0) return [marks.some(({ masked }) => masked) ? 'all-masked' : 'no-data'];
  }
  return shape.problems(input);
}

// The drawing stays, without one of its details.
export const isAdvice = (problem: string): boolean => problem === 'annotation-hidden';
/** Why this form cannot show these data: what is said in the place of the drawing. */
export const chartRefusal = (kind: ChartKind, input: ChartInput): ChartProblem | null =>
  chartProblems(kind, input).find((problem) => !isAdvice(problem)) ?? null;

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
