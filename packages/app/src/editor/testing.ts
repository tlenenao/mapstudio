import { type Block, type Definition, newDefinition, type SlotId } from '@mapstudio/core';

// Blocks for the tests of the editor.
export const textBlock = (id: string, slot: SlotId, order: number, words = `Texte ${id}`): Block => ({
  id,
  type: 'text',
  mode: 'locked',
  alt: null,
  group: null,
  role: 'body',
  text: [{ kind: 'body', align: 'left', runs: [{ text: words }] }],
  placement: { mode: 'grid', slot, order, span: null },
});
export const freeBlock = (id: string, x: number, y: number, z = 0): Block => ({
  id,
  type: 'shape',
  mode: 'locked',
  alt: null,
  group: null,
  shape: 'rectangle',
  paint: { kind: 'solid', color: '#1f5a96' },
  placement: {
    mode: 'free',
    slot: null,
    density: null,
    rect: { x, y, width: 40, height: 20 },
    rotation: 0,
    z,
  },
});
export const definitionOf = (...blocks: Block[]): Definition => ({
  ...newDefinition('page-1'),
  // The cells of the first grid are written in these tests.
  template: { ref: 'grid@1', density: 'auto' },
  pages: [{ id: 'page-1', grid: null, blocks }],
});
