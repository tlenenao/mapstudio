import { expect, test } from 'vitest';
import { type AnyLayer, nameLayers } from './facts.ts';

test('a layer that the web map does not name has the same name at each opening', () => {
  // As the SDK names them: the hour, then a count.
  const open = (hour: string) => {
    const layers = ['roads', `${hour}-layer-4`, '19b-layer-2', 7, 'roads_0'].map((id) => ({ id }));
    nameLayers(layers as unknown as AnyLayer[], [{ id: 'roads' }, {}, { id: '19b-layer-2' }, { id: 7 }]);
    return layers.map(({ id }) => id);
  };
  expect(open('19b5e0a1')).toEqual(['roads', 'layer-1', '19b-layer-2', '7', 'roads_0']);
  expect(open('19b5e0ff')).toEqual(open('19b5e0a1'));
});
