import {
  contrastRatio,
  type FontFamily,
  fontFamilySchema,
  luminance,
  withinLimits,
} from '../../schema/index.ts';
import { ramp, readable } from '../colors.ts';
import { type Charter, DEFAULT_CHARTER } from '../skins.ts';
import { readColor } from './color.ts';
import { find, own } from './read.ts';

export { parseColor } from './color.ts';

/**
 * A token whose value is not the one of the theme. `from` is empty when the theme gives nothing usable.
 * `adjusted`, for the primary and the accent: the charter keeps `from`, for the areas; lines are drawn in `to`.
 */
export type ThemeNote = {
  token: 'primary' | 'accent' | 'neutrals' | 'title-font' | 'body-font';
  kind: 'missing' | 'transparent' | 'replaced' | 'adjusted';
  from: string;
  to: string;
};
type Color = ReturnType<typeof readColor>;

const PATHS = {
  old: () => ({
    primary: ['colors.primary'],
    // "secondary" is a grey there: it goes to the neutrals.
    accent: ['colors.primary'],
    grey: ['colors.secondary'],
    background: ['body.bg', 'colors.palette.light.100'],
    text: ['body.color', 'colors.dark'],
    title: 'typography.fontFamilyBase',
    body: 'typography.fontFamilyBase',
  }),
  new: (mode: string) => ({
    primary: [`sys.color.${mode}.primary.main`, 'src.primary.color'],
    accent: [`sys.color.${mode}.secondary.main`, 'src.secondary.color'],
    grey: [],
    background: [`sys.color.${mode}.surface.background`],
    text: [`sys.color.${mode}.surface.backgroundText`],
    title: 'sys.typography.h1.fontFamily',
    body: 'sys.typography.body.fontFamily',
  }),
};

/**
 * The charter of a published Experience Builder application. `item` only holds what differs from `base`, the
 * variables of its theme, or null when they could not be read. Null when `item` is not such an application.
 */
export function charterOfTheme(
  item: unknown,
  base: unknown,
): { charter: Charter; notes: ThemeNote[]; generation: 'old' | 'new' } | null {
  if (!withinLimits(item)) return null;
  const has = (key: string, type: string) => own(item, key) !== null && typeof own(item, key) === type;
  if (!has('theme', 'string') && !has('customTheme', 'object') && !has('customThemeOptions', 'object'))
    return null;
  const variables = withinLimits(base) ? base : null;
  const generation = generationOf(variables, has('customThemeOptions', 'object'));
  const trees = [own(item, generation === 'new' ? 'customThemeOptions' : 'customTheme'), variables];
  const paths = PATHS[generation](find(trees, ['sys.color.mode']) === 'dark' ? 'dark' : 'light');
  const colorAt = (at: readonly string[]) => readColor(find(trees, at));

  const { colors, fonts } = DEFAULT_CHARTER;
  const { neutrals, note } = neutralsOf(colorAt(paths.background), colorAt(paths.text), colorAt(paths.grey));
  const notes: ThemeNote[] = note ? [{ token: 'neutrals', ...note }] : [];
  const vivid = (token: 'primary' | 'accent') => {
    const color = colorAt(paths[token]);
    if (color.hex === null) {
      notes.push({ token, kind: color.problem, from: '', to: colors[token] });
      return colors[token];
    }
    // As `themeOf` does for the lines.
    const to = readable(color.hex, neutrals[0] as string, 3);
    if (to !== color.hex) notes.push({ token, kind: 'adjusted', from: color.hex, to });
    return color.hex;
  };
  const font = (token: 'title' | 'body'): FontFamily => {
    const asked = fontName(find(trees, [paths[token]]));
    const known = fontFamilySchema.options.find((name) => name.toLowerCase() === asked.toLowerCase());
    if (known) return known;
    const to = asked ? 'Source Sans 3' : fonts[token];
    notes.push({ token: `${token}-font`, kind: asked ? 'replaced' : 'missing', from: asked, to });
    return to;
  };
  const charter: Charter = {
    ...DEFAULT_CHARTER,
    colors: { ...colors, primary: vivid('primary'), accent: vivid('accent'), neutrals },
    fonts: { title: font('title'), body: font('body') },
  };
  return { charter, notes, generation };
}

function generationOf(base: unknown, options: boolean): 'old' | 'new' {
  if (['src', 'ref', 'sys'].some((key) => own(base, key) !== undefined)) return 'new';
  return options && own(base, 'colors') === undefined ? 'new' : 'old';
}

const isDark = (color: string) => contrastRatio(color, '#ffffff') > contrastRatio(color, '#000000');

function neutralsOf(background: Color, text: Color, grey: Color) {
  const { neutrals } = DEFAULT_CHARTER.colors;
  const [lightest, darkest] = [neutrals[0] as string, neutrals[5] as string];
  const noteOf = (
    color: Color,
    to: string,
    kind: 'replaced' | 'adjusted',
  ): Omit<ThemeNote, 'token'> | null => {
    if (color.hex === null) return { kind: color.problem, from: '', to };
    return color.hex === to ? null : { kind, from: color.hex, to };
  };
  // The page stays light, to be printed. A light text alone also tells a dark theme.
  if (background.hex ? isDark(background.hex) : text.hex && !isDark(text.hex))
    return { neutrals, note: noteOf(background, lightest, 'replaced') };

  // Light enough for `themeOf` to keep it as it is.
  const paper = readable(background.hex ?? lightest, '#000000', 16);
  const ink = readable(text.hex ?? darkest, paper, 4.5);
  const steps = background.hex || text.hex ? ramp(paper, ink, 6) : neutrals;
  const note = noteOf(background, paper, 'adjusted') ?? noteOf(text, ink, 'adjusted');
  if (grey.hex === null) return { neutrals: steps, note };
  // The grey of the theme takes the place of the nearest step between the two ends.
  const level = luminance(grey.hex);
  if (level >= luminance(paper) || level <= luminance(ink)) return { neutrals: steps, note };
  const away = (step: number) => Math.abs(luminance(steps[step] as string) - level);
  const nearest = [1, 2, 3, 4].reduce((best, step) => (away(step) < away(best) ? step : best));
  return { neutrals: steps.with(nearest, grey.hex), note };
}

// The first family of a list, if it is a plain name: it is shown to the person, and looked for in the catalogue.
function fontName(value: unknown): string {
  if (typeof value !== 'string' || value.length > 200) return '';
  const name = (value.split(',')[0] as string).replace(/["']/g, '').trim();
  return /^[\p{L}\p{N} _-]{1,60}$/u.test(name) ? name : '';
}

/** The name in `themes/<name>/`, or null: the address of the theme is built with it. */
export function themeNameOf(item: unknown): string | null {
  const theme = own(item, 'theme');
  return typeof theme === 'string' ? (/^themes\/([a-z0-9][\w-]{0,63})\/$/i.exec(theme)?.[1] ?? null) : null;
}
