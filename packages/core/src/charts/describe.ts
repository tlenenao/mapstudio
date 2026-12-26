import type { ChartKind, DataResult } from '../schema/index.ts';
import { endsIn, outsideNote } from './axis.ts';
import { chartMessage, NO_FIGURE, NO_TABLE } from './chart.ts';
import { clean, type DrawContext } from './draw.ts';
import type { FigureKind } from './figures.ts';
import { changeOf, formatAmount, formatExact, formatNumber, formatRange } from './numbers.ts';
import { marksOf, NONE, noData, OTHERS, PROTECTED } from './points.ts';
import {
  annotationsText,
  hasPanels,
  loadedFigures,
  loadedTable,
  outsideOf,
  panelsText,
  shapeOf,
} from './registry.ts';
import type { ChartInput } from './shape.ts';
import type { TableDecor } from './table.ts';

const UNITS = { year: 'année', quarter: 'trimestre', month: 'mois' };
const COMPARED = {
  none: '',
  'previous-period': 'par rapport à la période précédente',
  'previous-year': 'par rapport à la même période de l’année précédente',
};
export const comparedTo = ({ compare }: DataResult): string => COMPARED[compare];
// "Zone" becomes "zone", but an acronym stays as it is.
const lower = (text: string) =>
  /^\p{Lu}\p{Lu}/u.test(text) ? text : text.replace(/^./u, (c) => c.toLowerCase());
const count = (n: number, one: string, many: string) => `${n} ${n < 2 ? one : many}`;
const join = (parts: (string | false)[], separator: string) => parts.filter(Boolean).join(separator);
// Short enough for the 2,000 characters of a text alternative, whatever the names.
const write = (value: number, { decimals, unit }: DataResult) =>
  formatNumber(value, { decimals, unit: clean(unit, 60) });
const exact = (value: number, { decimals, unit }: DataResult) =>
  formatExact(value, { decimals, unit: clean(unit, 60) });
// Null: the indicator has no date.
const periodOf = (period: DataResult['period'] | null) => period !== null && formatRange(period);

export type Trend = { word: 'hausse' | 'baisse' | 'stable'; amount: string };
export function trendOf({ total, previousTotal, additivity, unit }: DataResult): Trend | null {
  if (total === null || previousTotal == null) return null;
  const change = changeOf(total, previousTotal, additivity, unit);
  if (!change) return null;
  const word = change.amount > 0 ? 'hausse' : change.amount < 0 ? 'baisse' : 'stable';
  return { word, amount: formatAmount({ ...change, amount: Math.abs(change.amount) }) };
}

export function describeKpi(label: string, result: DataResult): string {
  const name = clean(label, 200) || clean(result.name, 200);
  const period = periodOf(result.period);
  if (result.total === null) {
    return `${join([name, period], ', ')}. ${result.totalMasked ? PROTECTED : noData(result.period)}.`;
  }
  const trend = trendOf(result);
  const change =
    trend &&
    (trend.word === 'stable'
      ? 'Stable'
      : `${trend.word === 'hausse' ? 'Hausse' : 'Baisse'} de ${trend.amount}`);
  return join(
    [
      `${name} : ${join([write(result.total, result), period], ', ')}.`,
      !!change && `${join([change, comparedTo(result)], ' ')}.`,
    ],
    ' ',
  );
}

