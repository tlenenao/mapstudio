import { ASCENT, createPen, type DrawContext, element, frame, max, message, round } from '../charts/draw.ts';
import { formatNumber } from '../charts/numbers.ts';
import type { Renderer, SvgNode } from '../schema/index.ts';
import { between, colorStops, opaque } from './thumbnail.ts';

export type Bin = { from: number; to: number; count: number };

function colorAt(renderer: Renderer, value: number): readonly number[] | null | undefined {
  if (renderer.type === 'heatmap') return renderer.colorStops.at(-1)?.color;
  if (renderer.type === 'dotDensity') return renderer.attributes[0]?.color;
  if (renderer.type === 'uniqueValue') return renderer.defaultSymbol?.color;
  const tint = renderer.visualVariables?.find((one) => one.type === 'colorInfo');
  if (renderer.type === 'simple')
    return tint ? between(colorStops(tint), value).map(Math.round) : renderer.symbol.color;
  // The colour may tell another field than the one that is counted here.
  const own = tint?.field === renderer.field && tint.normalizationField === renderer.normalizationField;
  if (tint && own) return between(colorStops(tint), value).map(Math.round);
  const { classBreakInfos: all } = renderer;
  return (all.find(({ classMaxValue }) => value <= classMaxValue) ?? all.at(-1))?.symbol.color;
}
// As few decimals as possible, for a thousandth of the range.
function written(value: number, range: number): string {
  const allowed = (range || Math.abs(value) || 1) / 1000;
  let decimals = 0;
  while (decimals < 20 && Math.abs(Number(value.toFixed(decimals)) - value) > allowed) decimals++;
  return formatNumber(value, { decimals, unit: '' });
}

/**
 * How many features have each value, in the colours of the drawing, with a line at each limit between classes.
 * `bins`: in order, of what the drawing classifies: the ratio, when it divides. The values take the whole width,
 * from the start of the first bin to the end of the last one: a cursor is placed by the same share.
 */
export function drawHistogram(bins: readonly Bin[], renderer: Renderer, context: DrawContext): SvgNode {
  const most = max(bins.map(({ count }) => count));
  if (most === 0) return message(context, 'Aucune valeur');
  const pen = createPen(context, Math.min(context.body, 8));
  const { width, em, theme } = pen;
  const [low, high] = [(bins[0] as Bin).from, (bins.at(-1) as Bin).to];
  const range = high - low;
  const bottom = pen.height - pen.line;
  const x = (value: number) => ((value - low) / range) * width;
  const bar = (left: number, right: number, count: number, value: number) => {
    // A rare value can be seen.
    const height = Math.max((count / most) * bottom, 0.3);
    const color = colorAt(renderer, value);
    return element('rect', {
      ...{ x: round(left), y: round(bottom - height), width: round(right - left), height: round(height) },
      fill: color ? opaque(color, theme) : theme.colors.line,
    });
  };
  const base = element('path', {
    ...{ d: `M0,${round(bottom)}H${round(width)}`, fill: 'none' },
    ...{ stroke: theme.colors.line, 'stroke-width': theme.strokes.hairline },
  });
  const label = (center: number, value: number) =>
    pen.write(center, bottom + ASCENT * em, written(value, range), { anchor: 'middle' });
  // One value only.
  if (range === 0)
    return frame(pen, [bar(0.45 * width, 0.55 * width, most, low), base, label(width / 2, low)]);

  const limits =
    renderer.type === 'classBreaks'
      ? renderer.classBreakInfos.map((info) => info.classMaxValue).filter((at) => at > low && at < high)
      : [];
  const bars = bins
    .filter(({ count }) => count > 0)
    .flatMap(({ from, to, count }) => {
      const gap = Math.min(0.3, 0.15 * (x(to) - x(from)));
      const starts = [from, ...limits.filter((at) => at > from && at < to)];
      return starts.map((start, i) => {
        const end = starts[i + 1] ?? to;
        return bar(x(start), x(end) - (end === to ? gap : 0), count, (start + end) / 2);
      });
    });
  const lines = limits.map((at) =>
    element('line', {
      ...{ x1: round(x(at)), x2: round(x(at)), y1: 0, y2: round(bottom) },
      ...{ stroke: theme.colors.text, 'stroke-width': theme.strokes.line },
    }),
  );
  // The ends first, then each limit that has room.
  const placed: { center: number; half: number; value: number }[] = [];
  for (const value of [low, high, ...limits]) {
    const half = pen.measure(written(value, range)) / 2;
    const center = Math.min(Math.max(x(value), half), width - half);
    if (placed.every((one) => Math.abs(center - one.center) >= half + one.half + 0.5 * em))
      placed.push({ center, half, value });
  }
  return frame(pen, [...bars, base, ...lines, ...placed.map(({ center, value }) => label(center, value))]);
}
