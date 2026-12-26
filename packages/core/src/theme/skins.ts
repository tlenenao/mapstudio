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
import { DISTINCT, difference } from '../style/palette.ts';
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

const skinFields = {
  // `themeOf` never looks for a skin with the name of the fixed theme.
  id: idSchema.refine((id) => id !== 'default', { error: 'reserved id' }),
  version: z.int().min(1).max(999_999),
  name: z.string().trim().min(1).max(100),
  base: z.enum(['editorial', 'institutional', 'sober']),
};
export const skinSchema = bounded(
  z.strictObject({
    ...skinFields,
    charter: charterSchema,
    /** An image of the service, that a person in charge of the settings sent. Only in a skin of the organisation. */
    logo: z.uuid().optional(),
  }),
);
export type Skin = z.infer<typeof skinSchema>;
export type SkinBase = Skin['base'];
/** What a person gives for their own skin. The service names it. */
export const ownSkinSchema = bounded(
  z.strictObject({ name: skinFields.name, base: skinFields.base, charter: charterSchema }),
);
export type OwnSkin = z.infer<typeof ownSkinSchema>;
/** Before the identifier of the skin of a person. No other skin may take it. */
export const OWN_SKIN = 'own-';
/** The entry that holds the charter of the organisation. */
export const CHARTER_SKIN = 'charter';

const { colors, neutrals, series, fonts } = DEFAULT_THEME;
export const DEFAULT_CHARTER: Charter = {
  colors: {
    ...{ primary: colors.primary, accent: colors.accent, good: colors.good, bad: colors.bad },
    neutrals,
  },
  // The last one is a brown: the grey of the fixed theme is taken for the pink by who does not see green.
  series: [...series.slice(0, -1), '#5c4033'],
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
  const [lead, second] =
    base === 'editorial' ? [colors.accent, colors.primary] : [colors.primary, colors.accent];
  const side = (color: string) => ramp(at(ink, 1.15), at(color, 7), 4);
  // Under a centre, the other colour of the charter. Greys, which look like missing values, only when it would be
  // taken for the first one, by those who see fewer colours too.
  const other = difference(at(lead, 7), at(second, 7)) >= DISTINCT ? second : ink;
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
      ? steps(on(series[0] as string, 3), series, surface, at)
      : alternate(on(lead, 3), surface, (ratio) => at(ink, ratio)),
    fonts,
    neutrals,
    palettes: {
      sequential: ramp(surface, at(lead, 7), 6).slice(1),
      diverging: [...side(other).reverse(), ...side(lead).slice(1)],
    },
    ...STYLES[base],
  };
}

/**
 * The colours of the charter, at four lightnesses in turn: neighbours, and every two of the first four, differ without
 * their hue. The first one stays as it is.
 */
function steps(
  lead: string,
  series: readonly string[],
  surface: string,
  at: (color: string, ratio: number) => string,
): string[] {
  const own = contrastRatio(lead, surface);
  const beside = own >= 7.4 || (own >= 3.9 && own < 6) ? own / 1.25 : own * (own < 3.9 ? 3 : 1.25);
  const ratios = own >= 6 ? [own, LEAST, beside, 3.9] : [own, own * 1.5, beside, own * 1.9];
  // The fifth has the lightness of the first one. Beside black, nothing would be left of its hue.
  const ratio = (i: number) => (i === 4 ? Math.min(own, 12) : (ratios[i % 4] as number));
  return series.map((color, i) => (i === 0 ? lead : at(color, ratio(i))));
}

// Contrast of the greys with the surface.
const [LEAST, MOST] = [3.1, 15.9];
/**
 * One colour and seven greys, in equal steps of contrast on both sides of it: every two differ without their hue. Each
 * is as far as possible from those before it, and two steps from its neighbour.
 */
