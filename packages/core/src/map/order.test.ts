import { expect, test } from 'vitest';
import { inOrder } from './order.ts';

test('layers with a setting share their own places, and the others stay', () => {
  const orderOf = (...settings: string[]) =>
    inOrder(['a', 'b', 'c', 'added'], (layer) => settings.indexOf(layer)).join(' ');
  expect(orderOf('added')).toBe('a b c added');
  // One setting alone moves nothing.
  expect(orderOf('a', 'added')).toBe('a b c added');
  expect(orderOf('added', 'c')).toBe('a b added c');
  expect(orderOf('c', 'a', 'added')).toBe('c b a added');
});
