export { renderChart } from './chart.ts';
export { describeChart, describeKpi } from './describe.ts';
export type { DrawContext, DrawingSize, MeasureText, TextFont } from './draw.ts';
export { describeFigure, type FigureKind, renderFigure } from './figures.ts';
export { renderKpi } from './kpi.ts';
export { formatChange, formatNumber, formatPeriodKey } from './numbers.ts';
export {
  adviseCharts,
  availableCharts,
  chartProblems,
  chartRefusal,
  inputOf,
  isAdvice,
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
export { svgToString } from './svg.ts';
