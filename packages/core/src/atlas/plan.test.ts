import { expect, test } from 'vitest';
import { thresholdsOf } from '../disclosure/threshold.ts';
import { type DataRequest, type Indicator, neutralRequest, newDefinition } from '../schema/index.ts';
import { ownData } from '../schema/testing/own.ts';
import {
  type AtlasEntity,
  type AtlasOptions,
  type AtlasPage,
  AtlasProtected,
  MAX_VOLUME_PAGES,
  planAtlas as planOf,
  undrawnIn,
} from './plan.ts';

const capacity = { summary: 40, index: 40, synthesis: 40 };
const all: AtlasOptions = {
  order: { by: 'name' },
  summary: true,
  index: true,
  synthesis: false,
  indicator: 'repairs@1',
};
const none: AtlasOptions = {
  order: { by: 'name' },
  summary: false,
  index: false,
  synthesis: false,
  indicator: 'repairs@1',
};
const indicatorOf = (id: string, disclosureThreshold: number | null = null, decimals = 0, version = 1) => ({
  ...{ id, version, decimals, disclosureThreshold, references: [] },
  source: { layerUrl: `https://sig.exemple.fr/arcgis/rest/services/${id}/FeatureServer/0`, label: id },
  measure: { kind: 'count' } as Indicator['measure'],
});
const catalogue = { indicators: [indicatorOf('repairs')], thresholds: [] };
const definition = newDefinition('page-1');
const planAtlas = (
  entities: readonly AtlasEntity[],
  options: AtlasOptions,
  capacity: Parameters<typeof planOf>[3],
) => planOf({ definition, catalogue }, entities, options, capacity);
const entity = (name: string, value: number | null = null, code = name): AtlasEntity => ({
  code,
  name,
  value,
});
const entities = (count: number) =>
  Array.from({ length: count }, (_, i) => entity(`Atelier ${i + 1}`, i, `A${i + 1}`)).toReversed();
const rowsOf = (volume: readonly AtlasPage[] = [], kind: 'summary' | 'index') =>
  volume.flatMap((page) => (page.kind === kind ? page.rows : []));
const ranksOf = (volume: readonly AtlasPage[] = []) =>
  volume.flatMap((page) => (page.kind === 'synthesis' ? page.rows : []));
const namesOf = (volume: readonly AtlasPage[] = []) =>
  volume.flatMap((page) => (page.kind === 'entity' ? [page.entity.name] : []));

test.each([
  [1, [4]], // cover, summary, entity, index
  [100, [107]], // 1 + 3 + 100 + 3
  [283, [300]], // 1 + 8 + 283 + 8
  [284, [151, 151]], // 1 + 4 + 142 + 4
  [300, [159, 159]],
])('%i entities', (count, pages) => {
  expect(planAtlas(entities(count), all, capacity).map((volume) => volume.length)).toEqual(pages);
});

test('the summary and the index give the page where the entity is, in each volume', () => {
  const volumes = planAtlas(entities(300), { ...all, order: { by: 'value', direction: 'desc' } }, capacity);
  expect(volumes).toHaveLength(2);
  for (const volume of volumes)
    for (const kind of ['summary', 'index'] as const) {
      const rows = rowsOf(volume, kind);
      expect(rows).toHaveLength(150);
      for (const { name, page } of rows) expect(volume[page - 1]).toMatchObject({ entity: { name } });
    }
  const [volume] = planAtlas(entities(100), all, capacity);
  expect(rowsOf(volume, 'summary')[0]).toEqual({ name: 'Atelier 1', page: 5 });
});

test('the summary follows the pages, the index the alphabet', () => {
  const options = { ...all, order: { by: 'value', direction: 'desc' } } as const;
  const [volume] = planAtlas([entity('Zinc', 9), entity('Étau', 5), entity('Clé', 7)], options, capacity);
  expect(rowsOf(volume, 'summary').map(({ name }) => name)).toEqual(['Zinc', 'Clé', 'Étau']);
  expect(rowsOf(volume, 'index').map(({ name }) => name)).toEqual(['Clé', 'Étau', 'Zinc']);
});

test('no entity, no volume', () => {
  expect(planAtlas([], { ...all, synthesis: true }, capacity)).toEqual([]);
});

