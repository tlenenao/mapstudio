import type { ChartKind, SvgNode } from '../schema/index.ts';
import { type DrawContext, message } from './draw.ts';
import { marksOf, noData, PROTECTED, partsOf } from './points.ts';
import { chartRefusal, drawChart, isTooLarge, shapeOf } from './registry.ts';
import { type ChartInput, type ChartProblem, PROBLEMS } from './shape.ts';

const MESSAGES = {
  'all-masked': PROTECTED,
  'too-many-slices': 'Trop de parts pour cette forme de graphique',
  'no-comparison': 'Aucune comparaison disponible',
  'not-additive': 'Ces valeurs ne s’additionnent pas',
  'negative-values': 'Une valeur négative ne peut pas être une part',
  'not-ordered': 'Ces valeurs ne se suivent pas dans un ordre',
};
const WORDS: Record<Exclude<ChartProblem, 'no-data'>, string> = { ...PROBLEMS, ...MESSAGES };
// The sentence that takes the place of the drawing, or null.
export function chartMessage(kind: ChartKind, input: ChartInput): string | null {
  const { result } = input;
  const problem = chartRefusal(kind, input);
  if (problem)
    return problem === 'no-data'
      ? noData(result.period)
      : WORDS[problem].replace(/^./, (c) => c.toUpperCase());
  const marks = marksOf(result);
  if (isTooLarge(input)) return 'Valeur trop grande pour être dessinée';
  // Nothing to share out, which is not a lack of data.
  const share = shapeOf(kind)?.question === 'what-share';
  if (share && partsOf(marks, result.total)?.every(({ weight }) => weight === 0)) return 'Total : 0';
  return null;
}

export function renderChart(kind: ChartKind, input: ChartInput, context: DrawContext): SvgNode {
  const instead = chartMessage(kind, input);
  if (instead) return message(context, instead);
  const { drawing } = drawChart(kind, input, context);
  return drawing ?? message(context, 'Cadre trop petit pour ce graphique');
}
