import type { LayerFacts } from '../map/index.ts';
import {
  contrastRatio,
  fieldSchema,
  MAX_CATEGORIES,
  MAX_CLASSES,
  type PageTheme,
  type StyleSpec,
} from '../schema/index.ts';
import { neutralSpec } from './neutral.ts';
import { categoryColors, classColors, colorsOf, DISTINCT, difference, mix } from './palette.ts';
import { heatColors, orderedPalette, outlineColor, plain, themeFor } from './resolve.ts';

export type StyleFinding = {
  kind:
    | 'raw-count'
    | 'too-many-classes'
    | 'too-many-categories'
    | 'weak-outline'
    | 'weak-steps'
    | 'colour-not-allowed';
  fixes: readonly { label: 'normalise' | 'use-sizes' | 'reduce' | 'outline' | 'charter'; spec: StyleSpec }[];
};
type Fix = StyleFinding['fixes'][number];
export type StyleContext = {
  theme: PageTheme;
  freeColors: boolean;
  /** What the catalogue says of a field. Null: nothing. */
  isRatio: (field: string) => boolean | null;
  /** How many values the field has, when it is known. */
  categories?: number;
};

/** What a reader of this map could take wrong, and the styles that say it right. A warning, never a refusal. */
export function diagnose(spec: StyleSpec, layer: LayerFacts, context: StyleContext): StyleFinding[] {
  const kinds = find(spec, layer, context);
  return kinds.map((kind) => ({
    kind,
    // A fix that would not mend it, or would bring something else, is not one.
    fixes: fixesOf(kind, spec, layer, context).filter((fix) => {
      const left = find(fix.spec, layer, context);
      return !left.includes(kind) && left.every((other) => kinds.includes(other));
    }),
  }));
}

function find(spec: StyleSpec, layer: LayerFacts, context: StyleContext): StyleFinding['kind'][] {
  const found: [StyleFinding['kind'], boolean][] = [
    ['raw-count', isRawCount(spec, layer, context)],
    ['too-many-classes', spec.type === 'classes' && spec.classes > MAX_CLASSES],
    ['too-many-categories', spec.type === 'categories' && (context.categories ?? 0) >= MAX_CATEGORIES],
    ['weak-outline', hasWeakOutline(spec, layer, themeFor(spec, layer.geometry, context.theme))],
    ['weak-steps', hasWeakSteps(spec, layer, context)],
    ['colour-not-allowed', !context.freeColors && hasOtherColors(spec, context.theme)],
  ];
  return found.filter(([, is]) => is).map(([kind]) => kind);
}

function fixesOf(
  kind: StyleFinding['kind'],
  spec: StyleSpec,
  layer: LayerFacts,
  context: StyleContext,
): Fix[] {
  const { isRatio } = context;
  const { palette, outline } = spec;
  const charter: Fix = {
    label: 'charter',
    spec: {
      ...spec,
      palette: neutralSpec(spec.type).palette,
      outline: outline && { ...outline, color: null },
    },
  };
  // Limits by hand do not fit another count or another measure.
  const computed: StyleSpec =
    spec.method === 'manual' ? { ...spec, method: 'natural-breaks', limits: null } : spec;
  switch (kind) {
    case 'raw-count': {
      // Nor does a centre.
      const bare: StyleSpec =
        palette.kind === 'diverging'
          ? { ...computed, palette: { kind: 'sequential', reversed: palette.reversed } }
          : computed;
      const field = denominatorOf(layer, spec.field, isRatio);
      // The title and the unit were those of the count.
      const ratio: StyleSpec | null = field
        ? { ...bare, normalise: { by: 'field', field }, title: null, unit: null }
        : null;
      return [
        ...(ratio ? [{ label: 'normalise', spec: ratio } as const] : []),
        { label: 'use-sizes', spec: { ...bare, type: 'size', normalise: null } },
      ];
    }
    case 'too-many-classes':
      return [{ label: 'reduce', spec: { ...computed, classes: MAX_CLASSES } }];
    case 'too-many-categories':
      // `resolve` groups them: the author can only choose another field.
      return [];
    case 'weak-outline':
      // A line has none: its width says the value, in one colour that is seen.
      if (layer.geometry === 'line')
        return [
          ...(spec.type === 'classes' || spec.type === 'gradient'
            ? [{ label: 'use-sizes', spec: { ...computed, type: 'size' } } as const]
            : []),
          charter,
        ];
      return [
        { label: 'outline', spec: { ...spec, outline: { color: null, width: outline?.width ?? 0.5 } } },
      ];
    case 'weak-steps': {
      const fewer = [6, 5, 4, 3, 2]
        .filter((classes) => spec.type === 'classes' && classes < spec.classes)
        .map((classes) => ({ ...computed, classes }))
        .find((candidate) => !hasWeakSteps(candidate, layer, context));
      return [...(fewer ? [{ label: 'reduce', spec: fewer } as const] : []), charter];
    }
    case 'colour-not-allowed':
      return [charter];
  }
}

