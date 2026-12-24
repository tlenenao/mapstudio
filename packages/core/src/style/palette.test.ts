import { expect, test } from 'vitest';
import { contrastRatio, DEFAULT_THEME, luminance, type PageTheme, type Palette } from '../schema/index.ts';
import { SKINS, themeOf } from '../theme/index.ts';
import { HARD_CHARTERS } from '../theme/testing/index.ts';
import { colorsOf } from './index.ts';
import { CATEGORY, categoryColors, classColors, DISTINCT, difference, neutralOf, rgbOf } from './palette.ts';

const skinned = SKINS.map(({ id }) => themeOf(`${id}@1`, SKINS) as PageTheme);
const THEMES = [DEFAULT_THEME, ...skinned];
const HARD = HARD_CHARTERS.flatMap((charter) =>
  SKINS.map(({ id }) => themeOf(`${id}@1`, SKINS, charter) as PageTheme),
);
const sequential = { kind: 'sequential', reversed: false } as const;
const diverging = { kind: 'diverging', reversed: false, center: 0 } as const;
const custom = (...colors: string[]): Palette => ({ kind: 'custom', colors });
const pairs = <T>(all: readonly T[]) => all.flatMap((a, i) => all.slice(0, i).map((b) => [b, a] as const));
const COUNTS = [2, 3, 4, 5, 6, 7];

test('the simulated sights confuse what they should, and nothing else', () => {
  expect(difference('#b4470f', '#b4470f')).toBe(0);
  // Two colours of the series that a protanope or a deuteranope cannot tell apart.
  expect(difference('#b4470f', '#8a6a00')).toBeLessThan(0.01);
  expect(difference('#ffffff', '#000000')).toBeCloseTo(1, 1);
  // A grey is the same for everyone.
  expect(difference('#808080', '#c0c0c0')).toBeCloseTo(0.208, 2);
});

test('the palette of the theme comes out as it is when the count is its own', () => {
  expect(colorsOf(sequential, 5, DEFAULT_THEME)).toEqual(DEFAULT_THEME.palettes.sequential);
  expect(colorsOf(diverging, 7, DEFAULT_THEME)).toEqual(DEFAULT_THEME.palettes.diverging);
  expect(colorsOf({ ...sequential, reversed: true }, 5, DEFAULT_THEME)).toEqual(
    DEFAULT_THEME.palettes.sequential.toReversed(),
  );
  expect(colorsOf({ kind: 'series' }, 2, DEFAULT_THEME)).toEqual(DEFAULT_THEME.series.slice(0, 2));
  expect(colorsOf(custom('#ff0000', '#00ff00'), 2, DEFAULT_THEME)).toEqual(['#ff0000', '#00ff00']);
});

test('one colour is asked for: one comes', () => {
  for (const palette of [sequential, diverging, { kind: 'series' } as const, custom('#ff0000', '#00ff00')])
    expect(colorsOf(palette, 1, DEFAULT_THEME)).toHaveLength(1);
});

test.each([...THEMES, ...HARD].map((theme, i) => [`${i} ${theme.ref}`, theme] as const))(
  'theme %s: ordered classes only darken, and never look the same',
  (_, theme) => {
    for (const count of COUNTS) {
      const colors = colorsOf(sequential, count, theme);
      const levels = colors.map(luminance);
      expect(levels).toEqual(levels.toSorted((a, b) => b - a));
      for (const [a, b] of pairs(colors)) expect(difference(a, b)).toBeGreaterThanOrEqual(DISTINCT);
    }
  },
);

test.each(THEMES.map((theme) => [theme.ref, theme] as const))(
  'theme %s: every split around a centre has classes that look different',
  (_, theme) => {
    for (const count of COUNTS)
      for (const reversed of [false, true])
        for (let below = 0; below <= count; below += 1) {
          const colors = classColors({ ...diverging, reversed }, below, count - below, theme);
          expect(colors).toHaveLength(count);
          for (const [a, b] of pairs(colors))
            expect(difference(a, b), `${below}/${count} ${a} ${b}`).toBeGreaterThanOrEqual(DISTINCT);
          // The further from the centre, the darker.
          const levels = colors.map(luminance);
          const [left, right] = [levels.slice(0, below), levels.slice(below)];
          expect(left).toEqual(left.toSorted((a, b) => a - b));
          expect(right).toEqual(right.toSorted((a, b) => b - a));
        }
  },
);

test('the same rank on both sides of a centre has the same strength', () => {
  const colors = classColors(diverging, 1, 3, DEFAULT_THEME);
  const same = classColors(diverging, 3, 3, DEFAULT_THEME);
  expect(colors).toEqual(same.slice(2));
  expect(classColors({ ...diverging, reversed: true }, 1, 3, DEFAULT_THEME)).toEqual(
    classColors(diverging, 3, 1, DEFAULT_THEME).toReversed(),
  );
});

test.each(THEMES.map((theme) => [theme.ref, theme] as const))(
  'theme %s: nine categories look different, reach 3:1 on the page, and do not move',
  (_, theme) => {
    const nine = colorsOf({ kind: 'series' }, 9, theme);
    expect(nine[0]).toBe(theme.series[0]);
    for (const [a, b] of pairs(nine)) expect(difference(a, b), `${a} ${b}`).toBeGreaterThanOrEqual(CATEGORY);
    // Hues, not greys.
    const greys = nine.filter((color) => Math.max(...rgbOf(color)) - Math.min(...rgbOf(color)) < 20);
    expect(greys).toEqual([]);
    for (const color of nine) expect(contrastRatio(color, theme.colors.background)).toBeGreaterThanOrEqual(3);
    for (let count = 1; count < 9; count += 1)
      expect(colorsOf({ kind: 'series' }, count, theme)).toEqual(nine.slice(0, count));
  },
);

test('even a charter of one colour gives nine different ones', () => {
  for (const theme of HARD) expect(new Set(colorsOf({ kind: 'series' }, 9, theme)).size).toBe(9);
});

test('colours chosen by hand: spread over the classes, and completed for the categories', () => {
  const spread = colorsOf(custom('#ffffff', '#808080', '#000000'), 5, DEFAULT_THEME);
  expect(spread).toEqual(['#ffffff', '#c0c0c0', '#808080', '#404040', '#000000']);
  for (const color of ['#ffff00', '#000000', '#ffffff', '#1f5a96'])
    expect(new Set(colorsOf(custom(color), 7, DEFAULT_THEME)).size).toBe(7);
});

test('categories by hand keep their colours, the greys too, and hues complete them', () => {
  const colors = categoryColors(custom('#777777', '#222222'), 9, DEFAULT_THEME);
  expect(colors.slice(0, 2)).toEqual(['#777777', '#222222']);
  for (const [a, b] of pairs(colors)) expect(difference(a, b)).toBeGreaterThanOrEqual(DISTINCT);
});

test('the neutral colour is that of no class', () => {
  for (const theme of [...THEMES, ...HARD])
    for (const palette of [sequential, diverging]) {
      const colors = classColors(palette, 3, 4, theme);
      const neutral = neutralOf(colors, theme, false);
      expect(colors).not.toContain(neutral);
      if (THEMES.includes(theme))
        for (const color of colors) expect(difference(neutral, color)).toBeGreaterThanOrEqual(DISTINCT);
    }
});