function alternate(lead: string, surface: string, grey: (ratio: number) => string): string[] {
  const own = contrastRatio(lead, surface);
  // For `lighter` greys on one side.
  const steps = (lighter: number) => [
    lighter === 0 ? 0 : Math.log(own / LEAST) / lighter,
    lighter === 7 ? 0 : Math.log(MOST / own) / (7 - lighter),
  ];
  const least = (lighter: number) =>
    Math.min(...steps(lighter).filter((step, i) => step || lighter !== 7 * i));
  const lighter = [0, 1, 2, 3, 4, 5, 6, 7].reduce((a, b) => (least(b) > least(a) ? b : a));
  const [down = 0, up = 0] = steps(lighter);
  const ratios = Array.from(
    { length: 8 },
    (_, i) => own * Math.exp((i - lighter) * (i < lighter ? down : up)),
  );
  const far = (a: number, b: number) => Math.abs(Math.log((ratios[a] as number) / (ratios[b] as number)));
  const order = (found: readonly number[]): readonly number[] | null => {
    const last = found.at(-1) as number;
    // The cycle starts again after the last one.
    if (found.length === 8) return Math.abs(last - lighter) > 1 ? found : null;
    const near = (i: number) => Math.min(...found.map((other) => far(i, other)));
    // The first four, which most charts stop at, are all two steps apart.
    const isClose = (i: number) => (found.length < 4 ? found : [last]).some((one) => Math.abs(i - one) < 2);
    const left = ratios.flatMap((_, i) => (found.includes(i) || isClose(i) ? [] : [i]));
    for (const next of left.sort((a, b) => near(b) - near(a))) {
      const rest = order([...found, next]);
      if (rest) return rest;
    }
    return null;
  };
  return (order([lighter]) as number[]).map((i) => (i === lighter ? lead : grey(ratios[i] as number)));
}

/** What a skin changes in a colour of its charter, to keep it readable. `rank`: from 1, in the list that holds it. */
export type Correction = {
  token: 'primary' | 'accent' | 'good' | 'bad' | 'surface' | 'line' | 'muted' | 'series';
  rank: number;
  from: string;
  to: string;
};
export function correctionsOf({ base, charter }: Pick<Skin, 'base' | 'charter'>): Correction[] {
  const { colors, series } = build('', base, charter);
  const asked = charter.colors;
  // In the order of the person, and by their lightness for `build`.
  const greys = asked.neutrals
    .map((color, i) => ({ color, rank: i + 1 }))
    .toSorted((a, b) => luminance(b.color) - luminance(a.color));
  const all = [
    // Only this skin draws a line of a chart in it. The areas keep the colour.
    ...(base === 'sober' ? [['primary', 1, asked.primary, series[0]] as const] : []),
    ...(['accent', 'good', 'bad'] as const).map((name) => [name, 1, asked[name], colors[name]] as const),
    ...(
      [
        [0, 'surface'],
        [2, 'line'],
        [4, 'muted'],
      ] as const
    ).map(([at, name]) => {
      const { color, rank } = greys[at] as { color: string; rank: number };
      return [name, rank, color, colors[name]] as const;
    }),
    // The other skins make greys of their own.
    ...(base === 'institutional' ? charter.series : []).map(
      (color, i) => ['series', i + 1, color, series[i]] as const,
    ),
  ];
  return all.flatMap(([token, rank, from, to]) =>
    from.toLowerCase() === to ? [] : [{ token, rank, from, to: to as string }],
  );
}

/** The series, two by two and from 1, that somebody would take for one another. */
export const lookAlikes = ({ series }: Pick<PageTheme, 'series'>): [number, number][] =>
  series.flatMap((one, i) =>
    series.flatMap((other, j): [number, number][] =>
      j > i && difference(one, other) < DISTINCT ? [[i + 1, j + 1]] : [],
    ),
  );

/** `rank`: the order in which the indicators first appear on the page, from 0. */
export const colorOfIndicator = ({ series }: PageTheme, rank: number): string =>
  series[rank % series.length] as string;