function isRawCount(
  { type, field, normalise }: StyleSpec,
  { geometry, fields }: LayerFacts,
  { isRatio }: StyleContext,
) {
  if ((type !== 'classes' && type !== 'gradient') || !field || normalise || geometry !== 'polygon')
    return false;
  const known = fields.find(({ name }) => name === field);
  return (!known || known.kind === 'number') && isRatio(field) !== true;
}

// People first: an area gives a density, which says less.
const DENOMINATORS = [
  'population pop people habitants inhabitants residents menages households logements dwellings',
  'area surface superficie',
].map((words) => new Set(words.split(' ')));
const AROUND = new Set('total totale tot nb nbr nombre number count sum of de d en in km ha m sq'.split(' '));
// Every word must be known: « change of the population » divides nothing.
function rankOf(text: string): number {
  const words = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((word) => word !== '' && !AROUND.has(word));
  return words.length === 1 ? DENOMINATORS.findIndex((known) => known.has(words[0] as string)) : -1;
}
/** The field that this count can be divided by: people first, then an area. */
export function denominatorOf(
  { fields }: LayerFacts,
  field: string | null,
  isRatio: StyleContext['isRatio'],
): string | null {
  const known = fields.find(({ name }) => name === field);
  const own = known ? Math.max(rankOf(known.name), rankOf(known.alias)) : -1;
  const names = fields
    .filter(({ name, kind }) => kind === 'number' && name !== field && fieldSchema.safeParse(name).success)
    .filter(({ name }) => isRatio(name) !== true)
    .map(({ name, alias }) => ({ name, rank: Math.max(rankOf(name), rankOf(alias)) }))
    // People for each person, or for each household, say nothing of a place.
    .filter(({ rank }) => rank >= 0 && rank !== own)
    .sort((a, b) => a.rank - b.rank);
  return names[0]?.name ?? null;
}

// Every colour that the style may draw. Around a centre, the two sides as even as they can be.
function colorsIn(
  { type, palette, classes }: StyleSpec,
  theme: PageTheme,
  values = MAX_CATEGORIES,
): string[] {
  const ordered = orderedPalette(palette);
  switch (type) {
    case 'classes': {
      const below = Math.floor(classes / 2);
      return classColors(ordered, below, classes - below, theme);
    }
    case 'gradient':
    case 'color-size':
      return colorsOf(ordered, ordered.kind === 'custom' ? Math.max(ordered.colors.length, 2) : 5, theme);
    case 'categories':
      return palette.kind === 'custom'
        ? palette.colors
        : categoryColors(palette, Math.min(values, MAX_CATEGORIES - 1), theme);
    case 'heatmap':
      return heatColors(palette, theme);
    default:
      return [plain(palette, theme)];
  }
}

// As they are seen: through the opacity, on the page.
const shown = (color: string, { opacity }: StyleSpec, { colors }: PageTheme) =>
  mix(colors.background, color, opacity);
function hasWeakSteps(spec: StyleSpec, layer: LayerFacts, { categories, ...context }: StyleContext): boolean {
  const theme = themeFor(spec, layer.geometry, context.theme);
  const colors = colorsIn(spec, theme, categories).map((color) => shown(color, spec, theme));
  return colors.some((color, i) => colors.slice(0, i).some((other) => difference(color, other) < DISTINCT));
}

// A heat map has no outline. Nor does a line: it is seen by its own colour.
function hasWeakOutline(spec: StyleSpec, { geometry }: LayerFacts, theme: PageTheme): boolean {
  if (spec.type === 'heatmap') return false;
  const { background } = theme.colors;
  const seen = (color: string) => shown(color, spec, theme);
  const line = geometry !== 'line' && spec.outline ? seen(outlineColor(spec, theme)) : null;
  if (line && contrastRatio(line, background) >= 3) return false;
  // Without an outline, an area is seen by its own colour.
  return colorsIn(spec, theme).some((color) => contrastRatio(seen(color), line ?? background) < 3);
}

function hasOtherColors({ palette, outline }: StyleSpec, theme: PageTheme): boolean {
  const { colors, series, neutrals, palettes } = theme;
  const own = [
    ...Object.values(colors),
    ...series,
    ...neutrals,
    ...palettes.sequential,
    ...palettes.diverging,
  ];
  const known = new Set(own.map((color) => color.toLowerCase()));
  const used = [...(palette.kind === 'custom' ? palette.colors : []), outline?.color ?? null];
  return used.some((color) => color !== null && !known.has(color.toLowerCase()));
}
