import type { ChartKind, DataResult, SvgNode } from '../schema/index.ts';
import { createPen, type DrawContext, frame, message, type Pen } from './draw.ts';
import { chartMessage, classesOf, marksOf, type Part, partsOf } from './points.ts';
import { bars } from './shapes/bars.ts';
import { donut, stacked } from './shapes/donut.ts';
import { line } from './shapes/line.ts';
import { readingOf } from './shapes/reading.ts';

// Smallest text of a drawing, in points, unless the body of the page is already smaller.
const SMALLEST = 7;

export function renderChart(kind: ChartKind, result: DataResult, context: DrawContext): SvgNode {
  const instead = chartMessage(kind, result);
  if (instead) return message(context, instead);
  const draw = shapeOf(kind, result);
  const smallest = Math.min(SMALLEST, context.body);
  for (let size = context.body * 0.9; ; size *= 0.92) {
    const pen = createPen(context, Math.max(size, smallest));
    const nodes = draw(pen);
    if (nodes) return frame(pen, nodes);
    if (size <= smallest) return message(context, 'Cadre trop petit pour ce graphique');
  }
}

function shapeOf(kind: ChartKind, result: DataResult): (pen: Pen) => SvgNode[] | null {
  const marks = marksOf(result);
  const reading = readingOf(result);
  const ordered = result.grouping.kind === 'time';
  switch (kind) {
    case 'bar':
    case 'grouped-bar':
      return (pen) => bars(pen, marks, reading, { pair: kind === 'grouped-bar', joined: false, ordered });
    case 'histogram': {
      const classes = ordered ? marks : (classesOf(marks) ?? marks);
      return (pen) => bars(pen, classes, reading, { pair: false, joined: true, ordered: true });
    }
    case 'line':
    case 'area':
      return (pen) => line(pen, marks, reading, kind === 'area');
    case 'donut':
    case 'stacked-bar-100': {
      // Not null: `chartMessage` has seen to it.
      const parts = partsOf(marks, result.total) as Part[];
      return (pen) => (kind === 'donut' ? donut : stacked)(pen, parts);
    }
  }
}
