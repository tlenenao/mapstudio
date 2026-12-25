import {
  chartKindSchema,
  type FormatId,
  formatIdSchema,
  pageOf,
  prepareCharts,
  requestsIn,
  variantsOf,
} from '@mapstudio/core';
import { FAILURE_RATE, LOCATED, PARTS, SECTORS, SETTINGS, WAIT_TIME, ZONES } from '@mapstudio/data/testing';
import { beforeAll, expect, test } from 'vitest';
import { catalogueOf } from './flow.ts';
import { dataOf } from './preload.ts';

beforeAll(() => prepareCharts(chartKindSchema.options));
const subject = 'workshop';
const catalogue = catalogueOf({
  ...SETTINGS,
  subjects: [{ id: subject, version: 1, name: 'Atelier', description: '', icon: null }],
  indicators: [LOCATED, WAIT_TIME, FAILURE_RATE, PARTS],
  zonings: [ZONES, SECTORS],
});
const variantsIn = (format: FormatId, entity: { level: string; code: string } | null) =>
  variantsOf({ subject, entity, period: { kind: 'last-complete', unit: 'year' }, format }, catalogue);

test('all the variants ask in one page, the first one first, whatever the format', () => {
  for (const entity of [null, { level: ZONES.id, code: 'Z01' }]) {
    const page = dataOf(variantsIn('a4-portrait', entity));
    const { blocks } = pageOf(page);
    // In each part, the figures first.
    const parts = blocks.map(({ id, type }) => 2 * Number(!id.startsWith('0-')) + Number(type !== 'kpi'));
    expect(parts).toEqual(parts.toSorted());
    expect(new Set(parts)).toEqual(new Set([0, 1, 2, 3]));
    expect(new Set(blocks.map(({ id }) => id)).size).toBe(blocks.length);
    const asked = requestsIn(page).map((request) => JSON.stringify(request));
    for (const format of formatIdSchema.options)
      for (const { definition } of variantsIn(format, entity)) {
        expect(definition.parameters).toMatchObject({ entity, period: page.parameters.period });
        for (const request of requestsIn(definition)) expect(asked).toContain(JSON.stringify(request));
      }
  }
});
test('without a variant, nothing is asked', () => {
  expect(pageOf(dataOf([])).blocks).toEqual([]);
});
