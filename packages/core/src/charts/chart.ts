import type { ChartKind, SvgNode } from '../schema/index.ts';
import { type DrawContext, fitChart, message } from './draw.ts';
import type { FigureKind } from './figures.ts';
import { renderKpi } from './kpi.ts';
import { marksOf, noData, PROTECTED, partsOf } from './points.ts';
import { chartRefusal, formOf, isTooLarge, loadedFigures, loadedTable, shapeOf } from './registry.ts';
import { type ChartInput, type ChartProblem, PROBLEMS } from './shape.ts';
import type { TableDecor } from './table.ts';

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
  if (problem === 'no-data') return noData(result.period);
  if (problem) {
    const example = (problem === 'codes-differ' && shapeOf(kind)?.example?.(input)) || '';
    return WORDS[problem].replace(/^./, (c) => c.toUpperCase()) + example;
  }
  const marks = marksOf(result);
  if (isTooLarge(input)) return 'Valeur trop grande pour être dessinée';
  // Nothing to share out, which is not a lack of data.
  const share = shapeOf(kind)?.question === 'what-share';
  if (share && partsOf(marks, result.total)?.every(({ weight }) => weight === 0)) return 'Total : 0';
  return null;
}

/** Without any words instead. Null: it cannot be drawn, or not in this frame. */
export const pictureOf = (kind: ChartKind, input: ChartInput, context: DrawContext): SvgNode | null =>
  chartMessage(kind, input) === null ? fitChart(context, formOf(kind, input)) : null;
export function renderChart(kind: ChartKind, input: ChartInput, context: DrawContext): SvgNode {
  const instead = chartMessage(kind, input);
  if (instead) return message(context, instead);
  return pictureOf(kind, input, context) ?? message(context, 'Cadre trop petit pour ce graphique');
}

export const NO_FIGURE = 'Ce chiffre n’a pas pu être chargé';
/** A key figure. Its target is one of the options. */
export function renderFigure(
  kind: FigureKind,
  label: string,
  input: ChartInput,
  context: DrawContext,
): SvgNode {
  if (kind === 'figure') return renderKpi(label, input.result, context);
  return loadedFigures()?.renderFigure(kind, label, input, context) ?? message(context, NO_FIGURE);
}

export const NO_TABLE = 'Ce tableau n’a pas pu être chargé';
export function renderTable(input: ChartInput, decor: TableDecor, context: DrawContext): SvgNode {
  const table = loadedTable();
  if (input.result.totalMasked && input.result.points.length === 0) return message(context, PROTECTED);
  return table ? table.renderTable(table.tableOf(input, decor), context) : message(context, NO_TABLE);
}
