import { expect, test } from 'vitest';
import type { Indicator } from '../schema/index.ts';
import { anglesOf } from './angles.ts';
import { dimensionOf, indicatorOf, REFERENCE, ZONINGS } from './testing/index.ts';

const date = { field: 'day', precision: 'day', finest: 'month' } as const;
const zoned = [dimensionOf('sector', 'sector')];
const ENTITY = { level: 'zone', code: 'Z1' };
const angles = (changes: Partial<Indicator>, entity: typeof ENTITY | null = null) =>
  anglesOf([indicatorOf('a', changes)], ZONINGS, entity);

test('each angle asks for what it shows', () => {
  expect(angles({})).toEqual(['overview']);
  expect(angles({ date })).toContain('change');
  expect(angles({ references: [REFERENCE] })).toContain('comparison');
  expect(angles({ dimensions: zoned })).toEqual(expect.arrayContaining(['ranking', 'place']));
  expect(angles({ dimensions: [dimensionOf('kind')] })).toEqual(['overview']);
  expect(angles({ direction: 'up-is-good' })).toContain('figure');
  expect(angles({}, ENTITY)).toContain('portrait');
  expect(
    anglesOf(
      ['a', 'b', 'c'].map((id) => indicatorOf(id)),
      ZONINGS,
      null,
    ),
  ).toEqual(['overview', 'reference']);
});

test('what the first indicator can tell comes first', () => {
  const list = [indicatorOf('a', { references: [REFERENCE] }), indicatorOf('b', { date })];
  expect(anglesOf(list, ZONINGS, null)[0]).toBe('comparison');
  expect(anglesOf(list.toReversed(), ZONINGS, null)[0]).toBe('change');
});

test('at equal notes, the order of the list; without contours, a map comes after', () => {
  const order = (dimensions: Indicator['dimensions']) =>
    angles({ dimensions }).filter((angle) => angle !== 'overview');
  expect(order(zoned)).toEqual(['ranking', 'place']);
  expect(
    anglesOf(
      [indicatorOf('a', { dimensions: [dimensionOf('street', 'street')], direction: 'up-is-good' })],
      ZONINGS,
      null,
    ),
  ).toEqual(['ranking', 'figure', 'overview', 'place']);
});

test('the first indicator is not ranked because another one has places', () => {
  const list = [
    indicatorOf('a', { dimensions: [dimensionOf('kind')] }),
    indicatorOf('b', { dimensions: zoned }),
  ];
  expect(anglesOf(list, ZONINGS, null)).not.toContain('ranking');
  // A map takes the indicator that has places.
  expect(anglesOf(list, ZONINGS, null)).toContain('place');
});
