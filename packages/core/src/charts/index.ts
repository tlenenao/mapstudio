export { renderChart } from './chart.ts';
export { describeChart, describeKpi } from './describe.ts';
// Loaded with the first table: `const { tableOf, renderTable } = await loadTable()`.
export const loadTable = () => import('./table.ts');
export type { DrawContext, DrawingSize, MeasureText, TextFont } from './draw.ts';
export type { FigureKind } from './figures.ts';
export { renderKpi } from './kpi.ts';
export { formatChange, formatNumber, formatPeriodKey } from './numbers.ts';
export {
  adviseCharts,
  availableCharts,
  chartProblems,
  chartRefusal,
  hiddenAnnotations,
  inputOf,
  isAdvice,
  missingCharts,
  PANELS,
  prepareBlocks,
  prepareCharts,
} from './registry.ts';
export type {
  Box,
  ChartInput,
  ChartProblem,
  Drawn,
  Family,
  Icon,
  Question,
  Shape,
  ZoneShapes,
} from './shape.ts';
export { PROBLEMS } from './shape.ts';
/** `renderFigure` and `describeFigure`: too heavy for a page that has none of the figures that need them. */
export const loadFigures = () => import('./figures.ts');
export { svgToString } from './svg.ts';
export type { TableChange, TableDecor, TableView } from './table.ts';
