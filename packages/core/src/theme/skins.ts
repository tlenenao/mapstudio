import {
  bounded,
  contrastRatio,
  DEFAULT_THEME,
  fontFamilySchema,
  hexColorSchema,
  idSchema,
  luminance,
  type PageTheme,
} from '../schema/index.ts';
import { z } from '../schema/zod.ts';
import { ramp, readable, withLuminance } from './colors.ts';

export const charterSchema = z.strictObject({
  colors: z.strictObject({
    primary: hexColorSchema,
    accent: hexColorSchema,
    good: hexColorSchema,
    bad: hexColorSchema,
    neutrals: z.array(hexColorSchema).length(6),
  }),
  series: z.array(hexColorSchema).length(8),
  fonts: z.strictObject({ title: fontFamilySchema, body: fontFamilySchema }),
});
export type Charter = z.infer<typeof charterSchema>;

export const skinSchema = bounded(
  z.strictObject({
    // `themeOf` never looks for a skin with the name of the fixed theme.
    id: idSchema.refine((id) => id !== 'default', { error: 'reserved id' }),
    version: z.int().min(1).max(999_999),
    name: z.string().trim().min(1).max(100),
    base: z.enum(['editorial', 'institutional', 'sober']),
    charter: charterSchema,
  }),
);
export type Skin = z.infer<typeof skinSchema>;
export type SkinBase = Skin['base'];

const { colors, neutrals, series, fonts } = DEFAULT_THEME;
export const DEFAULT_CHARTER: Charter = {
  colors: {
    ...{ primary: colors.primary, accent: colors.accent, good: colors.good, bad: colors.bad },
    neutrals,
  },
  series,
  fonts,
};
const SANS: Charter = { ...DEFAULT_CHARTER, fonts: { ...fonts, title: 'Source Sans 3' } };
export const SKINS: readonly Skin[] = [
  { id: 'editorial', version: 1, name: 'Éditorial', base: 'editorial', charter: DEFAULT_CHARTER },
  { id: 'institutional', version: 1, name: 'Institutionnel', base: 'institutional', charter: SANS },
  { id: 'sober', version: 1, name: 'Sobre', base: 'sober', charter: SANS },
];

type Style = Pick<PageTheme, 'strokes' | 'radius' | 'space' | 'panel' | 'titleWeight' | 'iconStroke'>;
const STYLES: Record<SkinBase, Style> = {
  editorial: {
    strokes: { hairline: 0.09, line: 0.25, accent: 0.7 },
    ...{ radius: 0, space: 1.4, panel: 'none', titleWeight: 700, iconStroke: 0.05 },
  },
  institutional: {
    strokes: { hairline: 0.09, line: 0.25, accent: 0.5 },
    ...{ radius: 1.5, space: 1, panel: 'solid', titleWeight: 700, iconStroke: 0.08 },
  },
  sober: {
    strokes: { hairline: 0.09, line: 0.2, accent: 0.4 },
    ...{ radius: 0, space: 1.2, panel: 'surface', titleWeight: 400, iconStroke: 0.06 },
  },
};

/**
 * The theme of a skin, or null if it does not exist. `charter` replaces the one of the skin.
 * `default@1`, for the infographics made before the skins, is fixed.
 */
export function themeOf(ref: string, skins: readonly Skin[], charter?: Charter): PageTheme | null {
  if (ref === DEFAULT_THEME.ref) return DEFAULT_THEME;
  const skin = skins.find(({ id, version }) => `${id}@${version}` === ref);
  return skin ? build(ref, skin.base, charter ?? skin.charter) : null;
}

function build(ref: string, base: SkinBase, { colors, series, fonts }: Charter): PageTheme {
  const neutrals = colors.neutrals.toSorted((a, b) => luminance(b) - luminance(a));
  const [lightest, , light, , dark, darkest] = neutrals as [string, string, string, string, string, string];
  // Light enough for every text. What is readable on it is also readable on the white paper.
  const surface = readable(lightest, '#000000', 16);
  const on = (color: string, ratio: number) => readable(color, surface, ratio);
  // Pure black is the only one that a printer writes with a single ink. The greys keep the tint of the charter.
  const text = '#000000';
  const ink = on(darkest, 4.5);
  // Whatever its own lightness, the colour with exactly that contrast.
  const at = (color: string, ratio: number) =>
    withLuminance(color, (luminance(surface) + 0.05) / ratio - 0.05);
  // Two colours for the institutional skin; elsewhere one, and greys.
  const several = base === 'institutional';
  const lead = base === 'editorial' ? colors.accent : colors.primary;
  const side = (color: string) => ramp(at(ink, 1.15), at(color, 7), 4);
  return {
    ref,
    colors: {
      background: '#ffffff',
      surface,
      text,
      muted: on(dark, 4.5),
      // Not `readable`, which makes a vivid colour of a tinted white.
      line: at(light, 3.1),
      primary: colors.primary,
      // Where white does not reach 4.5:1, black does.
      onPrimary: contrastRatio('#ffffff', colors.primary) >= 4.5 ? '#ffffff' : text,
      accent: on(colors.accent, 3),
      good: on(colors.good, 4.5),
      bad: on(colors.bad, 4.5),
    },
    series: several
      ? series.map((color) => on(color, 3))
      : alternate(on(lead, 3), surface, (ratio) => at(ink, ratio)),
    fonts,
    neutrals,
    palettes: {
      sequential: ramp(surface, at(lead, 7), 6).slice(1),
      diverging: [
        ...side(several && colors.accent !== lead ? colors.accent : ink).reverse(),
        ...side(lead).slice(1),
      ],
    },
    ...STYLES[base],
  };
}

// Contrast of the greys with the surface. Between the two lists, always more than 1.5:1.
const LIGHT = [3.1, 4.6, 3.8, 3.4];
const DEEP = [15, 10.7, 12.7, 11.6];
// One colour, then light and dark greys in turn: neighbours differ without their hue.
function alternate(lead: string, surface: string, grey: (ratio: number) => string): string[] {
  const [like, unlike] = contrastRatio(lead, surface) > 7 ? [DEEP, LIGHT] : [LIGHT, DEEP];
  return unlike.flatMap((ratio, i) => [i === 0 ? lead : grey(like[i - 1] as number), grey(ratio)]);
}

/** `rank`: the order in which the indicators first appear on the page, from 0. */
export const colorOfIndicator = ({ series }: PageTheme, rank: number): string =>
  series[rank % series.length] as string;
