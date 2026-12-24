import { expect, test } from 'vitest';
import { random } from '../../facts/testing/index.ts';
import { contrastRatio, luminance } from '../../schema/index.ts';
import { charterSchema, DEFAULT_CHARTER, SKINS, themeOf } from '../skins.ts';
import { charterOfTheme, themeNameOf } from './index.ts';
import modern from './testing/new.json' with { type: 'json' };
import old from './testing/old.json' with { type: 'json' };

const { colors, fonts } = DEFAULT_CHARTER;
const HEX = /^#[0-9a-f]{6}$/;

function convert(item: unknown, base: unknown = null) {
  const result = charterOfTheme(item, base);
  if (!result) throw new Error('not a theme');
  return { ...result, note: (token: string) => result.notes.find((note) => note.token === token) };
}
const oldTheme = (customTheme: object, base: unknown = null) =>
  convert({ theme: 'themes/workshop/', customTheme }, base);
const newTheme = (customThemeOptions: object, base: unknown = null) =>
  convert({ theme: 'themes/foundry/', customThemeOptions }, base);
const withPrimary = (primary: unknown) => oldTheme({ colors: { primary } }, old.base);

test('old generation: the changes of the item, then the base', () => {
  const { charter, notes, generation } = convert(old.item, old.base);
  expect(generation).toBe('old');
  // The primary gives the accent, as "secondary" is a grey there.
  expect(charter.colors).toMatchObject({ primary: '#8a2f4d', accent: '#8a2f4d' });
  const { neutrals } = charter.colors;
  expect([neutrals[0], neutrals[5]]).toEqual(['#f6f8f3', '#23281f']);
  expect(neutrals).toContain('#b7bdb2');
  expect(charter.fonts).toEqual({ title: 'Source Sans 3', body: 'Source Sans 3' });
  expect(notes).toEqual([]);
});
test('new generation, dark: its vivid colours on light neutrals, and a note', () => {
  const { charter, notes, generation } = convert(modern.item, modern.base);
  expect(generation).toBe('new');
  expect(charter.colors).toMatchObject({
    ...{ primary: '#9c4a21', accent: '#2f7f79', neutrals: colors.neutrals },
  });
  expect(charter.fonts).toEqual({ title: 'Source Serif 4', body: 'Source Sans 3' });
  expect(notes.toSorted((a, b) => a.token.localeCompare(b.token))).toEqual([
    { token: 'background', kind: 'replaced', from: '#14202b', to: colors.neutrals[0] },
    { token: 'text', kind: 'replaced', from: '#e9eef2', to: colors.neutrals[5] },
  ]);
});
test('new generation, light: the mode is light unless the theme says dark', () => {
  const { sys, src } = modern.item.customThemeOptions;
  for (const mode of ['light', undefined, 'constructor']) {
    const options = { src, sys: { color: { ...sys.color, mode } } };
    const { charter, notes } = newTheme(options, modern.base);
    expect(charter.colors).toMatchObject({ primary: '#3d5a2a', accent: '#7b3f6e' });
    const { neutrals } = charter.colors;
    expect([neutrals[0], neutrals[5]]).toEqual(['#fbf7f1', '#33261d']);
    expect(notes).toEqual([]);
  }
});
test('new generation: a source colour of the item comes before the base', () => {
  const base = { sys: { color: { light: { primary: { main: '#5d6b2f' } } } } };
  expect(newTheme({ src: { primary: { color: '#4b3d8f' } } }, base).charter.colors.primary).toBe('#4b3d8f');
});
test('new generation: without a secondary colour, the accent is the primary, and a note says so', () => {
  const primary = { color: '#4b3d8f' };
  const accentOf = (src: object, base: unknown = null) => {
    const { charter, note } = newTheme({ src }, base);
    return [charter.colors.accent, note('accent')];
  };
  const noteTo = (kind: string, to: string) => ({ token: 'accent', kind, from: '', to });
  expect(accentOf({ primary })).toEqual(['#4b3d8f', noteTo('missing', '#4b3d8f')]);
  const secondary = { color: 'rgba(0,0,0,0)' };
  expect(accentOf({ primary, secondary })).toEqual(['#4b3d8f', noteTo('transparent', '#4b3d8f')]);
  expect(accentOf({})).toEqual([colors.accent, noteTo('missing', colors.accent)]);
  // The secondary colour of the base comes before the primary of the item.
  expect(accentOf({ primary }, modern.base)).toEqual(['#7b3f6e', undefined]);
});
test('the base tells the generation, or else the item', () => {
  const both = { theme: 'themes/workshop/', customTheme: {}, customThemeOptions: {} };
  expect(convert(both, old.base).generation).toBe('old');
  expect(convert(both, modern.base).generation).toBe('new');
  expect(convert(both).generation).toBe('new');
  expect(convert({ theme: 'themes/workshop/' }).generation).toBe('old');
  for (const key of ['src', 'ref', 'sys']) expect(convert(old.item, { [key]: {} }).generation).toBe('new');
  // The options are often there, and empty.
  const { charter, generation } = convert({ ...old.item, customThemeOptions: {} });
  expect([generation, charter.colors.primary]).toEqual(['old', '#8a2f4d']);
  expect(convert({ ...old.item, ...modern.item, customTheme: old.item.customTheme }).generation).toBe('new');
});
test('without a base, what is missing comes from the charter, and each token says so', () => {
  const { charter, notes } = convert({ theme: 'themes/workshop/' });
  expect(charter).toEqual(DEFAULT_CHARTER);
  expect(notes.toSorted((a, b) => a.token.localeCompare(b.token))).toEqual([
    { token: 'accent', kind: 'missing', from: '', to: colors.accent },
    { token: 'background', kind: 'missing', from: '', to: colors.neutrals[0] },
    { token: 'body-font', kind: 'missing', from: '', to: fonts.body },
    { token: 'primary', kind: 'missing', from: '', to: colors.primary },
    { token: 'text', kind: 'missing', from: '', to: colors.neutrals[5] },
    { token: 'title-font', kind: 'missing', from: '', to: fonts.title },
  ]);
});
test('a base beyond the limits is as good as none', () => {
  const base = { ...old.base, more: Array(60_000).fill(0) };
  expect(convert(old.item, base)).toMatchObject({ charter: { colors: { neutrals: colors.neutrals } } });
});
test('never takes the series, the sizes, the radius or the logo', () => {
  const extra = {
    borderRadiuses: { default: '1rem' },
    chartColors: ['#123123'],
    logo: 'https://files.example/a',
  };
  const { charter, notes } = oldTheme({ ...old.item.customTheme, ...extra }, old.base);
  expect(charter.series).toEqual(DEFAULT_CHARTER.series);
  expect(charterSchema.parse(charter)).toEqual(charter);
  expect(JSON.stringify([charter, notes])).not.toContain('example');
});

