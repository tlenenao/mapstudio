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
 * A token whose value is not the one of the theme, at most one note for each. `from` is empty when the theme gives
 * nothing usable. The charter holds `to`, except when the primary or the accent is `adjusted`: it keeps `from`, for
 * the areas, and `to` is the nearest shade that reads at 3:1. Every skin draws its accent in the one of the accent;
 * only the sober skin draws a series in the one of the primary.
 * With a note on a font, the title font of the skin is the one to keep: `to` is only the font of the charter.
 */
export type ThemeNote = {
  token: 'primary' | 'accent' | 'background' | 'text' | 'title-font' | 'body-font';
  kind: 'missing' | 'transparent' | 'replaced' | 'adjusted';
  from: string;
  to: string;
};
type Color = ReturnType<typeof readColor>;

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null;

const PATHS = {
  old: () => ({
    primary: ['colors.primary'],
    // "secondary" is a grey there: it goes to the neutrals.
    accent: ['colors.primary'],
    grey: ['colors.secondary'],
    background: ['body.bg', 'colors.palette.light.100', 'colors.light'],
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
  // The rest of the application, such as the texts of its widgets, is not read.
  const [name, ...changes] = ['theme', 'customTheme', 'customThemeOptions'].map((key) => own(item, key));
  if (typeof name !== 'string' && !changes.some(isObject)) return null;
  if (!withinLimits([name, changes])) return null;
  const variables = withinLimits(base) ? base : null;
  const generation = generationOf(variables, item);
  const trees = [own(item, generation === 'new' ? 'customThemeOptions' : 'customTheme'), variables];
  const paths = PATHS[generation](find(trees, ['sys.color.mode']) === 'dark' ? 'dark' : 'light');
  const colorAt = (at: readonly string[]) => readColor(find(trees, at));

  const { colors, fonts } = DEFAULT_CHARTER;
  const [background, text] = [colorAt(paths.background), colorAt(paths.text)];
  const { neutrals, notes } = neutralsOf(background, text, colorAt(paths.grey));
  const vivid = (token: 'primary' | 'accent') => {
    const color = colorAt(paths[token]);
    if (color.hex === null) {
      const to = colorAt(paths.primary).hex ?? colors[token];
      notes.push({ token, kind: color.problem, from: '', to });
      return to;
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
    const to = fonts[token];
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

function generationOf(base: unknown, item: unknown): 'old' | 'new' {
  if (['src', 'ref', 'sys'].some((key) => own(base, key) !== undefined)) return 'new';
  if (own(base, 'colors') !== undefined) return 'old';
  const [changes, options] = [own(item, 'customTheme'), own(item, 'customThemeOptions')];
  // The options are often there, and empty.
  const isFilled = (value: unknown) => isObject(value) && Object.keys(value).length > 0;
  if (isFilled(changes) && !isFilled(options)) return 'old';
  return isObject(options) ? 'new' : 'old';
}

const isDark = (color: string) => contrastRatio(color, '#ffffff') > contrastRatio(color, '#000000');

function neutralsOf(background: Color, text: Color, grey: Color) {
  const { neutrals } = DEFAULT_CHARTER.colors;
  const [lightest, darkest] = [neutrals[0] as string, neutrals[5] as string];
  const result = (steps: string[], kind: 'replaced' | 'adjusted') => {
    const notes: ThemeNote[] = [];
    for (const [token, color, to] of [
      ['background', background, steps[0] as string],
      ['text', text, steps[5] as string],
    ] as const) {
      if (color.hex === null) notes.push({ token, kind: color.problem, from: '', to });
      else if (color.hex !== to) notes.push({ token, kind, from: color.hex, to });
    }
    return { neutrals: steps, notes };
  };
  // The page stays light, to be printed. A light text alone also tells a dark theme.
  const lighter = background.hex && text.hex && luminance(text.hex) > luminance(background.hex);
  if (lighter || (background.hex ? isDark(background.hex) : text.hex && !isDark(text.hex)))
    return result(neutrals, 'replaced');

  // Light enough for `themeOf` to keep it as it is.
  const paper = readable(background.hex ?? lightest, '#000000', 16);
  const ink = readable(text.hex ?? darkest, paper, 4.5);
  const steps = background.hex || text.hex ? ramp(paper, ink, 6) : neutrals;
  const level = grey.hex === null ? 0 : luminance(grey.hex);
  if (grey.hex === null || level >= luminance(paper) || level <= luminance(ink))
    return result(steps, 'adjusted');
  // The grey of the theme takes the place of the nearest step between the two ends.
  const away = (step: number) => Math.abs(luminance(steps[step] as string) - level);
  const nearest = [1, 2, 3, 4].reduce((best, step) => (away(step) < away(best) ? step : best));
  return result(steps.with(nearest, grey.hex), 'adjusted');
}

// The first family of a list, if it is a plain name: it is shown to the person, and looked for in the catalogue.
function fontName(value: unknown): string {
  if (typeof value !== 'string' || value.length > 200) return '';
  const name = (value.split(',')[0] as string).replace(/["']/g, '').trim();
  // Some letters are invisible, such as the Hangul filler.
  return /^[\p{L}\p{N} _-]{1,60}$/u.test(name) && !/\p{Default_Ignorable_Code_Point}/u.test(name) ? name : '';
}

/** The name in `themes/<name>/`, or null: the address of the theme is built with it. */
export function themeNameOf(item: unknown): string | null {
  const theme = own(item, 'theme');
  return typeof theme === 'string' ? (/^themes\/([a-z0-9][\w-]{0,63})\/$/i.exec(theme)?.[1] ?? null) : null;
}
