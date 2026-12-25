import { expect, test } from 'vitest';
import {
  type BlockOf,
  type DataRequest,
  type Definition,
  neutralOptions,
  neutralRequest,
  newDefinition,
} from '../schema/index.ts';
import { indicatorsOf, sourcesOf } from './index.ts';
import { indicatorOf, REFERENCE } from './testing/index.ts';

const layer = (name: string) => ({
  layerUrl: `https://portal.example/server/rest/services/${name}/FeatureServer/0`,
  label: 'Atelier',
});
const chart = (id: string, changes: Partial<DataRequest>): BlockOf<'chart'> => ({
  ...{ id, mode: 'auto', type: 'chart', kind: 'bar', title: null, alt: null, options: neutralOptions() },
  placement: { mode: 'grid', slot: 'main', order: 0, span: null },
  data: {
    from: 'catalogue',
    request: {
      ...{ indicator: 'repairs@2', groupBy: { kind: 'none' }, compare: 'none', ...neutralRequest() },
      ...changes,
    },
  },
});
const pageWith = (...blocks: Definition['pages'][number]['blocks']): Definition => ({
  ...newDefinition('page-1'),
  pages: [{ id: 'page-1', blocks }],
});

const REPAIRS = indicatorOf('repairs', {
  source: layer('repairs'),
  references: [REFERENCE, { ...REFERENCE, id: 'other', source: layer('everyone') }],
});
const STOCK = indicatorOf('stock', { source: layer('stock') });

test('the layers of the indicators, of those beside them and of the references, each once', () => {
  const definition = pageWith(
    chart('one', {}),
    chart('two', { with: ['stock@2'], reference: 'other' }),
    // Its own layer.
    chart('three', { reference: 'all' }),
  );
  expect(indicatorsOf(definition)).toEqual(['repairs@2', 'stock@2']);
  expect(sourcesOf(definition, [STOCK, REPAIRS])).toEqual(
    ['repairs', 'everyone', 'stock'].map((name) => layer(name).layerUrl),
  );
});
test('a page of typed data has none', () => {
  expect(sourcesOf(newDefinition('page-1'), [REPAIRS])).toEqual([]);
});
test('a source is never left out in silence: whoever reads the file must have the right to all of them', () => {
  const definition = pageWith(chart('one', { indicator: 'repairs@3' }));
  expect(() => sourcesOf(definition, [REPAIRS])).toThrow('repairs@3');
});
