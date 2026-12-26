import { formatNumber } from '../charts/numbers.ts';
import type { VisualVariable } from '../schema/renderer.ts';

// Of the legend, and of the panel of a map, which has none.

export type Rgba = [number, number, number, number];
export const channelsOf = (hex: string): Rgba => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  return [r, g, b, 255];
};
export const hexOf = (color: readonly number[]): string =>
  `#${color
    .slice(0, 3)
    .map((channel) => Math.round(channel).toString(16).padStart(2, '0'))
    .join('')}`;
/** A drawing has no transparency: the colour mixed with what is behind it. The only place where it is done. */
export function blend([r, g, b, a]: Readonly<Rgba>, opacity: number, background: string): Rgba {
  const behind = channelsOf(background);
  const share = (a / 255) * opacity;
  const mix = (channel: number, i: number) =>
    Math.round((behind[i] as number) + (channel - (behind[i] as number)) * share);
  return [mix(r, 0), mix(g, 1), mix(b, 2), 255];
}

/** As few decimals as possible, for `allowed`: at most a difference that does not count. */
export function rounded(value: number, allowed: number): string {
  let decimals = 0;
  while (decimals < 20 && Math.abs(Number(value.toFixed(decimals)) - value) > allowed) decimals++;
  return formatNumber(value, { decimals, unit: '' });
}
export const written = (value: number, width: number) =>
  rounded(value, (width || Math.abs(value) || 1) / 1000);
// ---- What a variable draws for a value. As the SDK does: between two stops in proportion, and the ends beyond them.

export type Stop<T> = { value: number; label?: string | undefined; draws: T };
export function drawnAt(stops: readonly Stop<number[]>[], value: number): number[] {
  const [first, last] = [stops[0], stops.at(-1)] as [Stop<number[]>, Stop<number[]>];
  if (value <= first.value) return first.draws;
  if (value >= last.value) return last.draws;
  const next = stops.findIndex((stop) => stop.value > value);
  const [before, after] = [stops[next - 1], stops[next]] as [Stop<number[]>, Stop<number[]>];
  const share = (value - before.value) / (after.value - before.value);
  return before.draws.map((from, i) => from + ((after.draws[i] as number) - from) * share);
}
export type SizeInfo = Extract<VisualVariable, { type: 'sizeInfo' }>;
// The schema wants stops, or the four numbers.
export const sizeStops = (info: SizeInfo): Stop<number[]>[] =>
  info.stops?.map(({ value, label, size }) => ({ value, label, draws: [size] })) ?? [
    { value: info.minDataValue as number, draws: [info.minSize as number] },
    { value: info.maxDataValue as number, draws: [info.maxSize as number] },
  ];
