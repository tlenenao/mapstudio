import { expect, test } from 'vitest';
import {
  contrastRatio,
  DEFAULT_THEME,
  LIMITS_MESSAGE,
  luminance,
  newDefinition,
  type PageTheme,
  pageThemeSchema,
} from '../schema/index.ts';
import { DISTINCT, difference } from '../style/palette.ts';
import {
  type Charter,
  charterSchema,
  colorOfIndicator,
  correctionsOf,
  DEFAULT_CHARTER,
  lookAlikes,
  SKINS,
  skinSchema,
  themeOf,
} from './index.ts';
import { HARD_CHARTERS, HARD_COLORS } from './testing/index.ts';

const themed = (id: string, charter?: Charter) => themeOf(`${id}@1`, SKINS, charter) as PageTheme;
const CHARTERS = [DEFAULT_CHARTER, ...HARD_CHARTERS];
const saturation = (hex: string) => {
  const channels = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  return Math.max(...channels) - Math.min(...channels);
};

test('the infographics of the first phase keep their theme', () => {
  expect(themeOf('default@1', [])).toEqual({
    ref: 'default@1',
    colors: {
      background: '#ffffff',
      surface: '#f3f5f7',
      text: '#000000',
      muted: '#525a63',
      line: '#c3cad1',
      primary: '#1f5a96',
      onPrimary: '#ffffff',
      accent: '#b4470f',
      good: '#1f7a45',
      bad: '#b3261e',
    },
    series: ['#1f5a96', '#b4470f', '#1f7a45', '#7a4fa3', '#8a6a00', '#a83268', '#1b7a85', '#5f6872'],
    fonts: { title: 'Source Serif 4', body: 'Source Sans 3' },
    neutrals: DEFAULT_CHARTER.colors.neutrals,
    palettes: themed('institutional').palettes,
    // What the charts and the titles use today.
    strokes: { hairline: 0.15, line: 0.25, accent: 0.5 },
    radius: 0,
    space: 1,
    panel: 'none',
    titleWeight: 700,
    iconStroke: expect.any(Number),
  });
  expect(themeOf(newDefinition('page-1').parameters.theme, SKINS)).toEqual(DEFAULT_THEME);
  // It is still read, but not offered.
  expect(SKINS.map(({ id }) => id)).toEqual(['editorial', 'institutional', 'sober']);
});
test('a skin or a version that does not exist has no theme', () => {
  for (const ref of ['gone@1', 'sober@2', 'default@2', 'sober', '']) expect(themeOf(ref, SKINS)).toBeNull();
  expect(themeOf('sober@1', [])).toBeNull();
});
test('a skin of the organisation is found by its version, with its own charter', () => {
  const [skin] = SKINS;
  const own = (version: number, accent: string) =>
    skinSchema.parse({
      ...skin,
      id: 'own',
      version,
      charter: { ...DEFAULT_CHARTER, colors: { ...DEFAULT_CHARTER.colors, accent } },
    });
  const skins = [own(1, '#7a4fa3'), own(2, '#1b7a85')];
  expect(themeOf('own@1', skins)?.colors.accent).toBe('#7a4fa3');
  expect(themeOf('own@2', skins)).toMatchObject({ ref: 'own@2', colors: { accent: '#1b7a85' } });
});