test.each(['rgba(0,0,0,0)', 'rgba(12,170,90,0.4)', 'transparent'])('%s is transparent', (primary) => {
  // Not the primary of the base: the person did not choose that one.
  const { charter, note } = withPrimary(primary);
  expect(charter.colors).toMatchObject({ primary: colors.primary, accent: colors.accent });
  expect(note('primary')).toEqual({ token: 'primary', kind: 'transparent', from: '', to: colors.primary });
  expect(note('accent')?.kind).toBe('transparent');
});
test.each([
  'red;}body{display:none',
  'url(https://files.example/a.png)',
  '</style>',
  'var(--primary)',
  'x'.repeat(1_000_000),
  { main: '#8a2f4d' },
  42,
])('%j is no colour', (primary) => {
  const { charter, note, notes } = withPrimary(primary);
  expect(charter.colors.primary).toBe(colors.primary);
  expect(note('primary')).toEqual({ token: 'primary', kind: 'missing', from: '', to: colors.primary });
  // Nothing of the text is given back.
  expect(notes.every(({ from }) => from === '')).toBe(true);
});
test('a colour that is hard to read stays for the areas, and the note gives the one of the lines', () => {
  const { charter, note, notes } = withPrimary('#ffe14a');
  expect(charter.colors).toMatchObject({ primary: '#ffe14a', accent: '#ffe14a' });
  expect(notes).toHaveLength(2);
  const theme = themeOf('sober@1', SKINS, charter);
  for (const token of ['primary', 'accent'])
    expect(note(token)).toEqual({ token, kind: 'adjusted', from: '#ffe14a', to: theme?.colors.accent });
});

