import { expect, test } from 'vitest';
import { createCache } from './cache.ts';

test('forgets what was used least recently, and only when full', () => {
  const cache = createCache<number>(10);
  cache.set('a', 1, 4);
  cache.set('b', 2, 4);
  expect(cache.get('a')).toBe(1);
  cache.set('c', 3, 4);
  expect([cache.get('a'), cache.get('b'), cache.get('c')]).toEqual([1, undefined, 3]);
  cache.set('c', 4, 4);
  expect([cache.get('a'), cache.get('c')]).toEqual([1, 4]);
});
test('keeps an entry larger than its limit until the next one', () => {
  const cache = createCache<number>(10);
  cache.set('a', 1, 50);
  expect(cache.get('a')).toBe(1);
  cache.set('b', 2, 1);
  expect([cache.get('a'), cache.get('b')]).toEqual([undefined, 2]);
});
