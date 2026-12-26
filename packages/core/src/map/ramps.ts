import { clean } from '../charts/draw.ts';
import { ticks } from '../charts/steps.ts';
import type { DrawnRenderer, MapSymbol, VisualVariable } from '../schema/renderer.ts';
import {
  type AnySymbol,
  aliasOf,
  type Context,
  type Group,
  type LegendEntry,
  NEUTRAL_LINE,
  named,
  nameOf,
  recolor,
  UNTOLD,
  USUAL,
  unitOf,
} from './legend.ts';
import {
  channelsOf,
  drawnAt,
  hexOf,
  type Rgba,
  type SizeInfo,
  type Stop,
  sizeStops,
  written,
} from './values.ts';

// ---- What says a drawing without classes: the sizes, the colours and the densities. Apart from the legend, which
// gets it when a layer has some.

type Marker = Extract<MapSymbol, { type: 'esriSMS' }>;
const STEPS = 48;
// The SDK reads the first ones of a variable, and no more.
const MOST_STOPS = 8;

// In French, under two is singular. ponytail: only a final « s », on the words before a preposition; the catalogue
// has a true singular if that is not enough.
const SAME = /^(mois|fois|repas|cas|pays|bus|temps|avis|colis|accès|décès|corps|logis)$/i;
function unitFor(value: number, unit: string): string {
  if (Math.abs(value) >= 2) return unit;
  const [, start = '', end = ''] =
    /^(.*?)((?: (?:de|du|des|à|au|aux|en|par|pour|sur) .*| d’.*| d'.*|\/.*)?)$/s.exec(unit) ?? [];
  const words = start
    .split(' ')
    .map((word) => (SAME.test(word) ? word : word.replace(/(?<=\p{L}{3})s$/u, '')));
  return words.join(' ') + end;
}

// ---- What a variable draws for a value. As the SDK does: between two stops in proportion, and the ends beyond them.

// `whole`: no value goes beyond the ends.
function endsOf(stops: readonly Stop<number[]>[], whole: boolean): { from: string; to: string } {
  const [first, last] = [stops[0], stops.at(-1)] as [Stop<number[]>, Stop<number[]>];
  const width = last.value - first.value;
  const [low, high] = [written(first.value, width), written(last.value, width)];
  if (whole) return { from: named(first.label, low), to: width === 0 ? '' : named(last.label, high) };
  return { from: named(first.label, `${low} ou moins`), to: named(last.label, `${high} ou plus`) };
}
function rampOf(
  given: readonly Stop<number[]>[],
  recomputed: boolean,
  color: (draws: number[]) => string,
  most = MOST_STOPS,
): LegendEntry {
  const stops = given.slice(0, most);
  const whole = recomputed && stops.length === given.length;
  const [first, last] = [stops[0], stops.at(-1)] as [Stop<number[]>, Stop<number[]>];
  const width = last.value - first.value;
  const ends = endsOf(stops, whole);
  if (width === 0) {
    const colors = ends.to === '' ? [color(first.draws)] : [color(first.draws), color(last.draws)];
    return { kind: 'ramp', colors, ...ends, marks: [] };
  }
  const colors = Array.from({ length: STEPS }, (_, i) =>
    color(drawnAt(stops, first.value + (width * i) / (STEPS - 1))),
  );
  // The one in the middle: the centre of two colours that go apart.
  const middle = stops.length % 2 === 1 ? stops[(stops.length - 1) / 2] : undefined;
  const at = middle ? (middle.value - first.value) / width : 0;
  const marks = middle && at > 0 && at < 1 ? [{ at, label: written(middle.value, width) }] : [];
  return { kind: 'ramp', colors, ...ends, marks };
}

function sizesOf(info: SizeInfo, symbol: MapSymbol, recomputed: boolean): LegendEntry {
  const whole = recomputed && (info.stops?.length ?? 0) <= MOST_STOPS;
  const stops = sizeStops(info).slice(0, MOST_STOPS);
  const [low, high] = [stops[0]?.value as number, stops.at(-1)?.value as number];
  const sizeAt = (value: number) => drawnAt(stops, value)[0] as number;
  const { from, to } = endsOf(stops, whole);
  const ends = [
    { size: stops[0]?.draws[0] as number, label: from },
    ...(to === '' ? [] : [{ size: stops.at(-1)?.draws[0] as number, label: to }]),
  ];
  // Nothing is drawn for a size of zero: nothing to show either.
  const entry = (sizes: { size: number; label: string }[]): LegendEntry => ({
    ...{ kind: 'sizes', symbol },
    sizes: sizes.filter(({ size }) => size > 0),
  });
  if (low === high) return entry(ends);
  const inner = (value: number) => ({ size: sizeAt(value), label: written(value, high - low) });
  const between = (values: readonly number[]) => values.filter((value) => value > low && value < high);
  const all = stops.map(({ draws }) => draws[0] as number);
  const [first, last] = [all[0], all.at(-1)] as [number, number];
  const goesOneWay = all.every((size, i) => i === 0 || (size - (all[i - 1] as number)) * (last - first) >= 0);
  // Sizes that go up and down: every turn is told.
  const values = goesOneWay
    ? [0.3, 0.6].map((share) =>
        between(ticks(low, high, 20)).reduce(
          (best, value) => {
            const off = (at: number) => Math.abs(sizeAt(at) - first - (last - first) * share);
            return off(value) < off(best) ? value : best;
          },
          (low + high) / 2,
        ),
      )
    : between(stops.map(({ value }) => value));
  const [start, ...rest] = ends;
  return entry([
    start as (typeof ends)[0],
    ...[...new Set(values)].sort((a, b) => a - b).map(inner),
    ...rest,
  ]);
}

function variableGroups(
  context: Context,
  variables: readonly VisualVariable[],
  symbols: readonly AnySymbol[],
): Group[] {
  const { theme, whole, opaque } = context;
  const colored = variables.some(({ type }) => type === 'colorInfo');
  const [symbol] = symbols as [AnySymbol];
  // The colour of the only symbol, if nothing else changes it.
  const own = symbols.length === 1 && !colored && symbol.type !== 'picture' ? symbol.color : null;
  const grey = channelsOf(theme.neutrals[4] as string);
  return variables.map((variable): Group => {
    const group = (entry: LegendEntry): Group => ({
      name: nameOf(context, variable, variable.legendOptions?.title),
      unit: unitOf(context, variable.field),
      entries: [entry],
    });
    if (variable.type === 'colorInfo') {
      const stops = variable.stops.map(({ value, label, color }) => ({ value, label, draws: color }));
      return group(rampOf(stops, whole, (color) => hexOf(opaque(color as Rgba))));
    }
    if (variable.type === 'transparencyInfo') {
      const stops = variable.stops.map(({ value, label, transparency }) => ({
        ...{ value, label },
        draws: [1 - transparency / 100],
      }));
      return group(rampOf(stops, whole, ([share]) => hexOf(opaque(own ?? grey, share))));
    }
    if (symbol.type === 'picture') throw UNTOLD;
    // Sizes change the edge of an area, not the area.
    const line = symbol.type === 'esriSFS' ? (symbol.outline ?? { ...NEUTRAL_LINE, color: grey }) : symbol;
    const kept = symbols.length === 1 && (!colored || symbol.type === 'esriSFS');
    const drawn = recolor(line, (color) => opaque(color));
    return group(sizesOf(variable, kept ? drawn : { ...drawn, color: grey }, whole));
  });
}

function densityGroups(
  context: Context,
  renderer: Extract<DrawnRenderer, { type: 'heatmap' | 'dotDensity' }>,
): Group[] {
  const { opaque, scale } = context;
  if (renderer.type === 'heatmap') {
    const stops = renderer.colorStops.map(({ ratio, color }) => ({ value: ratio, draws: color }));
    const { field, legendOptions } = renderer;
    const { minLabel, maxLabel, title } = legendOptions ?? {};
    const ramp = rampOf(stops, true, (color) => hexOf(opaque(color as Rgba)), stops.length);
    const ends = {
      from: clean(minLabel ?? '') || 'densité faible',
      to: clean(maxLabel ?? '') || 'densité forte',
    };
    return [
      {
        name: nameOf(context, { field }, title),
        unit: '',
        entries: [{ ...ramp, ...ends, marks: [] } as LegendEntry],
      },
    ];
  }
  const { attributes, dotSize = 1, dotValue, referenceScale, legendOptions } = renderer;
  // As the SDK counts.
  const value = referenceScale && scale ? Math.max(1, (dotValue * scale) / referenceScale) : dotValue;
  const unit = unitFor(value, clean(legendOptions?.unit ?? '') || context.unit);
  const dot = `1 point = ${written(value, 0)}${unit && ` ${unit}`}`;
  const note = referenceScale && !scale ? `${dot} au 1:${written(referenceScale, 0)}` : dot;
  const labels = attributes.map(({ label, field }) => clean(label ?? '') || aliasOf(context, field));
  // Large enough for its colour to be seen: the size of a dot says nothing.
  const symbols = attributes.map(
    ({ color }): Marker => ({
      ...{ type: 'esriSMS', style: 'esriSMSSquare', color: opaque(color) },
      size: Math.max(dotSize, USUAL / 2),
    }),
  );
  const one = symbols.length === 1;
  const swatches = symbols.map(
    (symbol, i): LegendEntry => ({ kind: 'swatch', label: one ? note : (labels[i] as string), symbol }),
  );
  return [
    {
      name: clean(legendOptions?.title ?? '') || (one ? (labels[0] as string) : ''),
      unit: '',
      entries: one ? swatches : [...swatches, { kind: 'note', label: note }],
    },
  ];
}

export const ramps = { variableGroups, densityGroups };
export type Ramps = typeof ramps;