/** An axis that the author cut: a slope seems steeper than it is. */
function axisText(kind: ChartKind, input: ChartInput): string {
  const { from = null, to = null } = endsIn(kind, input.options) ?? {};
  const outside = outsideOf(kind, input);
  return join(
    [
      from !== null && from > 0 && `L’axe des valeurs commence à ${exact(from, input.result)}.`,
      to !== null && to < 0 && `L’axe des valeurs s’arrête à ${exact(to, input.result)}.`,
      outside > 0 && `${outsideNote(outside)}.`,
    ],
    ' ',
  );
}
/** With the context of the drawing, also says which annotations find no room in it. */
export function describeChart(kind: ChartKind, input: ChartInput, context?: DrawContext): string {
  const { result } = input;
  const shape = shapeOf(kind);
  const form = shape?.name ?? 'Graphique';
  const { grouping, additivity } = result;
  const name = clean(result.name);
  const by =
    grouping.kind === 'time'
      ? ` par ${UNITS[grouping.unit]}`
      : grouping.kind === 'dimension' && clean(grouping.name)
        ? ` par ${lower(clean(grouping.name))}`
        : '';
  const about = [name + by, periodOf(result.period), kind === 'grouped-bar' && comparedTo(result)];
  // The same sentence as in the drawing.
  const instead = chartMessage(kind, input);
  if (instead) return `${form}. ${join(about, ', ')}. ${instead}.`;
  const annotations = annotationsText(kind, input, context);
  const special = hasPanels(kind, input) ? panelsText(input) : shape?.describe?.(input);
  const axis = axisText(kind, input);
  if (special !== undefined)
    return join([`${form}. ${join(about, ', ')}. ${special}`, axis, annotations], ' ');

  const marks = marksOf(result);
  const own = marks.filter(({ key }) => key !== NONE && key !== OTHERS);
  const shown = own.flatMap(({ label, value }) =>
    value === null ? [] : [{ label: clean(label, 100), value }],
  );
  const none = marks.find(({ key }) => key === NONE);
  const others = marks.find(({ key }) => key === OTHERS);
  const missing = marks.filter((mark) => mark.value === null).length;
  const place = ({ label, value }: (typeof shown)[number]) => {
    const text = write(value, result);
    const equal = shown.filter((other) => write(other.value, result) === text).length > 1;
    return `${label}, ${text}${equal ? ' (à égalité)' : ''}`;
  };
  const highest = shown.reduce((a, b) => (b.value > a.value ? b : a), shown[0] as (typeof shown)[number]);
  const lowest = shown.reduce((a, b) => (b.value < a.value ? b : a), shown[0] as (typeof shown)[number]);
  // "Maximum" alone would claim something about the groups inside "Autres".
  const among = others ? ' affiché' : '';
  const { total } = result;
  return join(
    [
      `${form}.`,
      `${join([...about, shown.length > 0 && count(shown.length, 'valeur', 'valeurs')], ', ')}.`,
      shown.length > 0 && `Maximum${among} : ${place(highest)}.`,
      // The smallest groups are inside "Autres".
      shown.length > 0 && !others && `Minimum${among} : ${place(lowest)}.`,
      none?.value != null && `${none.label} : ${write(none.value, result)}.`,
      others?.value != null && `Autres : ${write(others.value, result)}.`,
      missing > 0 && `${count(missing, 'valeur non disponible', 'valeurs non disponibles')}.`,
      total !== null && `${additivity === 'sum' ? 'Total' : 'Ensemble'} : ${write(total, result)}.`,
      axis,
      annotations,
    ],
    ' ',
  );
}

export function describeFigure(kind: FigureKind, label: string, input: ChartInput): string {
  const { result } = input;
  if (kind === 'figure') return describeKpi(label, result);
  // As the page, which does not show the value without its drawing.
  const about = join([clean(label, 200) || clean(result.name, 200), periodOf(result.period)], ', ');
  return loadedFigures()?.describeFigure(kind, label, input) ?? `${about}. ${NO_FIGURE}.`;
}

/** With the context of the drawing, only the lines that it shows. */
export function describeTable(
  title: string,
  input: ChartInput,
  decor: TableDecor,
  context?: DrawContext,
): string {
  const table = loadedTable();
  const name = clean(title);
  if (!table) return `Tableau${name && ` « ${name} »`}. ${NO_TABLE}.`;
  if (input.result.totalMasked) return `Tableau${name && ` « ${name} »`}. ${PROTECTED}.`;
  const view = table.tableOf(input, decor);
  return table.describeTable(title, context ? table.fitTable(view, context) : view);
}
