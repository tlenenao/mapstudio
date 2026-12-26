import { clean } from '../charts/draw.ts';
import type { LayerSetting } from '../schema/map.ts';
import type { PageTheme } from '../schema/page-theme.ts';
import {
  type DrawnRenderer,
  drawnRendererSchema,
  type MapSymbol,
  type SymbolPicture,
  type VisualVariable,
} from '../schema/renderer.ts';
import { MAX_CATEGORIES } from '../schema/style.ts';
import { cleanRenderer } from '../style/clean.ts';
import { isShownAt } from './ground.ts';
import type { LayerFacts } from './layer.ts';
import type { Ramps } from './ramps.ts';
import { blend, channelsOf, type Rgba, rounded } from './values.ts';

/** What an `image` draws, in millimetres. */
export type Painted = { width: number; height: number; href: string; 'clip-path'?: string };
/** Mixes a picture with the page. `opacity`: that of the layer. */
export type Paint = (picture: SymbolPicture, opacity: number, background: string) => Painted;
export type LegendSymbol = MapSymbol | { type: 'picture'; image: Painted };
// The colours of the symbols are opaque: already mixed with the page.
export type LegendEntry =
  // Without a label: the symbol goes with the title.
  | { kind: 'swatch'; label: string; symbol: LegendSymbol }
  // The colours are at equal steps of the value. `at`: from 0 to 1. `to` is empty when there is one value only.
  | {
      kind: 'ramp';
      colors: readonly string[];
      from: string;
      to: string;
      marks: readonly { at: number; label: string }[];
    }
  // `size`, in points, takes the place of that of the marker, or of the width of the line.
  | { kind: 'sizes'; symbol: MapSymbol; sizes: readonly { size: number; label: string }[] }
  // The name of the field of what follows, when one title is not enough.
  | { kind: 'heading' | 'note'; label: string };
// `layer`: its name, for two legends with the same title.
export type Legend = { title: string; layer: string; entries: LegendEntry[] };
/** The titles, with the name of the layer where two are the same. */
export const titlesOf = (legends: readonly Legend[]): string[] =>
  legends.map(({ title, layer }) => {
    const again = legends.filter((other) => other.title === title).length > 1;
    return again && layer !== title ? `${layer} – ${title}` : title;
  });

export type Group = { name: string; unit: string; entries: LegendEntry[] };

const MISSING = 'Non disponible';
const ALL = 'Toutes les valeurs';
const NOT_TOLD = 'symboles non repris dans cette légende';
// What tools write for "no limit".
const ENDLESS = 1e15;
// Of a symbol whose size says nothing here, in points.
export const USUAL = 8;
// ---- Numbers and words

// Exact, but for the noise of a computation where the width of a class says what counts.
const limitOf = (value: number, width: number) =>
  rounded(value, Number(value.toPrecision(6)) === value ? 0 : width / 1000);
// A label with a figure may tell other limits than the drawing: only words are kept.
export function named(label: string | undefined, range: string): string {
  const words = clean(label ?? '');
  if (words === '' || /\d/.test(words)) return range;
  return range === '' ? words : `${words} (${range})`;
}
const withUnit = (name: string, unit: string) => (unit === '' ? name : `${name} (${unit})`);

// ---- Symbols

export const NEUTRAL_LINE = { type: 'esriSLS', style: 'esriSLSSolid', width: 1.5 } as const;
// Every colour of a symbol, changed.
export function recolor(symbol: MapSymbol, change: (color: Rgba) => Rgba): MapSymbol {
  const of = (color: Rgba | null) => color && change(color);
  if (symbol.type === 'esriSLS') return { ...symbol, color: of(symbol.color) };
  const { outline } = symbol;
  const edge = outline && 'color' in outline ? { ...outline, color: of(outline.color ?? null) } : outline;
  return { ...symbol, color: of(symbol.color), ...(edge && { outline: edge }) } as MapSymbol;
}

// ---- Renderers

