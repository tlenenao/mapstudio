import {
  type BlockOf,
  type LayerFacts,
  neutralLayer,
  neutralSpec,
  newDefinition,
  newMapBlock,
  type Renderer,
} from '@mapstudio/core';
import { expect, test, vi } from 'vitest';
import { blockOf } from '../editor/announce.ts';
import { createEditorStore } from '../editor/store.ts';
import { changeLayer, createStyles, layersNow, moveLayer, settingOf } from './layer-styles.ts';

const SERVICE = 'https://portal.example/server/rest/services/A/FeatureServer';
const layer = (key: string, url: string | null = `${SERVICE}/${key}`): LayerFacts => ({
  ...{ key, url, title: key, geometry: 'polygon', fields: [], nameField: null, problem: null },
  sublayers: url === null ? null : [],
});
const FACTS = [layer('0'), layer('1'), layer('group', null), layer('3')];
const block = () => newMapBlock('map', { mode: 'grid', slot: 'main', order: 0, span: null });
const renderer: Renderer = {
  type: 'simple',
  symbol: { type: 'esriSFS', style: 'esriSFSSolid', color: [1, 2, 3, 255] },
};
const style = { from: null, spec: neutralSpec('single'), renderer, edited: false };
const keys = ({ layers }: BlockOf<'map'>) => layers.map(({ key }) => key);

test('a setting never moves its layer over those above it, which get none', () => {
  const map = block();
  changeLayer(map, FACTS, '1', (setting) => {
    setting.opacity = 0.5;
  });
  expect(map.layers).toEqual([{ ...neutralLayer('1', `${SERVICE}/1`), opacity: 0.5 }]);
  expect(names(layersNow(FACTS, map))).toEqual(['0', '1', 'group', '3']);
  changeLayer(map, FACTS, '3', () => {});
  changeLayer(map, FACTS, '0', () => {});
  expect(keys(map)).toEqual(['0', '1', '3']);
  expect(map.layers[1]?.opacity).toBe(0.5);
  // The order of the author stays.
  map.layers.reverse();
  changeLayer(map, FACTS, '3', () => {});
  expect(keys(map)).toEqual(['3', '1', '0']);
  const now = layersNow(FACTS, map);
  expect(names(now)).toEqual(['3', '1', 'group', '0']);
  // A new setting keeps every layer where it is.
  changeLayer(map, now, 'group', () => {});
  expect(names(layersNow(FACTS, map))).toEqual(['3', '1', 'group', '0']);
});
test('a layer that is moved writes nothing for those that it does not pass', () => {
  const map = block();
  moveLayer(map, FACTS, '0', 1);
  expect(keys(map)).toEqual(['1', '0']);
  expect(names(layersNow(FACTS, map))).toEqual(['1', '0', 'group', '3']);
});
test('a setting made for another address is not the one of this layer', () => {
  const map = block();
  map.layers = [{ ...neutralLayer('1', `${SERVICE}/9`), style }];
  expect(settingOf(map, FACTS[1] as LayerFacts)).toBeNull();
  changeLayer(map, FACTS, '1', () => {});
  expect(map.layers).toEqual([neutralLayer('1', `${SERVICE}/1`)]);
});
test('each choice is one step, an undo is told, and a redo or a choice is not', () => {
  const definition = newDefinition('page');
  const pages = [{ id: 'page', grid: null, blocks: [block()] }];
  let id = 0;
  const store = createEditorStore(
    { ...definition, pages },
    {
      now: () => '2026-01-01T00:00:00.000Z',
      newId: () => `${id++}`,
      author: { kind: 'user' } as never,
      onChange: () => {},
    },
  );
  const styles = createStyles(store, () => FACTS);
  const undone = vi.fn();
  const stop = styles.onUndo(undone);
  styles.set('map', '3', style, 'choice');
  styles.set('map', '3', { ...style, spec: { ...style.spec, opacity: 0.5 } }, 'choice');
  expect(store.getState().history.past).toHaveLength(2);
  expect(undone).not.toHaveBeenCalled();
  store.getState().undo();
  expect(undone).toHaveBeenCalledOnce();
  expect(styles.get('map', '3')).toEqual(style);
  store.getState().redo();
  expect(undone).toHaveBeenCalledOnce();
  stop();
  store.getState().undo();
  expect(undone).toHaveBeenCalledOnce();
  expect(styles.get('gone', '3')).toBeNull();
  expect(blockOf(store.getState().history.definition, 'map')?.type).toBe('map');
});

const at = (key: string, changes: Partial<LayerFacts> = {}) => ({ ...layer(key), ...changes });
const names = (facts: readonly LayerFacts[]) => facts.map(({ key }) => key);

test('a layer moves among those of its group, and only its map says where it is', () => {
  const facts = [
    at('a'),
    layer('group', null),
    at('in-1', { group: 'group' }),
    at('in-2', { group: 'group' }),
    at('b'),
  ];
  const map = block();
  moveLayer(map, facts, 'a', 1);
  expect(names(layersNow(facts, map))).toEqual(['group', 'in-1', 'in-2', 'a', 'b']);
  moveLayer(map, layersNow(facts, map), 'in-2', 0);
  expect(names(layersNow(facts, map))).toEqual(['group', 'in-2', 'in-1', 'a', 'b']);
  moveLayer(map, layersNow(facts, map), 'b', 0);
  expect(names(layersNow(facts, map))).toEqual(['b', 'group', 'in-2', 'in-1', 'a']);
  const before = structuredClone(map.layers);
  for (const to of [-1, 3, 0]) moveLayer(map, layersNow(facts, map), 'b', to);
  moveLayer(map, facts, 'nowhere', 0);
  expect(map.layers).toEqual(before);
  const other = block();
  moveLayer(other, facts, 'b', 1);
  expect(keys(other)).toEqual(['b', 'group']);
});

test('a layer just added is there before the map draws it, and one just removed is not', () => {
  const map = block();
  map.layers.push({ ...neutralLayer('new', `${SERVICE}/7`), added: true });
  const facts = [at('a'), at('gone', { added: true })];
  expect(layersNow(facts, map)).toMatchObject([{ key: 'a' }, { key: 'new', title: 'A 7', added: true }]);
  // As soon as the map knows it, what it says counts.
  const known = [...facts, at('new', { url: `${SERVICE}/7`, title: 'Seven', added: true })];
  expect(layersNow(known, map).map(({ title }) => title)).toEqual(['a', 'Seven']);
});
