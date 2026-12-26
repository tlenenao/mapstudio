import { expect, test } from 'vitest';
import { definitionSummarySchema, sharesSchema } from '../index.ts';

const share = (letter: string, canEdit = false) => ({ group: letter.repeat(32), canEdit });
const many = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ group: i.toString(16).padStart(32, '0'), canEdit: false }));

test('up to 20 groups, each once', () => {
  for (const shares of [[], [share('a'), share('b', true)], many(20)])
    expect(sharesSchema.parse({ shares })).toEqual({ shares });
  expect(sharesSchema.safeParse({ shares: many(21) }).success).toBe(false);
  const twice = sharesSchema.safeParse({ shares: [share('a'), share('b'), share('a', true)] });
  expect(twice.error?.issues.map(({ path }) => path)).toEqual([['shares', 2, 'group']]);
});
test.each([{ group: 'x', canEdit: true }, { group: 'a'.repeat(32) }, { ...share('a'), title: 'Atelier' }])(
  'refuses the share %j',
  (one) => {
    expect(sharesSchema.safeParse({ shares: [one] }).success).toBe(false);
  },
);
test('a line of the list says the right of the person who asks', () => {
  const line = {
    ...{ id: '0b9c1f7e-3f1d-4b57-9a53-0d6a4a1f2c11', title: 'a', format: 'a4-portrait', revision: 1 },
    ...{ updatedAt: '2026-01-15T10:00:00.000Z', access: 'edit', owner: 'demo', shared: true },
  };
  expect(definitionSummarySchema.parse(line)).toEqual(line);
  expect(definitionSummarySchema.safeParse({ ...line, access: 'admin' }).success).toBe(false);
});
