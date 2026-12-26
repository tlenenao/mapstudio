import type { Condition, DataFilter } from '@mapstudio/core';
import { REPAIRS } from '@mapstudio/data/testing';
import { describe, expect, test } from 'vitest';
import { dataFilterTexts as say } from '../../texts/data-filter.ts';
import { conditionFrom, knownValues, withCondition } from './FilterFields.tsx';

const typed = { picked: [], other: '', from: '', to: '' };
describe('what is typed becomes a condition', () => {
  test('values picked and written, each once', () => {
    expect(conditionFrom('in', 'zone', { ...typed, picked: ['Z01'], other: ' Z02 ; Z01;' })).toEqual({
      ...{ op: 'in', dimension: 'zone', values: ['Z01', 'Z02'] },
    });
    expect(conditionFrom('not-in', 'zone', typed)).toBe(say.wrongValues);
  });
  test('two numbers, or two days', () => {
    const between = (from: string, to: string) => conditionFrom('between', 'zone', { ...typed, from, to });
    expect(between('0,5', '20')).toMatchObject({ from: 0.5, to: 20 });
    expect(between('1/2/2024', '29/02/2024')).toMatchObject({ from: '2024-02-01', to: '2024-02-29' });
    for (const [from, to] of [
      ['1', '29/02/2024'],
      ['30/02/2024', '01/03/2024'],
      ['', '3'],
    ] as const)
      expect(between(from, to)).toBe(say.wrongBounds);
    expect(between('3', '1')).toBe(say.wrongOrder);
  });
  test('an empty value needs nothing', () => {
    expect(conditionFrom('empty', 'zone', typed)).toEqual({ op: 'empty', dimension: 'zone' });
  });
});
test('a condition goes in its group, or in a new one', () => {
  const condition: Condition = { op: 'empty', dimension: 'zone' };
  const one = withCondition(null, condition, 0);
  expect(one).toEqual({ match: 'all', groups: [{ match: 'all', conditions: [condition] }] });
  expect(withCondition(one, condition, 0).groups).toMatchObject([{ conditions: [condition, condition] }]);
  expect(withCondition({ ...one, match: 'any' } as DataFilter, condition, 1)).toMatchObject({
    ...{ match: 'any', groups: [{ conditions: [condition] }, { conditions: [condition] }] },
  });
});
test('the values known already: those of the catalogue, or else of the groups shown', () => {
  const point = (key: string, label: string) => ({ key, label, value: 1 });
  const loaded = {
    result: {
      grouping: { kind: 'dimension', dimension: 'zone', name: 'Zone' },
      points: [point('Z01', 'Nord'), point('__others__', 'Autres'), point('__none__', 'Non renseigné')],
    },
  };
  const results = new Map([['a', { status: 'ready', loaded }]]) as unknown as Parameters<
    typeof knownValues
  >[2];
  expect(knownValues(REPAIRS, 'zone', results)).toEqual([{ code: 'Z01', label: 'Nord' }]);
  expect(knownValues(REPAIRS, 'outcome', results)).toEqual([]);
  const values = [{ code: 'fixed', label: 'Réparé' }];
  const declared = {
    dimensions: [{ ...REPAIRS.dimensions[0], id: 'zone', name: 'Z', field: 'z', zoning: null, values }],
  };
  expect(knownValues(declared, 'zone', results)).toEqual(values);
});
