import { type Indicator, newDefinition, pageOf } from '@mapstudio/core';
import type { PortalClient, PortalQuery } from '@mapstudio/data';
import { REPAIRS } from '@mapstudio/data/testing';
import { expect, test } from 'vitest';
import { dataBlock } from '../blocks/data-blocks.ts';
import { createReach, layersOf } from './reach.ts';

const SERVER = 'https://portal.example/server/rest/services';
const [GROUP, OTHER, MAP] = ['a', 'b', 'c'].map((sign) => sign.repeat(32)) as [string, string, string];
type Item = { id: string; type: string; title: string; url?: string; access: string; groups?: string[] };
const service = (name: string, access: string, groups: string[] = []): Item => ({
  ...{ id: name, type: 'Map Service', title: name.replaceAll('_', ' '), access, groups },
  url: `${SERVER}/${name}/MapServer`,
});
const indicatorOf = (name: string): Indicator => ({
  ...{ ...REPAIRS, id: name.toLowerCase().replaceAll('_', '-') },
  source: { layerUrl: `${SERVER}/${name}/MapServer/0`, label: `Source ${name}` },
});

function setup(names: string[], items: Item[], data: Record<string, unknown> = {}) {
  const definition = newDefinition('page-1');
  const indicators = names.map(indicatorOf);
  for (const [i, indicator] of indicators.entries())
    pageOf(definition).blocks.push(dataBlock('kpi', `block-${i}`, indicator));
  const asked: PortalQuery[] = [];
  const client = {
    search: async (query: PortalQuery) => {
      asked.push(query);
      const words = query.text.toLowerCase().split(' ');
      return items.filter(
        ({ type, title, groups = [] }) =>
          type === query.is.type &&
          (query.is.group === undefined || groups.includes(query.is.group)) &&
          words.every((word) => title.toLowerCase().includes(word)),
      );
    },
    item: async (id: string) => {
      const item = items.find((one) => one.id === id);
      if (!item) throw new Error('denied');
      return item;
    },
    itemData: async () => data,
  } as unknown as PortalClient;
  const known = new Map(indicators.map((one) => [`${one.id}@${one.version}`, one]));
  const reach = createReach(client, definition, new AbortController().signal);
  return { asked, client, definition, reach: (group = GROUP) => reach(layersOf(definition, known), group) };
}

test('of three layers, the one that is not shared with the group is named', async () => {
  const { reach, asked } = setup(
    ['Bikes', 'Lamps', 'Chairs_2024'],
    [
      service('Bikes', 'shared', [GROUP]),
      service('Lamps', 'shared', [GROUP]),
      service('Chairs_2024', 'shared', [OTHER]),
    ],
  );
  expect(await reach()).toEqual({ lacking: ['Source Chairs_2024'], unverified: [] });
  // The items are asked for once, whatever the groups.
  const before = asked.length;
  expect(await reach(OTHER)).toEqual({ lacking: ['Source Bikes', 'Source Lamps'], unverified: [] });
  expect(asked.slice(before).every(({ is }) => is.group === OTHER)).toBe(true);
});
test.each(['public', 'org'])('a layer that is %s: nothing to say', async (access) => {
  expect(await setup(['Bikes'], [service('Bikes', access)]).reach()).toEqual({ lacking: [], unverified: [] });
});
test('a private layer is lacking', async () => {
  expect(await setup(['Bikes'], [service('Bikes', 'private')]).reach()).toEqual({
    ...{ lacking: ['Source Bikes'], unverified: [] },
  });
});
test('without an item, or with one of the same name elsewhere: not verified', async () => {
  const elsewhere = {
    ...service('Bikes', 'public'),
    url: 'https://other.example/rest/services/Bikes/MapServer',
  };
  for (const items of [[], [elsewhere]])
    expect(await setup(['Bikes'], items).reach()).toEqual({ lacking: [], unverified: ['Source Bikes'] });
});
test('found by the words of the catalogue when the name of the service says nothing', async () => {
  const item = { ...service('Lamps_1', 'org'), title: 'The source lamps_1 of the workshops' };
  expect(await setup(['Lamps_1'], [item]).reach()).toEqual({ lacking: [], unverified: [] });
});
test('two items for one address: one that is shared is enough', async () => {
  const items = [service('Bikes', 'private'), { ...service('Bikes', 'shared', [GROUP]), id: 'second' }];
  expect(await setup(['Bikes'], items).reach()).toEqual({ lacking: [], unverified: [] });
});
test('a Portal that does not answer: not verified, then asked again', async () => {
  const { client, reach } = setup(['Bikes'], [service('Bikes', 'public')]);
  const { search } = client;
  client.search = async () => {
    throw new Error('silent');
  };
  expect(await reach()).toEqual({ lacking: [], unverified: ['Source Bikes'] });
  client.search = search;
  expect(await reach()).toEqual({ lacking: [], unverified: [] });
});
test('a map: itself, and the layers that it names', async () => {
  const items = [
    { id: MAP, type: 'Web Map', title: 'Workshops', access: 'shared', groups: [GROUP] },
    service('Bikes', 'private'),
  ];
  const data = {
    operationalLayers: [
      { title: 'Bikes of the map', url: `${SERVER}/Bikes/MapServer/0` },
      { title: 'A file' },
      null,
    ],
  };
  const { definition, reach } = setup([], items, data);
  pageOf(definition).blocks.push({
    ...{ id: 'map', type: 'map', webmap: MAP, extent: 'auto', alt: null, group: null },
    placement: { mode: 'grid', slot: 'main', order: 0, span: null },
  } as never);
  expect(await reach()).toEqual({ lacking: ['Bikes of the map'], unverified: ['A file'] });
  expect((await reach(OTHER)).lacking).toEqual(['Workshops', 'Bikes of the map']);
});
test('an indicator that is not known any more is not verified', () => {
  const { definition } = setup(['Bikes'], []);
  expect(layersOf(definition, new Map())).toEqual([{ label: 'bikes@1', url: null, item: null }]);
});
