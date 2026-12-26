import { type BlockOf, neutralLayer, newDefinition, pageOf, parseDefinition } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { createEditorStore } from '../editor/store.ts';
import { mapBlock, pickMap } from './block.ts';

const [ONE, TWO] = ['1'.repeat(32), '2'.repeat(32)];
const URL = 'https://maps.example/rest/services/Zones/FeatureServer/0';

/** The map of a page, once another web map was picked for it. */
function picked(webmap: string | null, to: string | null, changes: Partial<BlockOf<'map'>> = {}) {
  const block = { ...mapBlock('m', webmap, 'Zones'), ...changes } as BlockOf<'map'>;
  const store = createEditorStore(
    parseDefinition({ ...newDefinition('p'), pages: [{ id: 'p', grid: null, blocks: [block] }] }),
    {
      ...{ now: () => '2026-01-15T09:00:00.000Z', newId: () => 'change', onChange: () => {} },
      author: { kind: 'person', name: 'Amber' },
    },
  );
  pickMap(store, 'm', to, 'Rondes');
  return pageOf(store.getState().history.definition).blocks[0] as BlockOf<'map'>;
}

test('a web map comes with its own background, a blank map with that of the organisation', () => {
  expect(mapBlock('m', ONE, 'Zones')).toMatchObject({ basemap: { source: { from: 'web-map' } } });
  expect(mapBlock('m', null, 'Zones')).toMatchObject({ basemap: { source: { from: 'default' } } });
  expect(picked(null, ONE).basemap.source).toEqual({ from: 'web-map' });
  expect(picked(ONE, null).basemap.source).toEqual({ from: 'default' });
});
test('another web map takes away what was said of the layers of the first one, and nothing else', () => {
  const added = { ...neutralLayer('added', URL), added: true };
  const kept = {
    basemap: { source: { from: 'none' as const }, opacity: 0.5, grey: true },
    decor: { legend: 'right' as const, scaleBar: false, north: true, locator: true },
    rotation: 20,
  };
  const extent = { x: 1, y: 2, wkid: 3857, scale: 1000 };
  const layers = [neutralLayer('zones', URL), added];
  expect(picked(ONE, TWO, { ...kept, extent, layers })).toEqual({
    ...mapBlock('m', TWO, 'Rondes'),
    ...{ ...kept, layers: [added] },
  });
});
