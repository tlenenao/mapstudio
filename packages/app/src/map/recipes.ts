import { type AppSettings, type LayerFacts, type StyleSpec, sameLayer } from '@mapstudio/core';

type Fields = LayerFacts['fields'];

// ---- The limits between classes

const tidy = (value: number) => Number(value.toPrecision(12)) + 0;
/** Of a press on an arrow: a power of ten, from 50 to 500 of them between the two ends. */
export const stepOf = (low: number, high: number): number =>
  high > low ? 10 ** Math.floor(Math.log10((high - low) / 50)) : 1;
/** Between what a limit must stay, without reaching either. */
export const roomOf = (
  limits: readonly number[],
  i: number,
  [low, high]: readonly [number, number],
): [number, number] => [limits[i - 1] ?? Math.min(low, limits[i] ?? low), limits[i + 1] ?? high];
/** The same limits, with this one there, or as near as its neighbours let it. */
export function moveLimit(
  limits: readonly number[],
  i: number,
  to: number,
  ends: readonly [number, number],
): number[] {
  const step = stepOf(...ends);
  const [above, below] = roomOf(limits, i, ends);
  let next = tidy(Math.round(to / step) * step);
  if (next <= above) next = tidy((Math.floor(above / step + 1e-9) + 1) * step);
  if (next >= below) next = tidy((Math.ceil(below / step - 1e-9) - 1) * step);
  // Not even one step between the two.
  if (next <= above || next >= below) return [...limits];
  return limits.with(i, next);
}
/** The limits by hand: as many classes as they make. */
export const toLimits = (spec: StyleSpec, limits: readonly number[]): StyleSpec => ({
  ...spec,
  method: 'manual',
  classes: limits.length + 1,
  limits: [...limits],
});

// Whole words, once the accents are gone. A digit ends a word: « part2024 ».
const RATIO =
  /%|(?<![a-z])(p(our)? 1[ 0]*0(?!\d)|(taux|part|ratio|densite|moyenne|mediane|par habitant|indice|pct|rate|percent)(?![a-z]))/;
const saysRatio = (text: string) =>
  RATIO.test(
    text
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .replace(/[^a-z\d%]+/g, ' '),
  );
/** Which fields of a layer are ratios. The catalogue has the last word, then the alias and the name. Null: not known. */
export function ratiosOf(url: string | null, indicators: AppSettings['indicators'], fields: Fields) {
  const known = new Map<string, boolean>();
  for (const { name, alias } of fields)
    if (saysRatio(alias) || saysRatio(name)) known.set(name.toLowerCase(), true);
  for (const { source, measure, additivity } of indicators) {
    if (url === null || additivity === 'none' || !('field' in measure)) continue;
    if (sameLayer(source.layerUrl, url)) known.set(measure.field.toLowerCase(), additivity === 'ratio');
  }
  return (field: string): boolean | null => known.get(field.toLowerCase()) ?? null;
}

/** The fields of a style that its layer no longer has. */
export const isLost = ({ field, second, normalise }: StyleSpec, fields: Fields): boolean =>
  [field, second, normalise?.field].some(
    (name) => name != null && !fields.some((one) => one.name.toLowerCase() === name.toLowerCase()),
  );
