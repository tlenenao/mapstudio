import type { DataResult, SvgNode } from '../schema/index.ts';
import type { DrawContext } from './draw.ts';
import { renderFigure } from './figures.ts';
import { inputOf } from './registry.ts';

export const renderKpi = (label: string, result: DataResult, context: DrawContext): SvgNode =>
  renderFigure('figure', label, inputOf(result), context);
