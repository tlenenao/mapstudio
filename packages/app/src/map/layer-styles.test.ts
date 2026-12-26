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
import { changeLayer, createStyles, settingOf } from './layer-styles.ts';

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

test('a setting never moves its layer over those above it', () => {
  const map = block();
  changeLayer(map, FACTS, '1', (setting) => {
    setting.opacity = 0.5;
  });
  expect(keys(map)).toEqual(['1', 'group', '3']);
  expect(map.layers.slice(1)).toEqual([neutralLayer('group', null), neutralLayer('3', `${SERVICE}/3`)]);
  changeLayer(map, FACTS, '0', () => {});
  expect(keys(map)).toEqual(['0', '1', 'group', '3']);
  expect(map.layers[1]?.opacity).toBe(0.5);
  // The order of the author stays.
  map.layers.reverse();
  changeLayer(map, FACTS, '3', () => {});
  expect(keys(map)).toEqual(['3', 'group', '1', '0']);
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
  const pages = [{ id: 'page', blocks: [block()] }];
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