export type Context = {
  facts: LayerFacts;
  theme: PageTheme;
  // Of the legend, where `field` is read.
  unit: string;
  field: string | null;
  whole: boolean;
  // Of a scale with two sides: a value equal to it is in the class below.
  center: number | null;
  // Of `color-size`: the field of its colour, and what divides it.
  second: Normalised | null;
  scale: number | null;
  opaque: (color: Readonly<Rgba>, share?: number) => Rgba;
  paint: ((picture: SymbolPicture) => Painted) | null;
  ramps: Ramps | null;
};
export type AnySymbol = MapSymbol | SymbolPicture;
// A variable changes a picture, which is drawn without it.
export const UNTOLD = new Error('not told');
type Normalised = { field?: string | null | undefined; normalizationField?: string | undefined };

export function aliasOf({ facts }: Context, field: string): string {
  const known = facts.fields.find(({ name }) => name.toLowerCase() === field.toLowerCase());
  return clean(known?.alias ?? '') || field;
}
export function nameOf(
  context: Context,
  { field, normalizationField: by }: Normalised,
  title?: string,
): string {
  if (clean(title ?? '') !== '') return clean(title as string);
  const names = [field, by].flatMap((one) => (one ? [aliasOf(context, one)] : []));
  return names.join(' / ');
}
export const unitOf = ({ unit, field }: Context, read: string | null | undefined) =>
  read === field ? unit : '';

type ClassBreaks = Extract<DrawnRenderer, { type: 'classBreaks' }>;
type Swatch = { label: string; symbol: AnySymbol };
function classesOf({ classBreakInfos, minValue }: ClassBreaks, { whole, center }: Context): Swatch[] {
  let end = classBreakInfos[0]?.classMinValue ?? minValue ?? Number.NEGATIVE_INFINITY;
  // The first class that holds a value draws it.
  const ranges = classBreakInfos.flatMap(({ classMinValue, classMaxValue: to, label, symbol }) => {
    const from = Math.max(end, classMinValue ?? end);
    end = Math.max(end, to);
    return from <= to ? [{ from, to, label, symbol }] : [];
  });
  const several = ranges.length > 1;
  // The same for all: the limit between two classes reads the same in both.
  const widths = ranges.map(({ from, to }) => to - from).filter((width) => width > 0 && width < ENDLESS);
  const text = (value: number) => limitOf(value, widths.length > 0 ? Math.min(...widths) : 0);
  const open = (i: number, value: number, last: number) =>
    Math.abs(value) >= ENDLESS || (whole && several && i === last);
  return ranges.map(({ from, to, label, symbol }, i) => {
    const [below, above] = [open(i, from, 0), open(i, to, ranges.length - 1)];
    let range = `${from === center ? 'plus de' : 'de'} ${text(from)} à ${text(to)}`;
    if (below && above) range = '';
    else if (below) range = to === center ? `${text(to)} ou moins` : `moins de ${text(to)}`;
    else if (above) range = `plus de ${text(from)}`;
    else if (from === to) range = text(to);
    return { symbol, label: named(label, range) || ALL };
  });
}
function categoriesOf(renderer: Extract<DrawnRenderer, { type: 'uniqueValue' }>): Swatch[] {
  const seen = new Set<string>();
  const known = renderer.uniqueValueInfos.map(({ value, label, symbol }) => {
    const text = clean(value);
    const none = text === '' || text === '<Null>';
    return { symbol, label: clean(label ?? '') || (none ? 'Non renseigné' : text) };
  });
  // One class may hold several values: they have the same label and the same symbol.
  return known.filter((entry) => {
    const key = JSON.stringify([entry.label, entry.symbol]);
    return !seen.has(key) && seen.add(key);
  });
}