test.each(SKINS)('$id stays readable with any charter', (skin) => {
  for (const color of HARD_COLORS) {
    const colors = { ...DEFAULT_CHARTER.colors, primary: color, accent: color };
    // The original colour stays for the areas.
    expect(themed(skin.id, { ...DEFAULT_CHARTER, colors }).colors.primary).toBe(color);
  }
  for (const charter of CHARTERS) {
    const theme = themed(skin.id, charterSchema.parse(charter));
    expect(pageThemeSchema.parse(theme)).toEqual(theme);
    const { background, surface, text, muted, line, primary, onPrimary, accent, good, bad } = theme.colors;
    for (const paper of [background, surface]) {
      for (const color of [text, muted, good, bad])
        expect(contrastRatio(color, paper)).toBeGreaterThanOrEqual(4.5);
      for (const color of [accent, line, ...theme.series])
        expect(contrastRatio(color, paper)).toBeGreaterThanOrEqual(3);
    }
    expect(contrastRatio(onPrimary, primary)).toBeGreaterThanOrEqual(4.5);
  }
});
test.each(SKINS)('$id writes in black, and reads on every part of a chart', ({ id }) => {
  for (const charter of CHARTERS) {
    const { colors, series } = themed(id, charter);
    // The printer moves only pure black to a single ink.
    expect(colors.text).toBe('#000000');
    for (const color of series) {
      const best = Math.max(contrastRatio(colors.background, color), contrastRatio(colors.text, color));
      expect(best).toBeGreaterThanOrEqual(4.5);
    }
  }
});
test.each(SKINS)('the lines of $id stay grey when the neutrals are warm', ({ id }) => {
  const neutrals = ['#fdfaf5', '#faf5ec', '#f5eee4', '#a39b8f', '#5e574d', '#2a2520'];
  const { background, surface, line } = themed(id, {
    ...DEFAULT_CHARTER,
    colors: { ...DEFAULT_CHARTER.colors, neutrals },
  }).colors;
  expect(saturation(line)).toBeLessThan(20);
  for (const paper of [background, surface]) expect(contrastRatio(line, paper)).toBeGreaterThanOrEqual(3);
});
test.each(SKINS)('the neutrals and the palettes of $id go in order', ({ id }) => {
  for (const charter of CHARTERS) {
    const { neutrals, palettes } = themed(id, charter);
    const levels = neutrals.map(luminance);
    expect(levels).toEqual(levels.toSorted((a, b) => b - a));
    const steps = palettes.sequential.map(luminance);
    for (const [i, step] of steps.slice(1).entries()) expect(step).toBeLessThan(steps[i] as number);
    const sides = palettes.diverging.map(luminance);
    for (const i of [0, 1, 2]) {
      expect(sides[i]).toBeLessThan(sides[i + 1] as number);
      expect(Math.abs((sides[i] as number) / (sides[6 - i] as number) - 1)).toBeLessThanOrEqual(0.05);
    }
  }
  expect(saturation(themed(id).palettes.diverging[3] as string)).toBeLessThan(12);
});
test.each(SKINS)('a rise and a fall differ in $id, also with a single colour', ({ id }) => {
  for (const color of ['#8a2f4d', '#ffe14a', '#1f5a96']) {
    const charter = {
      ...DEFAULT_CHARTER,
      colors: { ...DEFAULT_CHARTER.colors, primary: color, accent: color },
    };
    const { diverging } = themed(id, charter).palettes;
    for (const step of [0, 1, 2]) expect(diverging[step]).not.toBe(diverging[6 - step]);
  }
});
test.each(SKINS)('the two sides of a centre have the two colours of the charter in $id', ({ id }) => {
  const sidesOf = (primary: string, accent: string) => {
    const { diverging } = themed(id, {
      ...DEFAULT_CHARTER,
      colors: { ...DEFAULT_CHARTER.colors, primary, accent },
    }).palettes;
    return [0, 1, 2].map((i) => [diverging[i], diverging[6 - i]] as [string, string]);
  };
  // Red and green too: at the ends, the sight that tells them apart the least still does.
  for (const [primary, accent] of [
    ['#1f5a96', '#b4470f'],
    ['#1f7a45', '#b3261e'],
  ] as const) {
    const sides = sidesOf(primary, accent);
    expect(difference(...(sides[0] as [string, string]))).toBeGreaterThanOrEqual(DISTINCT);
    for (const pair of sides) for (const color of pair) expect(saturation(color)).toBeGreaterThan(20);
  }
  // One colour, twice the same or nearly, or two that some people do not tell apart: greys on the other side.
  for (const [primary, accent] of [
    ['#1f5a96', '#1f5a96'],
    ['#1f5a96', '#235f9c'],
    ['#1f5a96', '#7a4fa3'],
  ] as const)
    for (const [below] of sidesOf(primary, accent)) expect(saturation(below)).toBeLessThan(20);
});
test.each(['editorial', 'sober'])('%s has one colour, and neighbours that differ without it', (id) => {
  for (const charter of CHARTERS) {
    const { series } = themed(id, charter);
    // The cycle starts again after the last one.
    for (const [i, color] of series.entries())
      expect(contrastRatio(color, series[(i + 1) % 8] as string)).toBeGreaterThanOrEqual(1.5);
  }
  const { series, colors } = themed(id);
  expect(series[0]).toBe(id === 'sober' ? colors.primary : colors.accent);
  expect(new Set(series).size).toBe(8);
  for (const grey of series.slice(1)) expect(saturation(grey)).toBeLessThan(40);
});
test.each(['editorial', 'sober'])('every two series of %s differ without their hue', (id) => {
  const greys = Array.from({ length: 64 }, (_, i) => `#${(4 * i).toString(16).padStart(2, '0').repeat(3)}`);
  const colors = [...HARD_COLORS, '#1f5a96', ...greys];
  const own = colors.map((color) => ({
    ...DEFAULT_CHARTER,
    colors: { ...DEFAULT_CHARTER.colors, primary: color, accent: color },
  }));
  for (const charter of [...CHARTERS, ...own]) {
    const { series, colors } = themed(id, charter);
    const least = (count: number) =>
      Math.min(
        ...series
          .slice(0, count)
          .flatMap((one, i) => series.slice(i + 1, count).map((other) => contrastRatio(one, other))),
      );
    // Most charts have four series or fewer.
    expect(least(4)).toBeGreaterThanOrEqual(1.5);
    expect(least(8)).toBeGreaterThanOrEqual(1.2);
    for (const paper of [colors.background, colors.surface])
      for (const color of series) expect(contrastRatio(color, paper)).toBeGreaterThanOrEqual(3);
  }
});
test('the series of institutional keep their hues, and neighbours differ without them', () => {
  const { series } = themed('institutional');
  // The first one as the charter has it, and no grey but the last one.
  expect(series[0]).toBe(DEFAULT_CHARTER.series[0]);
  for (const color of series.slice(0, 7)) expect(saturation(color)).toBeGreaterThan(40);
  const leads = [...HARD_COLORS, ...DEFAULT_CHARTER.series, '#ffffff', '#000000', '#767676', '#909090'];
  for (const lead of leads) {
    const { series } = themed('institutional', {
      ...DEFAULT_CHARTER,
      series: [lead, ...DEFAULT_CHARTER.series.slice(1)],
    });
    for (const [i, color] of series.entries())
      expect(contrastRatio(color, series[(i + 1) % 8] as string)).toBeGreaterThanOrEqual(1.45);
    for (const [i, one] of series.slice(0, 4).entries())
      for (const other of series.slice(i + 1, 4))
        expect(contrastRatio(one, other)).toBeGreaterThanOrEqual(1.2);
  }
});
test('two series that somebody would confuse are named', () => {
  const alike = (series: string[]) => lookAlikes(themed('institutional', { ...DEFAULT_CHARTER, series }));
  // Even of the charter of the application: a pink and a grey, for who does not see green.
  expect(alike(DEFAULT_CHARTER.series)).toEqual([[6, 8]]);
  // Nothing is left of the hue of a colour as dark as black.
  const black = themed('institutional', {
    ...DEFAULT_CHARTER,
    series: ['#000000', ...DEFAULT_CHARTER.series.slice(1)],
  }).series;
  expect(difference(black[0] as string, black[4] as string)).toBeGreaterThanOrEqual(DISTINCT);
  expect(alike(Array(8).fill('#1f5a96'))).toContainEqual([1, 5]);
  for (const id of ['editorial', 'sober'])
    expect(lookAlikes(themed(id, { ...DEFAULT_CHARTER, series: Array(8).fill('#1f5a96') }))).toEqual([]);
});
test('what a skin changes in the colours of its charter is told, and nothing else', () => {
  const charter = {
    ...DEFAULT_CHARTER,
    colors: {
      ...DEFAULT_CHARTER.colors,
      ...{ primary: '#ffd400', accent: '#FFD400' },
      // Out of order.
      neutrals: ['#808080', '#c0a0a0', '#b09090', '#a08080', '#909090', '#888888'],
    },
  };
  for (const { id, base } of SKINS) {
    const { colors, series } = themed(id, charter);
    const told = new Map(
      correctionsOf({ base, charter }).map(({ token, rank, from, to }) => [`${token} ${rank}`, [from, to]]),
    );
    expect(told.get('accent 1')).toEqual(['#FFD400', colors.accent]);
    expect(told.get('surface 2')).toEqual(['#c0a0a0', colors.surface]);
    expect(told.get('line 5')).toEqual(['#909090', colors.line]);
    expect(told.get('muted 4')).toEqual(['#a08080', colors.muted]);
    expect(told.has('good 1')).toBe(colors.good !== charter.colors.good);
    expect(told.get('primary 1')).toEqual(base === 'sober' ? ['#ffd400', series[0]] : undefined);
    expect([...told.keys()].filter((key) => key.startsWith('series'))).toEqual(
      base === 'institutional'
        ? series.flatMap((color, i) => (color === charter.series[i] ? [] : [`series ${i + 1}`]))
        : [],
    );
  }
});
test('each skin has its own look', () => {
  expect(themed('editorial')).toMatchObject({
    fonts: { title: 'Source Serif 4', body: 'Source Sans 3' },
    ...{ titleWeight: 700, panel: 'none', space: 1.4, radius: 0, strokes: { accent: 0.7 } },
  });
  expect(themed('sober')).toMatchObject({
    fonts: { title: 'Source Sans 3', body: 'Source Sans 3' },
    ...{ titleWeight: 400, panel: 'surface', space: 1.2, radius: 0, iconStroke: 0.06 },
    strokes: { hairline: 0.09, line: 0.2, accent: 0.4 },
  });
  expect(themed('institutional')).toMatchObject({
    fonts: { title: 'Source Sans 3' },
    ...{ titleWeight: 700, panel: 'solid', radius: 1.5 },
  });
  // A quarter of a point, the thinnest line that prints.
  for (const { id } of SKINS) expect(themed(id).strokes.hairline).toBe(0.09);
});
test('an indicator has one colour, and the ninth takes the first again', () => {
  const theme = themed('institutional');
  expect([0, 1, 7].map((rank) => colorOfIndicator(theme, rank))).toEqual(
    [0, 1, 7].map((rank) => theme.series[rank]),
  );
  expect(colorOfIndicator(theme, 8)).toBe(theme.series[0]);
});
test('refuses a charter or a skin that is not complete', () => {
  expect(SKINS.every((skin) => skinSchema.safeParse(skin).success)).toBe(true);
  const refused = (changes: object) => !charterSchema.safeParse({ ...DEFAULT_CHARTER, ...changes }).success;
  const { colors } = DEFAULT_CHARTER;
  expect(refused({ colors: { ...colors, neutrals: colors.neutrals.slice(1) } })).toBe(true);
  expect(refused({ series: ['red'] })).toBe(true);
  expect(refused({ fonts: { title: 'Other', body: 'Source Sans 3' } })).toBe(true);
  expect(refused({ extra: 1 })).toBe(true);
  const skin = (changes: object) => skinSchema.safeParse({ ...SKINS[0], ...changes });
  expect(skin({ base: 'other' }).success).toBe(false);
  expect(skin({ name: '  Atelier ' }).data?.name).toBe('Atelier');
  expect(skin({ name: '  ' }).success).toBe(false);
  // A logo is named by its identifier, never by an address.
  expect(skin({ logo: '00000000-0000-4000-8000-000000000001' }).success).toBe(true);
  expect(skin({ logo: 'https://portal.example/logo.png' }).success).toBe(false);
  // `themeOf` would never look at it.
  expect(skin({ id: 'default' }).success).toBe(false);
  let deep: unknown = 1;
  for (let i = 0; i < 50; i += 1) deep = [deep];
  expect(skin({ charter: deep }).error?.issues.map(({ message }) => message)).toContain(LIMITS_MESSAGE);
});
