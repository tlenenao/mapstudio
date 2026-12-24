import { type Block, GRID_TEMPLATE, layoutPage, pageOf, type Rect } from '@mapstudio/core';
import { describe, expect, it } from 'vitest';
import { dropTarget } from './gesture.ts';
import { definitionOf, freeBlock, textBlock } from './testing.ts';

const sized = (block: Block, cols: number, rows: number): Block =>
  block.placement.mode === 'grid'
    ? { ...block, placement: { ...block.placement, span: { cols, rows } } }
    : block;
// `main`: a and b side by side, b taller, then c alone. `side`: s. The other slots are empty.
const page = pageOf(
  definitionOf(
    sized(textBlock('a', 'main', 0), 4, 2),
    sized(textBlock('b', 'main', 1), 4, 4),
    sized(textBlock('c', 'main', 2), 8, 4),
    textBlock('s', 'side', 0),
    freeBlock('f', 0, 0),
  ),
);
const layout = layoutPage(page, GRID_TEMPLATE, 'a4-portrait', 'standard', () => 0);
const rect = (id: string) => layout.rects[id] as Rect;
const at = (id: string, x: number, y: number) => {
  const { slot, index } = dropTarget(page, layout, id, { x, y });
  return [slot, index];
};
const inside = (id: string, fx: number, fy: number) =>
  [rect(id).x + fx * rect(id).width, rect(id).y + fy * rect(id).height] as const;

describe('dropTarget', () => {
  it('finds the rank from the half of the block under the pointer', () => {
    expect(at('s', ...inside('a', 0.2, 0.5))).toEqual(['main', 0]);
    expect(at('s', ...inside('a', 0.8, 0.5))).toEqual(['main', 1]);
    expect(at('s', ...inside('b', 0.8, 0.9))).toEqual(['main', 2]);
    expect(at('s', ...inside('c', 0.8, 0.5))).toEqual(['main', 3]);
  });
  it('stays in its row under a block shorter than the row', () => {
    const [x] = inside('a', 0.2, 0);
    const [, y] = inside('b', 0, 0.9);
    expect(at('s', x, y)).toEqual(['main', 1]);
  });
  it('does not count the block itself', () => {
    expect(at('a', ...inside('a', 0.5, 0.5))).toEqual(['main', 0]);
    expect(at('a', ...inside('b', 0.8, 0.5))).toEqual(['main', 1]);
    expect(at('c', ...inside('c', 0.5, 0.5))).toEqual(['main', 2]);
  });
  it('takes the nearest slot, outside the page too', () => {
    expect(at('a', -500, -500)).toEqual(['banner', 0]);
    expect(at('a', 5000, 5000)).toEqual(['footer', 0]);
    expect(at('a', 209, rect('s').y + 1)).toEqual(['side', 1]);
  });
  it('marks the edge where the block arrives', () => {
    const mark = (id: string, x: number, y: number) => dropTarget(page, layout, id, { x, y }).marker;
    const { gutter } = layout.grid;
    const before = mark('s', ...inside('c', 0.2, 0.5));
    expect(before.x + before.width / 2).toBeCloseTo(rect('c').x - gutter / 2);
    expect(before).toMatchObject({ y: rect('c').y, height: rect('c').height });
    // At the end of a row: after b, not before c.
    const after = mark('s', ...inside('b', 0.9, 0.5));
    expect(after.x + after.width / 2).toBeCloseTo(rect('b').x + rect('b').width + gutter / 2);
    expect(after).toMatchObject({ y: rect('b').y, height: rect('b').height });
  });
  it('marks the whole slot when it is empty', () => {
    const { marker } = dropTarget(page, layout, 'a', { x: 100, y: 280 });
    expect(marker.width).toBeCloseTo(186);
  });
  it('ignores the blocks without a place', () => {
    const footer = pageOf(
      definitionOf(
        sized(textBlock('constructor', 'footer', 0), 12, 1),
        sized(textBlock('u', 'footer', 1), 12, 1),
        textBlock('m', 'main', 0),
      ),
    );
    const full = layoutPage(footer, GRID_TEMPLATE, 'a4-portrait', 'standard', () => 0);
    expect(full.unplaced).toEqual(['u']);
    expect(dropTarget(footer, full, 'm', { x: 200, y: 280 })).toMatchObject({ slot: 'footer', index: 1 });
  });
});
