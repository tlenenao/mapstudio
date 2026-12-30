import { expect, test } from 'vitest';
import {
  type BlockOf,
  type DataRequest,
  type Definition,
  dataRequestSchema,
  indicatorSchema,
  neutralOptions,
  neutralRequest,
  newDefinition,
  zoningSchema,
} from '../schema/index.ts';
import { ownData } from '../schema/testing/own.ts';
import { z } from '../schema/zod.ts';
import { indicatorsOf, sourcesOf } from './index.ts';
import { dimensionOf, indicatorOf, REFERENCE, ZONINGS } from './testing/index.ts';

const layer = (name: string) => ({
  layerUrl: `https://portal.example/server/rest/services/${name}/FeatureServer/0`,
  label: 'Atelier',
});
const chart = (id: string, changes: Partial<DataRequest>): BlockOf<'chart'> => ({
  ...{
    id,
    mode: 'auto',
    type: 'chart',
    kind: 'bar',
    title: null,
    alt: null,
    group: null,
    options: neutralOptions(),
  },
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
  pages: [{ id: 'page-1', grid: null, blocks }],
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
  expect(sourcesOf(definition, [STOCK, REPAIRS], ZONINGS)).toEqual(
    ['repairs', 'everyone', 'stock'].map((name) => layer(name).layerUrl),
  );
});
test('a page of typed data has none', () => {
  expect(sourcesOf(newDefinition('page-1'), [REPAIRS], ZONINGS)).toEqual([]);
});
test('a source is never left out in silence: whoever reads the file must have the right to all of them', () => {
  const definition = pageWith(chart('one', { indicator: 'repairs@3' }));
  expect(() => sourcesOf(definition, [REPAIRS], ZONINGS)).toThrow('repairs@3');
});

test('the layer of a statistic of the author is one of them', () => {
  const own = { ...chart('one', {}), data: ownData('one') };
  // The catalogue does not know it.
  expect(indicatorsOf(pageWith(own))).toEqual([]);
  expect(sourcesOf(pageWith(own), [REPAIRS], ZONINGS)).toEqual([own.data.indicator.source.layerUrl]);
});

test('the layers of the zonings that a page reads, and of those above them', () => {
  const located = indicatorOf('repairs', {
    dimensions: [dimensionOf('kind'), dimensionOf('street', 'street')],
  });
  const layersOf = (changes: Partial<DataRequest>, entity: Definition['parameters']['entity'] = null) => {
    const page = pageWith(chart('one', changes));
    const definition = { ...page, parameters: { ...page.parameters, entity } };
    return sourcesOf(definition, [located], ZONINGS).map((url) => url.split('/').at(-3));
  };
  const by = (dimension: string) => ({ kind: 'dimension' as const, dimension, limit: 5 });
  expect(layersOf({ groupBy: by('kind') })).toEqual(['repairs']);
  // A value for each resident is divided by what the layer of the zoning says.
  const all = ['repairs', 'street', 'sector', 'zone'];
  expect(layersOf({ groupBy: by('street'), normaliseBy: 'residents' })).toEqual(all);
  expect(layersOf({ groupBy: by('kind'), splitBy: by('street') })).toEqual(all);
  expect(layersOf({}, { level: 'sector', code: 'S1' })).toEqual(['repairs', 'sector', 'zone']);
  expect(layersOf({ entity: { level: 'zone', code: 'Z1' } })).toEqual(['repairs', 'zone']);
});
test('no other field of the catalogue can hold a layer, and nothing else in a request can name one', () => {
  const names = new Set<string>();
  const addresses = new Set<string>();
  for (const schema of [indicatorSchema, zoningSchema, dataRequestSchema])
    z.toJSONSchema(schema, {
      ...{ io: 'input', unrepresentable: 'any' },
      override: ({ zodSchema }) => {
        const { def } = zodSchema._zod as { def: { shape?: Record<string, { def: { format?: string } }> } };
        for (const [name, field] of Object.entries(def.shape ?? {})) {
          names.add(name);
          if (field.def.format === 'url') addresses.add(name);
        }
      },
    });
  // `sourcesOf` finds every `layerUrl` of what is read. With another name a layer would be left out: add it there.
  expect([...addresses]).toEqual(['layerUrl']);
  expect([...names].filter((name) => /url|layer|address|server|service|item/i.test(name))).toEqual([
    'layerUrl',
  ]);
  // Those that lead to a layer: indicator, groupBy, splitBy, with, reference, entity, normaliseBy.
  expect(Object.keys(dataRequestSchema.shape).sort()).toEqual([
    ...[
      'compare',
      'entity',
      'filter',
      'groupBy',
      'indicator',
      'normaliseBy',
      'period',
      'reference',
      'splitBy',
      'spread',
    ],
    'with',
  ]);
});
