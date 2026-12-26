import { expect, test } from 'vitest';
import { effectiveThreshold } from '../index.ts';

test.each([
  [5, 11, 11],
  [11, 5, 11],
  [null, 5, 5],
  [5, null, 5],
  [null, null, null],
])('a version with the threshold %s, the last one with %s: %s applies', (asked, latest, applied) => {
  expect(effectiveThreshold(asked, latest)).toBe(applied);
});