function groupsOf(context: Context, renderer: DrawnRenderer): Group[] {
  const { facts, opaque, theme, scale, ramps } = context;
  const isDrawn = ({ symbol }: { symbol: AnySymbol }) =>
    symbol.type !== 'picture' || !symbol.scales || scale === null || isShownAt(scale, symbol.scales);
  if (renderer.type === 'heatmap' || renderer.type === 'dotDensity') {
    if (!ramps) throw UNTOLD;
    return ramps.densityGroups(context, renderer);
  }

  const variables = renderer.visualVariables ?? [];
  // This variable has no value either where the renderer has none.
  const reads = ({ field, normalizationField: by }: VisualVariable): boolean =>
    renderer.type === 'classBreaks' &&
    (renderer.normalizationType ?? 'esriNormalizeByField') === 'esriNormalizeByField' &&
    field === renderer.field &&
    (!renderer.normalizationField || by === renderer.normalizationField);
  // What the variables decide is not told by the swatches. They leave alone what has no value for them.
  const shown = (symbol: AnySymbol, missing: boolean): LegendSymbol => {
    const [colored, sized] = (['colorInfo', 'sizeInfo'] as const).map((type) =>
      variables.some((variable) => variable.type === type && !(missing && reads(variable))),
    );
    if (symbol.type === 'picture') {
      if (colored || sized || !context.paint) throw UNTOLD;
      return { type: 'picture', image: context.paint(symbol) };
    }
    const own = recolor(symbol, (color) => opaque(color));
    return {
      ...own,
      ...(colored && { color: channelsOf(theme.neutrals[4] as string) }),
      ...(sized && own.type === 'esriSMS' && { size: USUAL }),
      ...(sized && own.type === 'esriSLS' && { width: NEUTRAL_LINE.width }),
    } as MapSymbol;
  };
  const entryOf =
    (missing: boolean) =>
    ({ label, symbol }: Swatch): LegendEntry => ({ kind: 'swatch', label, symbol: shown(symbol, missing) });
  const swatch = entryOf(false);
  const byDefault = (label: string): Swatch[] =>
    'defaultSymbol' in renderer && renderer.defaultSymbol
      ? [{ label: clean(renderer.defaultLabel ?? '') || label, symbol: renderer.defaultSymbol }].filter(
          isDrawn,
        )
      : [];

  let group: Group;
  // Of the values that no class holds, when the variables alone say something.
  let missing: LegendEntry[] = [];
  let symbols: readonly AnySymbol[];
  if (renderer.type === 'simple') {
    if (!isDrawn(renderer)) return [];
    const label = clean(renderer.label ?? '');
    const swatches = [{ label: label === clean(facts.title) ? '' : label, symbol: renderer.symbol }];
    group = { name: '', unit: '', entries: variables.length > 0 ? [] : swatches.map(swatch) };
    symbols = [renderer.symbol];
  } else if (renderer.type === 'classBreaks') {
    const { field, normalizationType: type, normalizationField, legendOptions } = renderer;
    const swatches = classesOf(renderer, context).filter(isDrawn);
    // One class for everything: only the variables say something.
    const single = swatches.length === 1 && swatches[0]?.label === ALL;
    symbols = renderer.classBreakInfos.filter(isDrawn).map(({ symbol }) => symbol);
    let unit = unitOf(context, field);
    if (type === 'esriNormalizeByPercentOfTotal') unit = '% du total';
    if (type === 'esriNormalizeByLog') unit = 'logarithme décimal';
    const name = nameOf(context, { field, normalizationField }, legendOptions?.title);
    const others = byDefault('Autres valeurs').map(entryOf(true));
    if (single && variables.some(reads)) missing = others;
    const entries = [
      ...(single && variables.length > 0 ? [] : swatches.map(swatch)),
      ...(missing.length > 0 ? [] : others),
    ];
    group = { name, unit, entries };
  } else {
    const { field1, field2, field3, legendOptions } = renderer;
    const known = categoriesOf(renderer).filter(isDrawn);
    const swatches = [...known, ...byDefault('Autres')];
    const hidden = swatches.length > MAX_CATEGORIES ? swatches.length - (MAX_CATEGORIES - 1) : 0;
    const names = [field1, field2, field3].flatMap((field) => (field ? [aliasOf(context, field)] : []));
    symbols = swatches.map(({ symbol }) => symbol);
    group = {
      name: clean(legendOptions?.title ?? '') || names.join(', '),
      unit: '',
      entries: [
        ...swatches.slice(0, swatches.length - hidden).map(swatch),
        ...(hidden ? [{ kind: 'note', label: `et ${hidden} autres valeurs` } as const] : []),
      ],
    };
  }
  if (variables.length === 0 || symbols.length === 0) return [group];
  if (!ramps) throw UNTOLD;
  const order = ['sizeInfo', 'colorInfo', 'transparencyInfo'];
  const sorted = variables.toSorted((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  const told = ramps.variableGroups(context, sorted, symbols);
  told[sorted.findIndex(reads)]?.entries.push(...missing);
  const [symbol] = symbols as [AnySymbol];
  const other = 'defaultSymbol' in renderer ? renderer.defaultSymbol : null;
  // The only class has its own colour where the variable of colour has no value.
  if (
    renderer.type === 'classBreaks' &&
    symbols.length === 1 &&
    symbol.type !== 'picture' &&
    symbol.color &&
    other
  ) {
    const own = recolor(symbol, (color) => opaque(color));
    const sample = (label: string): LegendEntry => ({
      ...{ kind: 'swatch', label },
      symbol: own.type === 'esriSMS' ? { ...own, size: USUAL } : own,
    });
    const colors = sorted.findIndex(({ type }) => type === 'colorInfo');
    if (colors >= 0 && !reads(sorted[colors] as VisualVariable)) told[colors]?.entries.push(sample(MISSING));
    // No variable of colour: every colour is missing, as what has no size, or there is one value only.
    if (colors < 0 && context.second) {
      // A picture has none: it is another one.
      const none = `${(other as MapSymbol).color}` === `${symbol.color}`;
      const name = nameOf(context, context.second);
      told.push({ name, unit: '', entries: [sample(none ? MISSING : ALL)] });
    }
  }
  return [...(group.entries.length > 0 ? [group] : []), ...told];
}

function readRenderer(json: unknown): DrawnRenderer | undefined {
  const cleaned = cleanRenderer(json);
  return cleaned.ok ? drawnRendererSchema.safeParse(cleaned.renderer).data : undefined;
}

/**
 * What the drawing of a layer says, read in its renderer and never in its specification: that of an expert or of
 * the web map too. Null: nothing is drawn. `original`: `drawingInfo.renderer` of the layer.
 * `visible` and `opacity` null count as shown and opaque: the caller puts there those of the web map.
 * `scale`: nominal, for the style or the layer that has a range of scales, and the dots whose value follows it.
 * `paint` null: a symbol that is a picture is not told. `ramps` null: neither are the variables and the densities.
 */
export function legendOf(
  { setting, facts, original }: { setting: LayerSetting; facts: LayerFacts; original: unknown },
  theme: PageTheme,
  scale: number | null = null,
  paint: Paint | null = null,
  ramps: Ramps | null = null,
): Legend | null {
  const { style, visible, opacity } = setting;
  if (visible === false || opacity === 0 || facts.problem) return null;
  const spec = style?.spec ?? null;
  const scales = spec?.scales ?? facts.scales;
  if (scales && scale !== null && !isShownAt(scale, scales)) return null;
  const layer = clean(facts.title) || clean(facts.key);
  const renderer = style?.renderer ?? readRenderer(original);
  // A symbol that nothing draws: one of our own would tell a colour that the map does not have.
  const untold: Legend = { title: layer, layer, entries: [{ kind: 'note', label: NOT_TOLD }] };
  if (!renderer) return untold;
  let groups: Group[];
  const context: Context = {
    ...{ facts, theme, scale, ramps },
    unit: clean(spec?.unit ?? ''),
    field: spec?.field ?? null,
    // Then the ends are those of the data: no value is beyond them.
    whole: spec?.breaks === 'recompute',
    center: spec?.type === 'classes' && spec.palette.kind === 'diverging' ? spec.palette.center : null,
    second: spec?.second ? { field: spec.second, normalizationField: spec.normalise?.field } : null,
    opaque: (color, share = 1) => blend(color, share * (opacity ?? 1), theme.colors.background),
    paint: paint && ((picture) => paint(picture, opacity ?? 1, theme.colors.background)),
  };
  try {
    groups = groupsOf(context, renderer);
  } catch (error) {
    if (error === UNTOLD) return untold;
    throw error;
  }
  // No category at all, and nothing for the others.
  if (groups.every(({ entries }) => entries.length === 0)) return null;
  const [first] = groups as [Group];
  const alone = groups.every(({ name, unit }) => name === first.name && unit === first.unit);
  const asked = clean(spec?.title ?? '');
  if (alone)
    return {
      title: withUnit(asked || first.name || layer, first.unit),
      layer,
      entries: groups.flatMap(({ entries }) => entries),
    };
  const entries = groups.flatMap(({ name, unit, entries }, i): LegendEntry[] => {
    const label = withUnit(name, unit);
    const before = groups[i - 1];
    const again = before && withUnit(before.name, before.unit) === label;
    return label === '' || again ? entries : [{ kind: 'heading', label }, ...entries];
  });
  return { title: asked || layer, layer, entries };
}
