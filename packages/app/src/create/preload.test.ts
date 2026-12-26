import {
  chartKindSchema,
  type FormatId,
  formatIdSchema,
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

test('each variant asks in its own document, the figures first, whatever the format', () => {
  for (const entity of [null, { level: ZONES.id, code: 'Z01' }]) {
    const pages = variantsIn('a4-portrait', entity).map(dataOf);
    // The last one has several pages.
    expect(pages.map((one) => one.pages.length)).toEqual([1, 1, 1, 3]);
    for (const page of pages) {
      const parts = page.pages.flatMap(({ blocks }) => blocks).map(({ type }) => Number(type !== 'kpi'));
      expect(parts).toEqual(parts.toSorted());
      expect(new Set(parts)).toEqual(new Set([0, 1]));
    }
    const asked = pages.flatMap(requestsIn).map((request) => JSON.stringify(request));
    for (const format of formatIdSchema.options)
      for (const { definition } of variantsIn(format, entity)) {
        expect(definition.parameters).toMatchObject({ entity, period: pages[0]?.parameters.period });
        for (const request of requestsIn(definition)) expect(asked).toContain(JSON.stringify(request));
      }
  }
});
