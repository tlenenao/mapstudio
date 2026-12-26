import { expect, test } from 'vitest';
import type { LayerFilter } from '../schema/map.ts';
import type { LayerFacts } from './layer.ts';
import { type FilterContext, whereOf } from './where.ts';

const FIELDS: LayerFacts['fields'] = [
  { name: 'state', alias: 'State', kind: 'text' },
  { name: 'Parts', alias: 'Parts', kind: 'number' },
  { name: 'repaired_on', alias: 'Repaired on', kind: 'date' },
  { name: 'OBJECTID', alias: 'OBJECTID', kind: 'other' },
];
const CONTEXT: FilterContext = {
  ...{ entity: "Z'1", period: { kind: 'last-complete', unit: 'month' }, today: '2025-03-14' },
};
const where = (field: string, test: LayerFilter['test'], context = CONTEXT) =>
  whereOf([{ field, test }], FIELDS, context);

test('a filter cannot leave its text', () => {
  const filters: LayerFilter[] = [
    { field: 'state', test: { is: 'one-of', values: ["l'atelier') OR (1=1"] } },
  ];
  expect(whereOf(filters, FIELDS, CONTEXT)).toBe("(state IN ('l''atelier'') OR (1=1'))");
  expect(where('state', { is: 'entity' })).toBe("(state = 'Z''1')");
});
test('a field that the layer does not have is refused', () => {
  expect(() => whereOf([{ field: 'state; DROP', test: { is: 'entity' } }], FIELDS, CONTEXT)).toThrow(
    'unknown field',
  );
});
test('the name of a field is that of the layer', () => {
  expect(where('PARTS', { is: 'between', from: 1, to: 2.5 })).toBe('(Parts >= 1 AND Parts <= 2.5)');
});
test('several filters are all kept', () => {
  const filters: LayerFilter[] = [
    { field: 'state', test: { is: 'one-of', values: ['new', 3] } },
    { field: 'Parts', test: { is: 'between', from: null, to: -1 } },
    { field: 'Parts', test: { is: 'between', from: null, to: null } },
  ];
  expect(whereOf(filters, FIELDS, CONTEXT)).toBe("(state IN ('new', '3')) AND (Parts <= -1)");
  expect(whereOf([], FIELDS, CONTEXT)).toBe('');
});
test('a period holds its last day whole', () => {
  const march =
    "(repaired_on >= TIMESTAMP '2025-02-01 00:00:00' AND repaired_on < TIMESTAMP '2025-03-01 00:00:00')";
  expect(where('repaired_on', { is: 'period', period: null })).toBe(march);
  expect(where('repaired_on', { is: 'period', period: { kind: 'year', year: 2024 } })).toBe(
    "(repaired_on >= TIMESTAMP '2024-01-01 00:00:00' AND repaired_on < TIMESTAMP '2025-01-01 00:00:00')",
  );
});
test('a page without entity or period filters nothing', () => {
  const none = { ...CONTEXT, entity: null, period: null };
  expect(where('state', { is: 'entity' }, none)).toBe('');
  expect(where('repaired_on', { is: 'period', period: null }, none)).toBe('');
});
test('a value that the field cannot hold is refused, never sent', () => {
  for (const [field, test] of [
    ['Parts', { is: 'one-of', values: ['1) OR (1=1'] }],
    ['Parts', { is: 'one-of', values: [Number.NaN] }],
    ['Parts', { is: 'entity' }],
    ['state', { is: 'between', from: 1, to: 2 }],
    ['state', { is: 'period', period: null }],
    ['repaired_on', { is: 'one-of', values: ['2025-01-01'] }],
  ] as const)
    expect(() => where(field, test as LayerFilter['test'])).toThrow('wrong kind of field');
  expect(where('Parts', { is: 'entity' }, { ...CONTEXT, entity: '0042' })).toBe('(Parts = 0042)');
  expect(where('OBJECTID', { is: 'one-of', values: [7] })).toBe('(OBJECTID IN (7))');
});
