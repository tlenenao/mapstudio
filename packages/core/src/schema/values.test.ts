import { expect, test } from 'vitest';
import {
  apportion,
  bucketsOf,
  contrastRatio,
  convert,
  DEFAULT_THEME,
  FORMATS,
  type Period,
  pageThemeSchema,
  previousRange,
  resolvePeriod,
  startIn,
} from './index.ts';

test('converts millimetres, CSS pixels and points', () => {
  expect(convert(210, 'mm', 'px')).toBeCloseTo(793.7008, 4);
  expect(convert(1080, 'px', 'mm')).toBeCloseTo(285.75, 6);
  expect(convert(1080, 'px', 'pt')).toBeCloseTo(810, 6);
  expect(convert(7, 'pt', 'mm')).toBeCloseTo(2.4694, 4);
  expect(FORMATS.story.height).toBeCloseTo(508, 6);
});
test('shares always add up to the total', () => {
  expect(apportion([1, 1, 1], 100)).toEqual([34, 33, 33]);
  expect(apportion([117, 51], 1000)).toEqual([696, 304]);
  expect(apportion([1, 2, 3], 10, 1)).toEqual([2, 3, 5]);
  expect(apportion([0, 0], 5)).toEqual([0, 0]);
  expect(() => apportion([1, 1], 1, 1)).toThrow('total too small');
});
test('the default theme is readable on white and on its surface', () => {
  const { colors, series } = DEFAULT_THEME;
  for (const back of [colors.background, colors.surface]) {
    for (const color of [colors.text, colors.muted, colors.primary, colors.accent, colors.good, colors.bad]) {
      expect(contrastRatio(color, back)).toBeGreaterThanOrEqual(4.5);
    }
    for (const color of series) expect(contrastRatio(color, back)).toBeGreaterThanOrEqual(3);
  }
  expect(contrastRatio(colors.onPrimary, colors.primary)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 6);
});
test('a theme gives every token, within its limits', () => {
  expect(pageThemeSchema.parse(DEFAULT_THEME)).toEqual(DEFAULT_THEME);
  const refused = (changes: object) => !pageThemeSchema.safeParse({ ...DEFAULT_THEME, ...changes }).success;
  const tokens = ['neutrals', 'palettes', 'strokes', 'radius', 'space', 'panel', 'titleWeight', 'iconStroke'];
  for (const token of tokens) expect(refused({ [token]: undefined }), token).toBe(true);
  const { palettes, strokes } = DEFAULT_THEME;
  expect(refused({ neutrals: DEFAULT_THEME.neutrals.slice(1) })).toBe(true);
  expect(refused({ palettes: { ...palettes, sequential: palettes.diverging } })).toBe(true);
  expect(refused({ palettes: { ...palettes, diverging: palettes.sequential } })).toBe(true);
  expect(refused({ strokes: { ...strokes, hairline: 0 } })).toBe(true);
  for (const space of [0.9, 1.6]) expect(refused({ space })).toBe(true);
  expect(refused({ radius: -1 })).toBe(true);
  expect(refused({ panel: 'glass' })).toBe(true);
  expect(refused({ titleWeight: 500 })).toBe(true);
  expect(refused({ iconStroke: 0 })).toBe(true);
});
test.each<[Period, string, string, string]>([
  [{ kind: 'last-complete', unit: 'year' }, '2026-05-14', '2025-01-01', '2025-12-31'],
  [{ kind: 'last-complete', unit: 'quarter' }, '2026-05-14', '2026-01-01', '2026-03-31'],
  [{ kind: 'last-complete', unit: 'month' }, '2026-01-31', '2025-12-01', '2025-12-31'],
  [{ kind: 'last-months', count: 12 }, '2026-05-14', '2025-05-01', '2026-04-30'],
  [{ kind: 'year', year: 2024 }, '2026-05-14', '2024-01-01', '2024-12-31'],
  [{ kind: 'between', from: '2024-02-01', to: '2024-02-29' }, '2026-05-14', '2024-02-01', '2024-02-29'],
])('resolves a period', (period, today, from, to) => {
  expect(resolvePeriod(period, today)).toEqual({ from, to });
});
test('finds the range to compare with', () => {
  const previous = (from: string, to: string) => previousRange({ from, to }, 'previous-period');
  expect(previous('2026-01-01', '2026-03-31')).toEqual({ from: '2025-10-01', to: '2025-12-31' });
  expect(previous('2025-01-01', '2025-12-31')).toEqual({ from: '2024-01-01', to: '2024-12-31' });
  expect(previous('2026-03-10', '2026-03-16')).toEqual({ from: '2026-03-03', to: '2026-03-09' });
  // A leap day has no equivalent the year before.
  expect(previousRange({ from: '2024-02-01', to: '2024-02-29' }, 'previous-year')).toEqual({
    from: '2023-02-01',
    to: '2023-02-28',
  });
});
test.each<[string, string, string, string]>([
  ['2024-02-01', '2024-02-28', '2023-02-01', '2023-02-28'],
  ['2023-02-01', '2023-02-28', '2022-02-01', '2022-02-28'],
  ['2025-02-01', '2025-02-28', '2024-02-01', '2024-02-29'],
  ['2025-01-01', '2025-05-14', '2024-01-01', '2024-05-14'],
  ['2024-02-29', '2024-03-01', '2023-02-28', '2023-03-01'],
  // A range that does not start a month keeps its days.
  ['2025-02-28', '2025-02-28', '2024-02-28', '2024-02-28'],
  ['2025-02-22', '2025-02-28', '2024-02-22', '2024-02-28'],
])('the year before %s to %s', (from, to, previousFrom, previousTo) => {
  expect(previousRange({ from, to }, 'previous-year')).toEqual({ from: previousFrom, to: previousTo });
});
test('cuts a range into periods, the first and the last cut short', () => {
  expect(bucketsOf({ from: '2025-01-15', to: '2025-07-02' }, 'quarter')).toEqual([
    { key: '2025-Q1', from: '2025-01-15', to: '2025-03-31' },
    { key: '2025-Q2', from: '2025-04-01', to: '2025-06-30' },
    { key: '2025-Q3', from: '2025-07-01', to: '2025-07-02' },
  ]);
  expect(bucketsOf({ from: '2025-01-01', to: '2025-12-31' }, 'month').length).toBe(12);
});
test('writes the start of a day in the time zone of the layer', () => {
  expect(startIn('2026-03-29', 'Europe/Berlin', 'UTC')).toBe('2026-03-28 23:00:00');
  expect(startIn('2026-03-30', 'Europe/Berlin', 'UTC')).toBe('2026-03-29 22:00:00');
  expect(startIn('2026-01-01', 'UTC', 'UTC')).toBe('2026-01-01 00:00:00');
  expect(startIn('2026-03-30', 'Europe/Berlin', 'Europe/Berlin')).toBe('2026-03-30 00:00:00');
  expect(startIn('2026-07-01', 'Europe/Berlin', 'America/New_York')).toBe('2026-06-30 18:00:00');
  // A layer whose zone never applies summer time.
  expect(startIn('2026-07-01', 'Europe/Berlin', '+01:00')).toBe('2026-06-30 23:00:00');
});
