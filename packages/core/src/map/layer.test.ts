import { expect, test } from 'vitest';
import { isShown, type LayerFacts } from './layer.ts';

const layer = (key: string, changes: Partial<LayerFacts> = {}): LayerFacts => ({
  ...{ key, url: null, title: key, geometry: null, fields: [], nameField: null, sublayers: null },
  ...{ problem: null, ...changes },
});

test('a layer is shown with all its groups, or not at all', () => {
  const all = [
    layer('outer', { visible: false, isOn: false }),
    layer('inner', { group: 'outer', visible: false, isOn: true }),
    layer('leaf', { group: 'inner', visible: false, isOn: true }),
    layer('alone'),
    layer('off', { visible: false }),
  ];
  const shownWith = (chosen: Record<string, boolean | null>) =>
    all
      .filter((one) =>
        isShown(one, all, ({ key }) => (key in chosen ? { visible: chosen[key] ?? null } : null)),
      )
      .map(({ key }) => key);
  expect(shownWith({})).toEqual(['alone']);
  // The web map only hid the group.
  expect(shownWith({ outer: true })).toEqual(['outer', 'inner', 'leaf', 'alone']);
  expect(shownWith({ outer: true, inner: false, alone: null })).toEqual(['outer', 'alone']);
  expect(shownWith({ leaf: true, alone: false, off: true })).toEqual(['off']);
});
