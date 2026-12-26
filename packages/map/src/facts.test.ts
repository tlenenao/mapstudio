import { expect, test } from 'vitest';
import { type AnyLayer, factsOf, nameLayers } from './facts.ts';

type Written = { id?: string; type?: string; title?: string; url?: string };
let openings = 0;
/** As the SDK opens a web map: it names a layer without a name by the hour, then a count. */
function open(written: Written[]) {
  const hour = (0x19b5e0a1 + openings++).toString(16);
  const layers = written.map((one, i) => ({ type: 'feature', ...one, id: one.id ?? `${hour}-layer-${i}` }));
  const twins = nameLayers(layers as unknown as AnyLayer[], written);
  const ids = layers.map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
  return { ids, twins: layers.map((layer) => twins.has(layer as unknown as AnyLayer)) };
}
const roads = { title: 'Roads', url: 'https://maps.example/rest/services/Roads/MapServer' };
const zones = { title: 'Zones', url: 'https://maps.example/rest/services/Zones/MapServer' };
const group = { type: 'group', title: 'Works' };

test('a layer that the web map does not name keeps its name, wherever it is in the map', () => {
  const [ofRoads, ofZones, ofGroup] = open([roads, zones, group]).ids;
  expect(open([group, { ...zones, title: 'Zones 2026' }, { title: 'New' }, roads]).ids).toEqual([
    ...[ofGroup, ofZones, expect.any(String), ofRoads],
  ]);
  expect(
    open([
      { ...group, title: 'Other' },
      { ...group, type: 'media' },
    ]).ids,
  ).not.toContain(ofGroup);
  // As long as the name of a setting may be.
  expect(open([{ url: `${roads.url}/${'a'.repeat(1900)}` }]).ids[0]?.length).toBeLessThan(100);
});
test('the names of the web map are kept, and nothing else ever has one of them', () => {
  const [name = ''] = open([roads]).ids;
  const written = ['roads', '19b-layer-2', 'layer-1', name].map((id) => ({ ...zones, id }));
  expect(open([...written, roads]).ids.slice(0, 4)).toEqual(['roads', '19b-layer-2', 'layer-1', name]);
});
test('two layers that nothing tells apart are never taken for the one that was alone, nor for each other', () => {
  const [name] = open([roads]).ids;
  const { ids, twins } = open([roads, zones, roads]);
  expect(twins).toEqual([true, false, true]);
  expect(ids).not.toContain(name);
});
test('the opacity of the groups is told apart from that of the layer', () => {
  const at = (opacity: number) => ({
    ...{ visible: true, opacity, minScale: 0, maxScale: 0, place: 0, filter: null, renderer: null },
    labels: { labelingInfo: null, labelsVisible: true },
  });
  const layer = { type: 'feature', id: 'a' } as unknown as AnyLayer;
  expect(factsOf(layer, 'a', at(0.5), [at(0.5), at(0.8)], null)).toMatchObject({ opacity: 0.2, above: 0.4 });
  expect(factsOf(layer, 'a', at(0.5), [], null)).toMatchObject({ opacity: 0.5, above: 1 });
});

test('a group draws nothing but its layers, which are judged one by one', () => {
  const sublayersOf = (layer: object) =>
    factsOf(
      { visible: true, opacity: 1, title: '', ...layer } as unknown as AnyLayer,
      'g',
      undefined,
      [],
      null,
    ).sublayers;
  expect(sublayersOf({ type: 'group', layers: [zones] })).toEqual([]);
  // Nobody can say what it draws.
  expect(sublayersOf({ type: 'group', layers: [] })).toBeNull();
  expect(sublayersOf({ type: 'group' })).toBeNull();
  expect(sublayersOf({ type: 'wms', layers: [zones] })).toBeNull();
});
