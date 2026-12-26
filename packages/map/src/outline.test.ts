import { expect, test } from 'vitest';
import { outlineOf } from './outline.ts';

/** One letter by dot: a space is an empty one. */
const outline = (...rows: string[]) =>
  outlineOf(
    rows[0]?.length ?? 0,
    rows.length,
    [...rows.join('')].flatMap((dot) => [0, 0, 0, dot === ' ' ? 0 : 1]),
  );

test('a picture is cut around its dots, with one box for the rows that are the same', () => {
  expect(outline('x ')).toBe('M0,0H0.085V0.085H0Z');
  expect(outline('    ', 'x xx', 'x xx', '  x ')).toBe(
    'M0,0.085H0.085V0.254H0ZM0.169,0.085H0.339V0.254H0.169ZM0.169,0.254H0.254V0.339H0.169Z',
  );
});
test('a picture with too many boxes is not cut', () => {
  const rows = Array.from({ length: 124 }, (_, row) => (row % 2 ? 'x ' : ' x').repeat(62));
  expect(outline(...rows)).toBe('');
});
