export { isAxisIgnored, WITH_AXIS, WITH_ICON, WITH_LABELS } from './axis.ts';
export { pictureOf, renderChart, renderFigure, renderTable } from './chart.ts';
export { describeChart, describeFigure, describeKpi, describeTable } from './describe.ts';
export type { DrawContext, DrawingSize, MeasureText, TextFont } from './draw.ts';
export type { FigureKind } from './figures.ts';
export { renderKpi } from './kpi.ts';
export { formatChange, formatNumber, formatPeriodKey, formatRange } from './numbers.ts';
export {
  adviseCharts,
  availableCharts,
  chartProblems,
  chartRefusal,
  figureProblem,
  hiddenAnnotations,
  inputOf,
  isAdvice,
  loadedFigures,
  loadFigures,
  loadTable,
  markAt,
  missingCharts,
  outsideOf,
  PANELS,
  prepareBlocks,
  prepareCharts,
  questionOf,
  tableProblem,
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
  TypedCells,
  ZoneShapes,
} from './shape.ts';
export { PROBLEMS } from './shape.ts';
export { svgToString } from './svg.ts';
export type { TableChange, TableDecor, TableView } from './table.ts';