test('without options, a cover and the entities', () => {
  const [volume] = planAtlas(entities(2), none, capacity);
  expect(volume?.map(({ kind }) => kind)).toEqual(['cover', 'entity', 'entity']);
});

test('the synthesis is in the first volume only', () => {
  const volumes = planAtlas(entities(300), { ...all, synthesis: true }, capacity);
  expect(volumes.map((volume) => volume.length)).toEqual([167, 159]);
  expect(volumes[0]?.[0]).toEqual({ kind: 'cover', volume: 1, volumes: 2 });
  expect(volumes[1]?.[0]).toEqual({ kind: 'cover', volume: 2, volumes: 2 });
  expect(ranksOf(volumes[0])).toHaveLength(300);
  for (const { name, page } of rowsOf(volumes[0], 'summary'))
    expect(volumes[0]?.[page - 1]).toMatchObject({ entity: { name } });
});

test('the entities are shared equally, in as few volumes as possible', () => {
  for (const count of [299, 300, 598, 599, 1000]) {
    const volumes = planAtlas(entities(count), none, capacity);
    const sizes = volumes.map((volume) => namesOf(volume).length);
    expect(sizes).toHaveLength(Math.ceil(count / (MAX_VOLUME_PAGES - 1)));
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
    expect(volumes.flatMap(namesOf)).toEqual(Array.from({ length: count }, (_, i) => `Atelier ${i + 1}`));
  }
});

const VALUES = [entity('a', 5), entity('b'), entity('d', 9), entity('c', 9)];
test.each([
  ['desc', ['c', 'd', 'a', 'b'], [1, 1, 3, null]],
  ['asc', ['a', 'c', 'd', 'b'], [1, 2, 2, null]],
] as const)('by value, %s: the missing ones last, without a rank', (direction, names, ranks) => {
  const options = { ...none, order: { by: 'value', direction }, synthesis: true } as const;
  const [volume] = planAtlas(VALUES, options, capacity);
  expect(namesOf(volume)).toEqual(names);
  expect(ranksOf(volume).map(({ name }) => name)).toEqual(names);
  expect(ranksOf(volume).map(({ rank }) => rank)).toEqual(ranks);
});

test('after a tie, the rank counts every entity before', () => {
  const tied = [entity('a', 9), entity('b', 7), entity('c', 7), entity('d', 1), entity('e')];
  const [volume] = planAtlas(tied, { ...none, synthesis: true }, capacity);
  expect(ranksOf(volume).map(({ rank }) => rank)).toEqual([1, 2, 2, 4, null]);
});

test('the synthesis goes from the highest value when the pages follow the names', () => {
  const [volume] = planAtlas(VALUES, { ...none, synthesis: true }, capacity);
  expect(namesOf(volume)).toEqual(['a', 'b', 'c', 'd']);
  expect(ranksOf(volume).map(({ name }) => name)).toEqual(['c', 'd', 'a', 'b']);
});

test('names as people sort them', () => {
  const names = ['Éclair', 'Étau', 'Zinc', 'Atelier 10', 'Atelier 2'];
  const [volume] = planAtlas(
    names.map((name) => entity(name)),
    all,
    capacity,
  );
  expect(namesOf(volume)).toEqual(['Atelier 2', 'Atelier 10', 'Éclair', 'Étau', 'Zinc']);
});

test('by code', () => {
  const list = [entity('a', 1, '10'), entity('b', 1, '9'), entity('c', 1, '09')];
  const [volume] = planAtlas(list, { ...none, order: { by: 'code' } }, capacity);
  expect(namesOf(volume)).toEqual(['c', 'b', 'a']);
});

test('two entities of one name are two lines, in the order of their codes', () => {
  const twins = [entity('Clé', 1, 'B'), entity('Clé', 2, 'A')];
  for (const list of [twins, twins.toReversed()]) {
    const [volume] = planAtlas(list, all, capacity);
    expect(volume?.flatMap((page) => (page.kind === 'entity' ? [page.entity.code] : []))).toEqual(['A', 'B']);
    expect(rowsOf(volume, 'index')).toEqual([
      { name: 'Clé', page: 3 },
      { name: 'Clé', page: 4 },
    ]);
  }
});

