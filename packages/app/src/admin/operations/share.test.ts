import { expect, test } from 'vitest';
import { shareOf } from './share.ts';

test('each whole share is itself, and the others go down', () => {
  const whole = Array.from({ length: 101 }, (_, i) => i);
  expect(whole.map((i) => shareOf(i / 100))).toEqual(whole.map((i) => `${i} %`));
  expect([0.996, 0.9999, 199 / 200].map(shareOf)).toEqual(['99 %', '99 %', '99 %']);
});