const [LIGHTEST, DARKEST] = [colors.neutrals[0] as string, colors.neutrals[5] as string];
const missing = (to: string) => ({ kind: 'missing', from: '', to });
const replaced = (from: string, to: string) => ({ kind: 'replaced', from, to });
const adjusted = (from: string) => ({ kind: 'adjusted', from, to: expect.stringMatching(HEX) });
test.each([
  ['#f7f3ea', '#2b2413', undefined, undefined],
  // Tinted, but too dark for a page: lighter, with its tint.
  ['#d9cfae', '#2b2413', adjusted('#d9cfae'), undefined],
  ['#f7f3ea', '#a39b8f', undefined, adjusted('#a39b8f')],
  ['#d9cfae', '#a39b8f', adjusted('#d9cfae'), adjusted('#a39b8f')],
  ['#f7f3ea', 'rgba(1,2,3,0)', undefined, { kind: 'transparent', from: '', to: DARKEST }],
  ['#f7f3ea', undefined, undefined, missing(DARKEST)],
  ['#d9cfae', undefined, adjusted('#d9cfae'), missing(DARKEST)],
  [undefined, '#2b2413', missing(LIGHTEST), undefined],
  [undefined, undefined, missing(LIGHTEST), missing(DARKEST)],
  // A light text alone tells a dark theme.
  [undefined, '#f7f3ea', missing(LIGHTEST), replaced('#f7f3ea', DARKEST)],
  ['#3a4f66', undefined, replaced('#3a4f66', LIGHTEST), missing(DARKEST)],
  ['#3a4f66', '#f7f3ea', replaced('#3a4f66', LIGHTEST), replaced('#f7f3ea', DARKEST)],
  // Neither is dark, but the text is the lighter one.
  ['#5f8fa0', '#fffdf5', replaced('#5f8fa0', LIGHTEST), replaced('#fffdf5', DARKEST)],
  // The last grey on which white reads better than black, and the next one.
  ['#757575', '#101010', replaced('#757575', LIGHTEST), replaced('#101010', DARKEST)],
  ['#767676', '#101010', adjusted('#767676'), undefined],
])('neutrals from the background %s and the text %s', (bg, color, background, text) => {
  const { charter, note } = oldTheme({ body: { bg, color } });
  const { neutrals } = charter.colors;
  for (const [token, expected, end, given] of [
    ['background', background, neutrals[0], bg],
    ['text', text, neutrals[5], color],
  ] as const) {
    expect(note(token)).toEqual(expected && { token, ...expected });
    expect(end).toBe(note(token)?.to ?? given);
  }
  const levels = neutrals.map(luminance);
  expect(levels).toEqual(levels.toSorted((a, b) => b - a));
  expect(contrastRatio(neutrals[0] as string, '#000000')).toBeGreaterThanOrEqual(16);
  expect(contrastRatio(neutrals[0] as string, neutrals[5] as string)).toBeGreaterThanOrEqual(4.5);
});
test('a text at 4.5:1 stays, and a lighter one darkens just enough', () => {
  const inkOf = (color: string) => oldTheme({ body: { bg: '#ffffff', color } }).charter.colors.neutrals[5];
  expect(inkOf('#767676')).toBe('#767676');
  expect(inkOf('#777777')).not.toBe('#777777');
  expect(contrastRatio(inkOf('#a39b8f') as string, '#ffffff')).toBeLessThan(4.8);
});
test('old generation: the colours of the page come before those of the palette', () => {
  const endsOf = (theme: object) => {
    const { neutrals } = oldTheme(theme).charter.colors;
    return [neutrals[0], neutrals[5]];
  };
  const palette = { light: { 100: '#f2f6f9' } };
  const theme = { colors: { light: '#fbf1f1', dark: '#2a1d3b', palette } };
  expect(endsOf({ ...theme, body: { bg: '#f7f3ea', color: '#2b2413' } })).toEqual(['#f7f3ea', '#2b2413']);
  expect(endsOf(theme)).toEqual(['#f2f6f9', '#2a1d3b']);
  expect(endsOf({ colors: { light: '#fbf1f1', dark: '#2a1d3b' } })).toEqual(['#fbf1f1', '#2a1d3b']);
});
test('"secondary" takes the place of the nearest of the four middle neutrals', () => {
  const body = { bg: '#ffffff', color: '#000000' };
  const plain = oldTheme({ body }).charter.colors.neutrals;
  for (const step of [1, 2, 3, 4]) {
    const near = (plain[step] as string).replace(/.$/, (digit) => (digit === '0' ? '1' : '0'));
    const { neutrals } = oldTheme({ body, colors: { secondary: near } }).charter.colors;
    expect(neutrals).toEqual(plain.with(step, near));
  }
});
test('a "secondary" outside of the two ends is left out', () => {
  for (const secondary of ['#ffffff', '#000000', 'rgba(0,0,0,0)']) {
    const { neutrals } = oldTheme({ colors: { secondary } }, old.base).charter.colors;
    expect(neutrals).not.toContain(secondary);
    expect([neutrals[0], neutrals[5]]).toEqual(['#f6f8f3', '#23281f']);
  }
});