test('the entities given are not moved', () => {
  const given = Object.freeze(entities(3));
  planAtlas(given, { ...all, synthesis: true }, capacity);
  expect(given).toEqual(entities(3));
});

test('a synthesis longer than a volume is refused', () => {
  expect(() => planAtlas(entities(12_000), { ...all, synthesis: true }, capacity)).toThrow(RangeError);
});

test('an entity without a value has its page, and the synthesis tells it from 0', () => {
  const list = [entity('a'), entity('b', 0), entity('c', 9)];
  const [volume] = planAtlas(list, { ...none, synthesis: true }, capacity);
  expect(namesOf(volume)).toEqual(['a', 'b', 'c']);
  expect(ranksOf(volume)).toEqual([
    { rank: 1, name: 'c', value: 9 },
    { rank: 2, name: 'b', value: 0 },
    { rank: null, name: 'a', value: null },
  ]);
});

// A page whose chart reads these data.
const reading = (request: Partial<DataRequest>) => ({
  ...definition,
  pages: [
    {
      id: 'page-1',
      grid: null,
      blocks: [
        {
          ...{ id: 'chart', type: 'chart' },
          data: {
            from: 'catalogue',
            request: {
              ...{ indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none', ...neutralRequest() },
              ...request,
            },
          },
        } as (typeof definition)['pages'][number]['blocks'][number],
      ],
    },
  ],
});
test.each([
  ['the indicator of a chart', { indicator: 'secret@1' }, none],
  ['the second one of a chart', { with: ['repairs@1', 'secret@1'] }, none],
  ['the synthesis alone', {}, { ...none, synthesis: true, indicator: 'secret@1' }],
  ['values that are given and not shown', {}, { ...none, indicator: 'secret@1' }],
] as const)('data that have a threshold, no atlas at all: %s', (_, { ...request }, options) => {
  const base = { definition: reading(request as Partial<DataRequest>), catalogue };
  const plan = (indicators: (typeof catalogue)['indicators'], list = entities(3)) =>
    planOf({ ...base, catalogue: { indicators, thresholds: [] } }, list, options, capacity);
  const { indicators } = catalogue;
  expect(plan([...indicators, indicatorOf('secret')])).toHaveLength(1);
  for (const list of [entities(3), []])
    expect(() => plan([...indicators, indicatorOf('secret', 5)], list)).toThrow('threshold');
  // Nobody can judge it.
  expect(() => plan(indicators)).toThrow('does not have the indicator secret@1');
  expect(() => plan([...indicators, indicatorOf('secret', null, 0, 2)])).toThrow('secret@1');
});

test('data that have a threshold on any of several pages: no atlas either', () => {
  const pages = ['repairs@1', 'secret@1'].flatMap((indicator, i) =>
    reading({ indicator }).pages.map((page) => ({ ...page, id: `page-${i + 1}` })),
  );
  const plan = (threshold: number | null) => {
    const indicators = [...catalogue.indicators, indicatorOf('secret', threshold)];
    const base = { definition: { ...definition, pages }, catalogue: { indicators, thresholds: [] } };
    return planOf(base, entities(3), { ...none, indicator: null }, capacity);
  };
  expect(plan(null)).toHaveLength(1);
  expect(() => plan(5)).toThrow('threshold');
});
test('a statistic of the author: no atlas, whatever the threshold that it says', () => {
  const page = reading({});
  const [{ blocks }] = page.pages as [(typeof page.pages)[number]];
  const own = { ...page, pages: [{ ...page.pages[0], blocks: [{ ...blocks[0], data: ownData('chart') }] }] };
  const plan = () => planOf({ definition: own as never, catalogue }, entities(3), none, capacity);
  expect(plan).toThrow(AtlasProtected);
});
test('no atlas of a layer that another indicator of the catalogue protects', () => {
  const guarded = { ...indicatorOf('secret', 5), source: indicatorOf('repairs').source };
  const plan = (contents: unknown[]) =>
    planOf(
      { definition: reading({}), catalogue: { ...catalogue, thresholds: thresholdsOf(contents) } },
      ...([entities(3), { ...none, indicator: null }, capacity] as const),
    );
  expect(plan([indicatorOf('repairs'), indicatorOf('secret', 5)])).toHaveLength(1);
  expect(() => plan([indicatorOf('repairs'), guarded])).toThrow('threshold');
});
test('no atlas of few rows in a service that has a threshold', () => {
  const layer = indicatorOf('repairs').source.layerUrl.replace(/0$/, '7');
  const plan = (
    request: Partial<DataRequest>,
    measure?: Indicator['measure'],
    thresholds = [{ layer, threshold: 5 }],
  ) =>
    planOf(
      {
        definition: reading(request),
        catalogue: { indicators: [{ ...indicatorOf('repairs'), ...(measure && { measure }) }], thresholds },
      },
      ...([entities(3), { ...none, indicator: null }, capacity] as const),
    );
  const filter = { match: 'all', groups: [] } as DataRequest['filter'];
  const least = { kind: 'min', field: 'price' } as const;
  expect(plan({})).toHaveLength(1);
  expect(plan({ filter }, least, [])).toHaveLength(1);
  expect(() => plan({ filter })).toThrow(AtlasProtected);
  expect(() => plan({}, least)).toThrow(AtlasProtected);
});
test('values are never shown without the name of their indicator', () => {
  const unnamed = { ...none, indicator: null };
  expect(planAtlas(entities(3), unnamed, capacity)).toHaveLength(1);
  expect(() => planAtlas(entities(3), { ...unnamed, synthesis: true }, capacity)).toThrow('indicator');
  const order = { by: 'value', direction: 'asc' } as const;
  expect(() => planAtlas(entities(3), { ...unnamed, order }, capacity)).toThrow('indicator');
});

test('an entity given twice is refused: its page would be too', () => {
  expect(() => planAtlas([entity('a', 1, '1'), entity('b', 2, '1')], none, capacity)).toThrow('twice');
});

test('whatever the options, each entity has one page, that the summary and the index name', () => {
  for (const count of [1, 41, 283, 284, 700])
    for (const by of ['name', 'code', 'value'] as const)
      for (const synthesis of [false, true]) {
        const order = by === 'value' ? ({ by, direction: 'asc' } as const) : { by };
        const volumes = planAtlas(entities(count), { ...all, order, synthesis }, capacity);
        const names = volumes.flatMap(namesOf);
        expect(names).toHaveLength(count);
        expect(new Set(names).size).toBe(count);
        if (synthesis) expect(ranksOf(volumes.flat())).toHaveLength(count);
        for (const volume of volumes) {
          expect(volume.length).toBeLessThanOrEqual(MAX_VOLUME_PAGES);
          for (const kind of ['summary', 'index'] as const) {
            const rows = rowsOf(volume, kind);
            expect(rows.map(({ name }) => name).sort()).toEqual(namesOf(volume).sort());
            expect(rows.every(({ name, page }) => namesOf(volume.slice(page - 1, page))[0] === name)).toBe(
              true,
            );
          }
        }
      }
});

test('one printed figure, one rank, and then the order of the names', () => {
  const list = [entity('c', 4.24), entity('b', 4.21), entity('a', 4.2), entity('d', 4.3), entity('e', 4.1)];
  const by = (decimals: number) => {
    const options = {
      ...none,
      order: { by: 'value', direction: 'desc' },
      synthesis: true,
    } as const;
    const indicators = [indicatorOf('repairs', null, decimals)];
    const [volume] = planOf(
      { definition, catalogue: { indicators, thresholds: [] } },
      list,
      options,
      capacity,
    );
    expect(volume?.find(({ kind }) => kind === 'synthesis')).toMatchObject({ decimals });
    expect(ranksOf(volume).map(({ name }) => name)).toEqual(namesOf(volume));
    return ranksOf(volume).map(({ rank, name }) => `${rank}${name}`);
  };
  expect(by(1)).toEqual(['1d', '2a', '2b', '2c', '5e']);
  expect(by(2)).toEqual(['1d', '2c', '3b', '4a', '5e']);
});

test('one page is repeated: a second one, even empty, is told', () => {
  const definition = newDefinition('page-1');
  expect(undrawnIn(definition)).toBeNull();
  definition.pages.push({ id: 'page-2', grid: null, blocks: [] });
  expect(undrawnIn(definition)).toBe('pages');
});
