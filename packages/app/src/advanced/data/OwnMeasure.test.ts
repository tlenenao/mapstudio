import { type Indicator, ownIndicatorSchema } from '@mapstudio/core';
import { judgePage } from '@mapstudio/data';
import { PARTS, REPAIRS } from '@mapstudio/data/testing';
import { expect, test } from 'vitest';
import { dataBlock } from '../../blocks/data-blocks.ts';
import type { DataBlock } from '../../data/bindings.ts';
import { basesOf, measureOf, ownFrom, writeOwn } from './OwnMeasure.tsx';

const at = (
  indicator: Indicator,
  layerUrl: string,
  disclosureThreshold: number | null = null,
): Indicator => ({
  ...indicator,
  source: { layerUrl, label: 'Atelier' },
  disclosureThreshold,
});
const FREE = at(REPAIRS, 'https://maps.example/rest/services/Free/FeatureServer/0');
const CLOSED = at(PARTS, 'https://maps.example/rest/services/Closed/FeatureServer/0', 5);

test('offers no layer with a threshold, whoever sets it', () => {
  expect(basesOf({ indicators: [FREE, CLOSED], thresholds: [] })).toEqual([FREE]);
  const thresholds = [{ layer: FREE.source.layerUrl, threshold: 3 }];
  expect(basesOf({ indicators: [FREE, CLOSED], thresholds })).toEqual([]);
  // Another layer of its service.
  const beside = [{ layer: FREE.source.layerUrl.replace(/0$/, '3'), threshold: 3 }];
  expect(basesOf({ indicators: [FREE], thresholds: beside })).toEqual([]);
  // Another indicator of the same layer.
  expect(basesOf({ indicators: [FREE, { ...CLOSED, source: FREE.source }], thresholds: [] })).toEqual([]);
});

test('takes of an indicator what the judge can check, and nothing else', () => {
  const own = ownFrom(FREE, 7);
  expect(ownIndicatorSchema.parse(own)).toEqual(own);
  expect(own).toMatchObject({ measure: { kind: 'count' }, disclosureThreshold: 7, source: FREE.source });
  // Nobody knows the list of the others.
  expect(own.dimensions.every(({ zoning, values }) => zoning !== null || values)).toBe(true);
  expect(own.dimensions.length).toBeGreaterThan(0);
  expect(JSON.stringify(own)).not.toContain('labelField');
});

/** What the block holds, once written: the type of before no longer says it. */
const boundOf = ({ data }: DataBlock) => {
  if (data.from !== 'own') throw new Error('not written');
  return data;
};
test('a block takes it without what a layer with a threshold refuses', () => {
  const block = dataBlock('chart', 'one', FREE);
  if (block.data.from !== 'catalogue') throw new Error('no request');
  const [first] = FREE.dimensions;
  Object.assign(block.data.request, {
    ...{ with: ['parts@1'], reference: 'all', spread: true, normaliseBy: 'people' },
    splitBy: { kind: 'time', unit: 'month' },
    filter: { match: 'all', groups: [{ match: 'all', conditions: [{ op: 'empty', dimension: first?.id }] }] },
  });
  for (const kind of ['count', 'sum', 'mean', 'median'] as const) {
    writeOwn(block, { ...ownFrom(FREE, 5), ...measureOf(kind, 'price') });
    const { request, indicator } = boundOf(block);
    expect(request).toMatchObject({
      ...{ indicator: 'own.one@1', with: [], reference: null, spread: false },
      ...{ normaliseBy: null, splitBy: null, filter: null },
    });
    const period = { kind: 'last-complete', unit: 'year' } as const;
    const asked = {
      indicator: { ...FREE, ...indicator, id: 'own.one', version: 1 },
      request: { ...request, period, entity: null },
      own: true,
    };
    const scope = { period, entity: null, today: '2026-01-15', timeZone: 'Etc/UTC' };
    expect(judgePage([[asked]], scope, [], [FREE])).toMatchObject([{ asked: [{}] }]);
  }
});
