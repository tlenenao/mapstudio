import type { AppSettings, Indicator } from '@mapstudio/core';
import { LOCATED, SETTINGS } from '@mapstudio/data/testing';
import { expect, test } from 'vitest';
import { checkWebmap, isProtected } from './webmap.ts';

const LAYER = LOCATED.source.layerUrl;
const SERVICE = LAYER.replace(/\/\d+$/, '');
const OTHER = 'https://portal.example/server/rest/services/Roads/FeatureServer/3';
const hiding = (changes: Partial<Indicator> = {}): AppSettings => ({
  ...SETTINGS,
  indicators: [{ ...LOCATED, disclosureThreshold: 5, ...changes }],
});
const mapOf = (layer: object, baseMapLayers: object[] = []) => ({
  operationalLayers: [{ id: 'a', layerType: 'ArcGISFeatureLayer', ...layer }],
  baseMap: { baseMapLayers },
});
const signal = new AbortController().signal;

test('a map with a protected layer is refused, wherever the layer is', () => {
  for (const data of [
    mapOf({ url: LAYER }),
    mapOf({ url: `${LAYER}/` }),
    mapOf({ url: SERVICE.replace('FeatureServer', 'MapServer'), layerType: 'ArcGISMapServiceLayer' }),
    mapOf({ url: `${SERVICE.replace('FeatureServer', 'MapServer')}/0`, layerType: 'ArcGISMapServiceLayer' }),
    mapOf({ layerType: 'GroupLayer', layers: [{ layerType: 'GroupLayer', layers: [{ url: LAYER }] }] }),
    mapOf({ url: OTHER }, [{ layerType: 'ArcGISFeatureLayer', url: LAYER }]),
    // Nobody can say what it draws.
    mapOf({ itemId: 'c'.repeat(32), type: 'Feature Collection' }),
  ])
    expect(isProtected(data, hiding()), JSON.stringify(data)).toBe(true);
});
test('any other map is not', () => {
  const tiles = { layerType: 'VectorTileLayer', styleUrl: `${SERVICE}/resources/styles/root.json` };
  expect(isProtected(mapOf({ url: OTHER }, [tiles]), hiding())).toBe(false);
  expect(isProtected(mapOf({ url: OTHER, popupInfo: { mediaInfos: [{ url: LAYER }] } }), hiding())).toBe(
    false,
  );
  expect(isProtected(mapOf({ url: LAYER }), hiding({ disclosureThreshold: null }))).toBe(false);
});
test('a map gives its title, and one that is not read, or not a map, is refused', async () => {
  const client = (type: string, data: object) => ({
    item: async () => ({ title: 'Zones', type }),
    itemData: async () => data as Record<string, unknown>,
  });
  const ask = (one: Parameters<typeof checkWebmap>[0]) => checkWebmap(one, 'a'.repeat(32), hiding(), signal);
  expect(await ask(client('Web Map', mapOf({ url: OTHER })))).toEqual({ title: 'Zones' });
  expect(await ask(client('Web Map', mapOf({ url: LAYER })))).toEqual({ refused: 'protected' });
  expect(await ask(client('Web Scene', mapOf({ url: OTHER })))).toEqual({ refused: 'unread' });
  const silent = { ...client('Web Map', {}), itemData: () => Promise.reject(new Error('x')) };
  expect(await ask(silent)).toEqual({ refused: 'unread' });
});