test('a font only serves to look for a name in the catalogue', () => {
  const fontOf = (fontFamilyBase: unknown) => oldTheme({ typography: { fontFamilyBase } });
  const unknown = fontOf('"Avenir Next", sans-serif');
  expect(unknown.charter.fonts).toEqual(fonts);
  for (const [token, to] of [
    ['title-font', fonts.title],
    ['body-font', fonts.body],
  ] as const)
    expect(unknown.note(token)).toEqual({ token, kind: 'replaced', from: 'Avenir Next', to });
  expect(fontOf('SOURCE SERIF 4').charter.fonts).toEqual({ title: 'Source Serif 4', body: 'Source Serif 4' });
  const longest = fontOf('Source Serif 4,'.padEnd(200, 'x'));
  expect(longest.charter.fonts.body).toBe('Source Serif 4');
  const hostile = [
    'https://files.example/a.woff2',
    'files.example',
    'url(a)',
    'a}b',
    // Nobody would see these: zero width space, soft hyphen, Hangul filler, variation selector.
    ...['Work\u200bshop', 'Work\u00adshop', '\u3164', 'Workshop\ufe0f'],
    'Source Serif 4,'.padEnd(201, 'x'),
    'é'.repeat(61),
    ','.repeat(1_000_000),
    7,
  ];
  for (const text of hostile) {
    const { charter, note } = fontOf(text);
    expect(charter.fonts).toEqual(fonts);
    expect(note('body-font')).toEqual({ token: 'body-font', kind: 'missing', from: '', to: fonts.body });
  }
});

test('what is not a published application has no theme', () => {
  let deep: unknown = 1;
  for (let i = 0; i < 100_000; i += 1) deep = [deep];
  const loop: Record<string, unknown> = { ...old.item };
  loop.self = loop;
  for (const item of [
    ...[{ __not_publish: true }, {}, null, undefined, [], [old.item], 'themes/workshop/', 3],
    ...[{ theme: 3 }, { customTheme: null }, JSON.parse('{"__proto__":{"theme":"themes/workshop/"}}')],
    ...[Array(60_000).fill(0), deep, loop, { colors: { primary: '\u0000' } }].flatMap((value) => [
      { ...old.item, customTheme: value },
      { ...old.item, customThemeOptions: value },
    ]),
  ])
    expect(charterOfTheme(item, old.base)).toBeNull();
});
test('the rest of the application does not matter', () => {
  const widgets = { text: 'Repairs\u0000', more: Array(60_000).fill(0) };
  expect(charterOfTheme({ ...old.item, widgets }, old.base)).toEqual(charterOfTheme(old.item, old.base));
});
test('the name of a theme is a simple name', () => {
  expect(themeNameOf(old.item)).toBe('workshop');
  expect(themeNameOf({ theme: 'themes/shared-theme/' })).toBe('shared-theme');
  for (const theme of [
    ...['themes/../../x/', 'themes/../', 'themes//', 'themes/a/b/', 'themes/a', '/themes/a/', 'themes/a/\n'],
    ...['https://files.example/themes/a/', '//files.example/themes/a/', 'themes/%2e%2e/', 'themes/a?b/'],
    ...['themes/__proto__/', `themes/${'a'.repeat(1_000_000)}/`, '', 3, null, ['themes/a/']],
  ])
    expect(themeNameOf({ theme })).toBeNull();
  for (const item of [null, undefined, 'themes/a/', [], {}]) expect(themeNameOf(item)).toBeNull();
});

