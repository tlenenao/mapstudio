import type { Condition, DataFilter } from '@mapstudio/core/schema';
import { describe, expect, test } from 'vitest';
import { REPAIRS } from '../testing/indicators.ts';
import { answerQuery } from '../testing/layer.ts';
import { MAX_FILTER, whereOf, wordsOf } from './filter.ts';
import { inOrder } from './filter-key.ts';

const dimension = (id: string, name: string) => ({ id, name, field: id, zoning: null });
const repairs = {
  ...REPAIRS,
  dimensions: [dimension('kind', 'Appareil'), dimension('duration', 'Durée'), dimension('day', 'Jour')],
};
const fields = new Map([
  ['kind', 'esriFieldTypeString'],
  ['duration', 'esriFieldTypeDouble'],
  ['day', 'esriFieldTypeDateOnly'],
]);
const filterOf = (...conditions: Condition[]): DataFilter => ({
  match: 'all',
  groups: [{ match: 'all', conditions }],
});
const written = (...conditions: Condition[]) => whereOf(filterOf(...conditions), repairs, fields);

describe('the conditions in SQL', () => {
  test('two groups, one or the other', () => {
    const filter: DataFilter = {
      match: 'any',
      groups: [
        { match: 'all', conditions: [{ op: 'in', dimension: 'kind', values: ['vélo', "l'outil"] }] },
        { match: 'all', conditions: [{ op: 'between', dimension: 'duration', from: 5, to: 20 }] },
      ],
    };
    expect(whereOf(filter, repairs, fields)).toBe(
      "((kind IN ('vélo','l''outil')) OR (duration BETWEEN 5 AND 20))",
    );
  });
  test('a value never leaves its quotes', () => {
    expect(written({ op: 'in', dimension: 'kind', values: ["'; DROP TABLE repairs --", "') OR (1=1"] })).toBe(
      "((kind IN ('''; DROP TABLE repairs --',''') OR (1=1')))",
    );
  });
  test('what is left out keeps the rows without a value', () => {
    expect(written({ op: 'not-in', dimension: 'kind', values: ['vélo'] })).toBe(
      "(((kind NOT IN ('vélo') OR kind IS NULL)))",
    );
  });
  test('without a value, a blank text included', () => {
    expect(written({ op: 'empty', dimension: 'kind' }, { op: 'not-empty', dimension: 'duration' })).toBe(
      "(((kind IS NULL OR kind = '') AND NOT (duration IS NULL)))",
    );
    expect(written({ op: 'not-empty', dimension: 'kind' })).toBe("((NOT (kind IS NULL OR kind = '')))");
  });
  test('days, of a field of days', () => {
    expect(written({ op: 'between', dimension: 'day', from: '2024-01-01', to: '2024-01-31' })).toBe(
      "((day BETWEEN DATE '2024-01-01' AND DATE '2024-01-31'))",
    );
  });
  test('the key of a group is a text, even of a number', () => {
    expect(written({ op: 'in', dimension: 'duration', values: ['12', 3.5] })).toBe(
      '((duration IN (12,3.5)))',
    );
    // As it is written in French.
    expect(written({ op: 'in', dimension: 'duration', values: ['3,5'] })).toBe('((duration IN (3.5)))');
    expect(written({ op: 'in', dimension: 'kind', values: ['3,5'] })).toBe("((kind IN ('3,5')))");
    expect(written({ op: 'in', dimension: 'kind', values: [12] })).toBe("((kind IN ('12')))");
  });
});

describe('refused before the request', () => {
  const wrong = (about: string) => ({ reason: 'filter-wrong-value', about });
  test('a value that the field cannot have, with its name', () => {
    expect(written({ op: 'in', dimension: 'duration', values: ['1 OR 1=1'] })).toEqual(wrong('Durée'));
    expect(written({ op: 'in', dimension: 'duration', values: [1e21] })).toEqual(wrong('Durée'));
    expect(written({ op: 'between', dimension: 'kind', from: 1, to: 2 })).toEqual(wrong('Appareil'));
    expect(written({ op: 'between', dimension: 'day', from: 1, to: 2 })).toEqual(wrong('Jour'));
    expect(written({ op: 'between', dimension: 'duration', from: '2024-01-01', to: '2024-01-31' })).toEqual(
      wrong('Durée'),
    );
  });
  test('a dimension that is gone, or whose field is', () => {
    expect(written({ op: 'empty', dimension: 'gone' })).toEqual({ reason: 'filter-not-computable' });
    expect(whereOf(filterOf({ op: 'empty', dimension: 'kind' }), repairs, new Map())).toEqual({
      reason: 'unknown-field',
    });
  });
  test('five groups of ten conditions hold, fifty long texts do not', () => {
    const conditions = Array.from(
      { length: 10 },
      (_, i): Condition => ({ op: 'in', dimension: 'kind', values: [`vélo ${i}`, 'grille-pain'] }),
    );
    const groups = Array.from({ length: 5 }, () => ({ match: 'any' as const, conditions }));
    const where = whereOf({ match: 'all', groups }, repairs, fields);
    expect(where).toBeTypeOf('string');
    expect((where as string).length).toBeLessThanOrEqual(MAX_FILTER);
    const values = Array.from({ length: 50 }, (_, i) => `${i}`.padStart(200, 'x'));
    expect(written({ op: 'in', dimension: 'kind', values })).toEqual({ reason: 'filter-too-long' });
  });
});

