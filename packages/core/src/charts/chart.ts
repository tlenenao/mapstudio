import type { ChartKind, SvgNode } from '../schema/index.ts';
import { type DrawContext, fit, message, type Pen } from './draw.ts';
import { marksOf, noData, PROTECTED, partsOf } from './points.ts';
import { chartProblems, shapeOf } from './registry.ts';
import type { ChartInput, ChartProblem, Shape } from './shape.ts';

const MESSAGES: Record<Exclude<ChartProblem, 'no-data'>, string> = {
  'all-masked': PROTECTED,
  'too-many-slices': 'Trop de parts pour cette forme de graphique',
  'no-comparison': 'Aucune comparaison disponible',
  'not-additive': 'Ces valeurs ne s’additionnent pas',
  'negative-values': 'Une valeur négative ne peut pas être une part',
  'not-ordered': 'Ces valeurs ne se suivent pas dans un ordre',
  'needs-series': 'Il faut un second regroupement',
  'needs-two-measures': 'Il faut un second indicateur',
  'needs-reference': 'Il faut une valeur de référence',
  'needs-target': 'Il faut un objectif',
  'needs-spread': 'Il faut la dispersion des valeurs',
  'needs-zones': 'Il faut le contour des zones',
  'too-many-points': 'Trop de valeurs pour cette forme de graphique',
  'not-two-periods': 'Il faut deux périodes',
  'not-enough-points': 'Pas assez de valeurs pour cette forme de graphique',
  'not-a-share': 'Ces valeurs ne sont pas les parts d’un tout',
  'masked-values': 'Des valeurs protégées empêchent ce graphique',
  'annotation-hidden': 'Un repère ne peut pas être affiché',
  unavailable: 'Ce graphique n’est pas encore disponible',
};
// Far above any real figure, and low enough for a sum or a difference to stay finite.
const LIMIT = 1e300;
// The sentence that takes the place of the drawing, or null.
export function chartMessage(kind: ChartKind, input: ChartInput): string | null {
  const { result } = input;
  const problem = chartProblems(kind, input)[0];
  if (problem) return problem === 'no-data' ? noData(result.period) : MESSAGES[problem];
  const marks = marksOf(result);
  if (marks.some(({ value, previous }) => Math.max(Math.abs(value ?? 0), Math.abs(previous ?? 0)) > LIMIT))
    return 'Valeur trop grande pour être dessinée';
  // Nothing to share out, which is not a lack of data.
  const share = shapeOf(kind)?.question === 'what-share';
  if (share && partsOf(marks, result.total)?.every(({ weight }) => weight === 0)) return 'Total : 0';
  return null;
}

export function renderChart(kind: ChartKind, input: ChartInput, context: DrawContext): SvgNode {
  const instead = chartMessage(kind, input);
  if (instead) return message(context, instead);
  // Not undefined: `chartMessage` has seen to it.
  const drawn = (shapeOf(kind) as Shape).draw(input);
  const draw = (pen: Pen) => drawn(pen)?.nodes ?? null;
  const from = context.body * 0.9;
  return (
    fit(context, from, draw) ??
    fit(context, from, (pen) => draw({ ...pen, cutMiddle: true })) ??
    message(context, 'Cadre trop petit pour ce graphique')
  );
}
