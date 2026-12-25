import { expect, test } from 'vitest';
import { bucketOf, EDGES, measuresRequestSchema } from '../index.ts';

const error = { screen: 'editor', file: 'index-a1.js', line: 1, column: 2 };
const accepts = (changes: object) =>
  measuresRequestSchema.safeParse({ measures: [], errors: [], ...changes }).success;
const measures = (count: number) => Array.from({ length: count }, () => ({ name: 'open', ms: 1 }));

test('a duration goes in the first bucket that holds it, and 0 is for what has none', () => {
  expect([180, 200, 201].map((ms) => EDGES[bucketOf(ms) - 1])).toEqual([200, 200, 300]);
  expect([undefined, 0, 50, 50.1].map((ms) => bucketOf(ms))).toEqual([0, 1, 1, 2]);
  // Apart from the bucket of 60 s, which is a budget.
  expect([60_000, 60_001, 70_000].map((ms) => bucketOf(ms))).toEqual([14, 15, 15]);
});
test('takes 50 measures and 10 errors at most', () => {
  expect([0, 50, 51].map((count) => accepts({ measures: measures(count) }))).toEqual([true, true, false]);
  expect([10, 11].map((count) => accepts({ errors: Array(count).fill(error) }))).toEqual([true, false]);
});
test.each([
  { measures: [{ name: 'Bilan', ms: 1 }] },
  { measures: [{ name: 'open', ms: -1 }] },
  { measures: [{ name: 'open', ms: 600_001 }] },
  { measures: [{ name: 'open', ms: null }] },
  { measures: [{ name: 'open', ms: 1, title: 'Bilan' }] },
  { person: 'amber' },
  { errors: [{ ...error, message: 'Bilan' }] },
  { errors: [{ ...error, screen: '/e/1' }] },
  { errors: [{ ...error, line: 1.5 }] },
  { errors: [{ ...error, file: 'https://app.example/assets/x.js' }] },
  { errors: [{ ...error, file: '../x.js' }] },
  { errors: [{ ...error, file: 'x.js\n' }] },
  { errors: [{ ...error, file: 'un titre.js' }] },
])('refuses what is not in a closed list: %j', (changes) => {
  expect(accepts(changes)).toBe(false);
});
test('the file of an error may be unknown', () => {
  expect(accepts({ errors: [{ ...error, file: null }] })).toBe(true);
});