test('one order for the same filter, however it was written', () => {
  const long: Condition = { op: 'between', dimension: 'duration', from: 5, to: 20 };
  const kind = (...values: string[]): Condition => ({ op: 'in', dimension: 'kind', values });
  const [one, other] = [filterOf(kind('b', 'a', 'b'), long), filterOf(long, kind('a', 'b'))].map(inOrder);
  expect(JSON.stringify(one)).toBe(JSON.stringify(other));
  expect(inOrder(null)).toBeNull();
});

test('the rows that remain, and those left out', () => {
  const rows = [
    { OBJECTID: 1, kind: 'vélo', duration: 10, day: '2024-01-01' },
    { OBJECTID: 2, kind: "l'outil", duration: 30, day: '2024-02-01' },
    { OBJECTID: 3, kind: null, duration: null, day: null },
    { OBJECTID: 4, kind: '', duration: 5, day: '2024-01-31' },
  ];
  const kept = (...conditions: Condition[]) => {
    const where = `(${written(...conditions)})`;
    const found = answerQuery(rows, { where }, { maxRecordCount: 100 });
    return 'features' in found ? found.features.map(({ attributes }) => attributes.OBJECTID) : [];
  };
  expect(kept({ op: 'in', dimension: 'kind', values: ["l'outil", 'x OR y'] })).toEqual([2]);
  expect(kept({ op: 'not-in', dimension: 'kind', values: ['vélo', 'a AND b'] })).toEqual([2, 3, 4]);
  expect(kept({ op: 'empty', dimension: 'kind' })).toEqual([3, 4]);
  expect(kept({ op: 'not-empty', dimension: 'kind' })).toEqual([1, 2]);
  expect(
    kept(
      { op: 'between', dimension: 'duration', from: 5, to: 20 },
      { op: 'between', dimension: 'day', from: '2024-01-01', to: '2024-01-15' },
    ),
  ).toEqual([1]);
});

describe('in words', () => {
  const said = (filter: DataFilter) => wordsOf(filter, repairs);
  test('each test', () => {
    const one = (condition: Condition) => said(filterOf(condition));
    expect(one({ op: 'in', dimension: 'kind', values: ['a', 'b', 'c', 'd', 'e'] })).toBe(
      'Appareil : a, b, c, et 2 autres',
    );
    expect(one({ op: 'not-in', dimension: 'kind', values: ['a'] })).toBe('Appareil : tout sauf a');
    expect(one({ op: 'between', dimension: 'duration', from: 0.5, to: 20 })).toBe('Durée : de 0,5 à 20');
    expect(one({ op: 'between', dimension: 'day', from: '2024-01-01', to: '2024-01-31' })).toBe(
      'Jour : de 01/01/2024 à 31/01/2024',
    );
    expect(one({ op: 'empty', dimension: 'kind' })).toBe('Appareil : non renseigné');
    expect(one({ op: 'not-empty', dimension: 'gone' })).toBe('gone');
  });
  test('groups', () => {
    const [kind, day]: [Condition, Condition] = [
      { op: 'not-empty', dimension: 'kind' },
      { op: 'empty', dimension: 'day' },
    ];
    const groups = [
      { match: 'any' as const, conditions: [kind, day] },
      { match: 'all' as const, conditions: [day] },
    ];
    expect(said({ match: 'all', groups })).toBe(
      '[Appareil : renseigné ou Jour : non renseigné] et Jour : non renseigné',
    );
  });
  test('a code has the name that the catalogue or the layer gives it', () => {
    const values = [{ code: 'v', label: 'Vélo' }];
    const named = { dimensions: [{ ...dimension('kind', 'Appareil'), values }] };
    const filter = filterOf({ op: 'in', dimension: 'kind', values: ['v', 'g'] });
    expect(wordsOf(filter, named, new Map([['kind', new Map([['g', 'Grille-pain']])]]))).toBe(
      'Appareil : Vélo, Grille-pain',
    );
  });
});
