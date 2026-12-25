import { expect, test } from 'vitest';
import { type Every, isDue, isRolling, type Period } from '../index.ts';

test.each<[Every, string, string, boolean]>([
  ['month', '2026-01-31', '2026-02-01', true],
  ['month', '2026-02-01', '2026-02-28', false],
  ['month', '2025-02-10', '2026-02-10', true],
  ['quarter', '2026-03-15', '2026-04-01', true],
  ['quarter', '2026-04-01', '2026-06-30', false],
  ['half-year', '2026-01-02', '2026-06-30', false],
  ['half-year', '2026-01-02', '2026-07-01', true],
  ['half-year', '2026-07-01', '2026-12-31', false],
  ['year', '2025-12-31', '2026-01-01', true],
  ['year', '2026-01-01', '2026-12-31', false],
  // A clock that went back.
  ['month', '2026-02-01', '2026-01-31', false],
])('every %s, last on %s, on %s: %s', (every, last, today, due) => {
  expect(isDue(every, last, today)).toBe(due);
});

test.each<[Period, boolean]>([
  [{ kind: 'last-complete', unit: 'month' }, true],
  [{ kind: 'last-months', count: 12 }, true],
  [{ kind: 'year', year: 2025 }, false],
  [{ kind: 'between', from: '2025-01-01', to: '2025-03-31' }, false],
])('a period that moves: %o', (period, rolling) => {
  expect(isRolling(period)).toBe(rolling);
});