test('500 random themes: only clean colours, and a page that reads', () => {
  const { next, pick } = random(2012);
  const channel = () => next(256);
  const color = () =>
    pick([
      () => `#${[channel(), channel(), channel()].map((c) => c.toString(16).padStart(2, '0')).join('')}`,
      () => `rgb(${channel()} ${channel()} ${channel()})`,
      () => `rgba(${channel()},${channel()},${channel()},${pick([0, 0.5, 1])})`,
      () => pick(['var(--primary)', 'var(--light-100)', 'sys.color.dark.primary.main', 'ref.palette.a']),
      () => pick(['', '</style>', 'url(//files.example)', '#12', 'constructor']),
      () => pick([null, undefined, 1, true, [], {}, { color: '#8a2f4d' }]),
    ])();
  const font = () => pick(['Avenir Next', 'Source Serif 4', '"', 'https://files.example', color()]);
  const surface = () => ({ background: color(), backgroundText: color() });
  const mode = () => ({ primary: { main: color() }, secondary: { main: color() }, surface: surface() });
  const variables = () =>
    pick([
      () => ({
        colors: {
          ...{ primary: color(), secondary: color(), dark: color(), constructor: color() },
          palette: pick([{ light: { 100: color() } }, color()]),
        },
        body: pick([{ bg: color(), color: color() }, color()]),
        typography: { fontFamilyBase: font() },
      }),
      () => ({
        src: { primary: { color: color() }, secondary: { color: color() } },
        ref: { palette: { a: color() } },
        sys: {
          color: { mode: pick(['light', 'dark', color()]), light: mode(), dark: mode() },
          typography: { body: { fontFamily: font() }, h1: { fontFamily: font() } },
        },
      }),
      color,
    ])();
  let converted = 0;
  for (let i = 0; i < 500; i += 1) {
    const item = {
      ...{ theme: color(), customTheme: variables(), customThemeOptions: variables() },
      widgets: '\ud800',
    };
    const result = charterOfTheme(item, variables());
    if (!result) continue;
    converted += 1;
    const { charter, notes } = result;
    expect(charterSchema.parse(charter)).toEqual(charter);
    expect(new Set(notes.map(({ token }) => token)).size).toBe(notes.length);
    for (const { token, from, to } of notes) {
      if (token.endsWith('font')) expect(['', 'Avenir Next']).toContain(from.replace(/^constructor$/, ''));
      else expect([from || to, to].every((text) => HEX.test(text))).toBe(true);
    }
    for (const { id } of SKINS) {
      const theme = themeOf(`${id}@1`, SKINS, charter);
      if (!theme) throw new Error('no skin');
      const { background, surface, text, muted, line, primary, onPrimary, accent, good, bad } = theme.colors;
      for (const paper of [background, surface]) {
        for (const ink of [text, muted, good, bad])
          expect(contrastRatio(ink, paper)).toBeGreaterThanOrEqual(4.5);
        for (const drawn of [accent, line, ...theme.series])
          expect(contrastRatio(drawn, paper)).toBeGreaterThanOrEqual(3);
      }
      expect(contrastRatio(onPrimary, primary)).toBeGreaterThanOrEqual(4.5);
    }
  }
  expect(converted).toBeGreaterThan(400);
});
