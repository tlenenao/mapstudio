import { expect, test } from 'vitest';
import { markSeen, readSeen } from './seen.ts';

test('what was looked at, by series', () => {
  markSeen('a', '1');
  markSeen('a', '2');
  markSeen('a', '1');
  expect([...readSeen('a')]).toEqual(['1', '2']);
  expect(readSeen('b').size).toBe(0);
});
