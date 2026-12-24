import { expect, test } from 'vitest';
import { formatChange, formatNumber, formatPeriodKey, formatRange } from './numbers.ts';

test.each([
  [1234567.5, 1, '', '1\u202f234\u202f567,5'],
  [12.4, 1, '%', '12,4\u202f%'],
  [12.1227, 1, 'min', '12,1\u00a0min'],
  [-3.2, 1, '%', '\u22123,2\u202f%'],
  [-0.04, 1, '', '0,0'],
  // A double no longer holds every integer: seventeen figures would be invented.
  [1.2345e18, 0, '', '1,235E18'],
  [-1.7e308, 6, '€', '\u22121,7E308\u00a0€'],
])('writes %d with %d decimals and unit "%s"', (value, decimals, unit, text) => {
  expect(formatNumber(value, { decimals, unit })).toBe(text);
});
test.each([
  [240, 200, 'sum', '', '+20\u202f%'],
  [160, 200, 'sum', 'min', '\u221220\u202f%'],
  [1003, 1000, 'sum', '', '+0,3\u202f%'],
  [200, 200, 'sum', '', '0\u202f%'],
  [6.7, 5.2, 'ratio', '%', '+1,5\u00a0point'],
  [3.2, 5.2, 'ratio', '%', '\u22122\u00a0points'],
  [1.5, 1.2, 'ratio', 'min', '+25\u202f%'],
  [5, 0, 'sum', '', null],
  // From -10 to -5: "-50 %" would read as a fall.
  [-5, -10, 'sum', '', null],
  [-5, 10, 'sum', '', null],
  [1e308, 1e-300, 'sum', '', null],
] as const)('change from %d to %d, %s, "%s"', (value, previous, additivity, unit, text) => {
  expect(formatChange(value, previous, additivity, unit)).toBe(text);
});
test.each([
  ['2024-03', 'mars 2024'],
  ['2024-Q1', '1er trim. 2024'],
  ['2024-Q2', '2e trim. 2024'],
  ['2024', '2024'],
  ['2024-13', '2024-13'],
  ['constructor', 'constructor'],
])('period %s', (key, text) => expect(formatPeriodKey(key)).toBe(text));
test.each([
  ['2024-01-01', '2024-12-31', 'année 2024'],
  ['2022-01-01', '2024-12-31', 'années 2022 à 2024'],
  ['2024-04-01', '2024-06-30', '2e trimestre 2024'],
  ['2024-02-01', '2024-02-29', 'février 2024'],
  ['2024-02-01', '2024-04-30', 'de février à avril 2024'],
  ['2023-10-01', '2024-09-30', 'd’octobre 2023 à septembre 2024'],
  ['2024-01-01', '2024-03-15', 'du 1er janvier 2024 au 15 mars 2024'],
  ['2024-03-15', '2024-03-15', '15 mars 2024'],
])('from %s to %s', (from, to, text) => expect(formatRange({ from, to })).toBe(text));
