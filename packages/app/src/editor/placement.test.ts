import {
  type Block,
  blocksOfSlot,
  commit,
  createHistory,
  type Definition,
  formatIdSchema,
  GRID_TEMPLATE,
  layoutPage,
  newMapBlock,
  pageOf,
  type SlotId,
  slotIdSchema,
  TEMPLATES,
} from '@mapstudio/core';
import { describe, expect, it, vi } from 'vitest';
import {
  clampSpan,
  insertBlock,
  moveBlock,
  moveFreeBlock,
  reducedOf,
  removeBlocks,
  resizeBlock,
  roomFor,
  stepBlock,
} from './placement.ts';
import { definitionOf, freeBlock, textBlock } from './testing.ts';

vi.mock('@mapstudio/core', { spy: true });
const info = {
  id: 'c1',
  at: '2026-01-15T09:00:00.000Z',
  author: { kind: 'person', name: '' },
  label: 'x',
} as const;
const run = (definition: Definition, recipe: (draft: Definition) => void) => {
  const { history, emitted } = commit(createHistory(definition), info, recipe);
  return { next: history.definition, patches: emitted?.patches ?? [] };
};
const ids = (definition: Definition, slot: SlotId) =>
  blocksOfSlot(pageOf(definition), slot).map(({ id }) => id);
const orders = (definition: Definition, slot: SlotId) =>
  blocksOfSlot(pageOf(definition), slot).map(({ placement }) => placement.order);
const blockOf = (definition: Definition, id: string) =>
  pageOf(definition).blocks.find((block) => block.id === id) as Block;
const sized = (block: Block, cols: number, rows: number): Block =>
  block.placement.mode === 'grid'
    ? { ...block, placement: { ...block.placement, span: { cols, rows } } }
    : block;

const page = definitionOf(
  textBlock('a', 'main', 0),
  textBlock('b', 'main', 1),
  textBlock('c', 'main', 2),
  textBlock('s', 'side', 0),
  textBlock('t', 'side', 1),
  freeBlock('f', 10, 20),
);

describe('moveBlock', () => {
  it('moves a block before another and renumbers the slot', () => {
    const { next, patches } = run(page, (draft) => moveBlock(draft, 'c', 'main', 0));
    expect(ids(next, 'main')).toEqual(['c', 'a', 'b']);
    expect(orders(next, 'main')).toEqual([0, 1, 2]);
    expect(patches).toHaveLength(3);
  });
  it('writes only the ranks that change', () => {
    const { next, patches } = run(page, (draft) => moveBlock(draft, 'c', 'main', 1));
    expect(ids(next, 'main')).toEqual(['a', 'c', 'b']);
    expect(patches.map(({ path }) => path).sort()).toEqual([
      '/pages/0/blocks/1/placement/order',
      '/pages/0/blocks/2/placement/order',
    ]);
  });
  it('inserts at the wanted rank of another slot', () => {
    const { next } = run(page, (draft) => moveBlock(draft, 'a', 'side', 1));
    expect(ids(next, 'side')).toEqual(['s', 'a', 't']);
    expect(ids(next, 'main')).toEqual(['b', 'c']);
  });
  it('closes the gap that it leaves: the path of a block does not show in the page', () => {
    const direct = run(page, (draft) => moveBlock(draft, 'b', 'side', 0)).next;
    const stepped = run(page, (draft) => {
      stepBlock(draft, 'b', 1);
      stepBlock(draft, 'b', 1);
    }).next;
    expect(orders(direct, 'main')).toEqual([0, 1]);
    expect(stepped).toEqual(direct);
  });
  it.each([
    ['a rank too high', 99, ['b', 'c', 'a']],
    ['a negative rank', -1, ['a', 'b', 'c']],
  ])('accepts %s', (_, index, expected) => {
    expect(ids(run(page, (draft) => moveBlock(draft, 'a', 'main', index)).next, 'main')).toEqual(expected);
  });
  it('writes nothing when the block keeps its place, even among equal ranks', () => {
    const equal = definitionOf(
      textBlock('a', 'main', 0),
      textBlock('b', 'main', 0),
      textBlock('c', 'main', 0),
    );
    expect(run(equal, (draft) => moveBlock(draft, 'b', 'main', 1)).patches).toEqual([]);
  });
  it('leaves an unknown block and a free block alone', () => {
    for (const id of ['constructor', 'f'])
      expect(run(page, (draft) => moveBlock(draft, id, 'side', 0)).patches).toEqual([]);
  });
});

describe('stepBlock', () => {
  const step = (id: string, by: 1 | -1) => run(page, (draft) => stepBlock(draft, id, by)).next;
  it('goes to the rank before or after', () => {
    expect(ids(step('b', -1), 'main')).toEqual(['b', 'a', 'c']);
    expect(ids(step('b', 1), 'main')).toEqual(['a', 'c', 'b']);
  });
  it('then to the start of the next slot, or the end of the one before', () => {
    expect(ids(step('c', 1), 'side')).toEqual(['c', 's', 't']);
    expect(ids(step('s', -1), 'main')).toEqual(['a', 'b', 'c', 's']);
    expect(ids(step('a', -1), 'hero')).toEqual(['a']);
  });
  it('follows the page: the figures of a place are over its chart', () => {
    const start = definitionOf(
      textBlock('k', 'hero', 0),
      textBlock('a', 'main', 0),
      textBlock('s', 'side', 0),
    );
    start.template.ref = 'portrait@1';
    const slotAfter = (id: string, by: 1 | -1) =>
      blockOf(run(start, (draft) => stepBlock(draft, id, by)).next, id).placement;
    expect(slotAfter('k', 1)).toMatchObject({ slot: 'side' });
    expect(slotAfter('a', -1)).toMatchObject({ slot: 'side' });
  });
  it('goes through every slot once in each direction, whatever the empty ones', () => {
    for (const template of [GRID_TEMPLATE, ...TEMPLATES])
      for (const format of formatIdSchema.options) {
        const order = template.order(format);
        // Alone, or with a block in every other slot.
        for (const others of [[], slotIdSchema.options])
          for (const from of slotIdSchema.options)
            for (const by of [1, -1] as const) {
              const draft = definitionOf(
                textBlock('a', from, 0),
                ...others.filter((slot) => slot !== from).map((slot) => textBlock(slot, slot, 0)),
              );
              draft.template.ref = template.ref;
              draft.parameters.format = format;
              const seen: SlotId[] = [from];
              // At most two steps in each slot.
              for (let i = 0; i < 12; i++) {
                stepBlock(draft, 'a', by);
                const { placement } = blockOf(draft, 'a');
                if (placement.mode === 'grid' && placement.slot !== seen.at(-1)) seen.push(placement.slot);
              }
              const way = by > 0 ? order : order.toReversed();
              expect(seen, `${template.ref}, ${format}, ${from}, ${by}`).toEqual(
                way.slice(way.indexOf(from)),
              );
            }
      }
  });
  it('stops at both ends of the page', () => {
    const ends = definitionOf(textBlock('a', 'banner', 0), textBlock('z', 'footer', 0));
    expect(run(ends, (draft) => stepBlock(draft, 'a', -1)).patches).toEqual([]);
    expect(run(ends, (draft) => stepBlock(draft, 'z', 1)).patches).toEqual([]);
  });
});

describe('resizeBlock', () => {
  it.each([
    ['footer', 40, 1, 12, 1],
    ['main', 5, 3, 5, 3],
    // Wider than the slot would change nothing on the page, and be told as a reduced size.
    ['main', 12, 99, 8, 10],
    ['side', 0, -3, 1, 1],
  ] as const)('in %s, %i x %i gives %i x %i', (slot, cols, rows, ...expected) => {
    const { next } = run(definitionOf(textBlock('a', slot, 0)), (draft) =>
      resizeBlock(draft, 'a', { cols, rows }),
    );
    expect(blockOf(next, 'a').placement).toMatchObject({ span: { cols: expected[0], rows: expected[1] } });
  });
  it('goes to the edges of the slots of its template, and of the place that the empty ones left', () => {
    const inTemplate = (ref: string, ...blocks: Block[]) => {
      const definition = definitionOf(...blocks);
      return { ...definition, template: { ...definition.template, ref } };
    };
    const largest = (definition: Definition) => {
      const { next } = run(definition, (draft) => resizeBlock(draft, 'a', { cols: 99, rows: 99 }));
      const { placement } = blockOf(next, 'a');
      return placement.mode === 'grid' && placement.span;
    };
    const [a, side] = [textBlock('a', 'main', 0), textBlock('s', 'side', 0)];
    expect(largest(inTemplate('comparison@1', a, side))).toEqual({ cols: 8, rows: 16 });
    expect(largest(inTemplate('comparison@1', a))).toEqual({ cols: 12, rows: 16 });
    // One that is gone is the grid.
    expect(largest(inTemplate('gone@1', a))).toEqual({ cols: 8, rows: 10 });
  });
  it('writes nothing for the same size, a free block or an unknown one', () => {
    const start = definitionOf(sized(textBlock('a', 'main', 0), 4, 2), freeBlock('f', 0, 0));
    for (const id of ['a', 'f', 'constructor'])
      expect(run(start, (draft) => resizeBlock(draft, id, { cols: 4, rows: 2 })).patches).toEqual([]);
  });
});

describe('moveFreeBlock', () => {
  const at = (x: number, y: number) =>
    blockOf(run(page, (draft) => moveFreeBlock(draft, 'f', x, y)).next, 'f').placement;
  it('moves to a position, to the micrometre', () => {
    expect(at(33.123456, 44)).toMatchObject({ rect: { x: 33.123, y: 44, width: 40, height: 20 } });
  });
  it('keeps the centre of the block on the page', () => {
    expect(at(9999, 9999)).toMatchObject({ rect: { x: 190, y: 287 } });
    expect(at(-9999, -9999)).toMatchObject({ rect: { x: -20, y: -10 } });
  });
  it('leaves a block of the grid alone', () => {
    expect(run(page, (draft) => moveFreeBlock(draft, 'a', 1, 1)).patches).toEqual([]);
  });
});

describe('insertBlock and removeBlocks', () => {
  it('inserts at the rank of the block, and shifts the others', () => {
    const { next } = run(page, (draft) => insertBlock(draft, textBlock('n', 'main', 1)));
    expect(ids(next, 'main')).toEqual(['a', 'n', 'b', 'c']);
    expect(orders(next, 'main')).toEqual([0, 1, 2, 3]);
  });
  it('inserts at the end with the highest rank, and a free block as it is', () => {
    const { next } = run(page, (draft) => {
      insertBlock(draft, textBlock('n', 'main', 999));
      insertBlock(draft, freeBlock('g', 1, 2));
    });
    expect(ids(next, 'main')).toEqual(['a', 'b', 'c', 'n']);
    expect(blockOf(next, 'g')).toEqual(freeBlock('g', 1, 2));
  });
  it('refuses a block already there', () => {
    expect(() => run(page, (draft) => insertBlock(draft, textBlock('a', 'main', 0)))).toThrow('invalid');
  });
  it('removes several blocks', () => {
    const { next } = run(page, (draft) => removeBlocks(draft, ['a', 'f', 'constructor']));
    expect(pageOf(next).blocks.map(({ id }) => id)).toEqual(['b', 'c', 's', 't']);
  });
  it('removes a map that others are linked to: they stay, without their link', () => {
    const map = (id: string) => newMapBlock(id, { mode: 'grid', slot: 'main', order: 0, span: null });
    const linked = { ...map('b'), link: { block: 'a', as: 'same' as const } };
    const { next } = run(definitionOf(map('a'), linked), (draft) => removeBlocks(draft, ['a']));
    expect(pageOf(next).blocks).toEqual([map('b')]);
  });
  it('leaves to a linked map what it showed: the extent of the one removed, not that of an inset', () => {
    const at = (x: number) => ({ x, y: 0, wkid: 3857, scale: 60_000 });
    const map = (id: string, x: number) => ({
      ...newMapBlock(id, { mode: 'grid', slot: 'main', order: 0, span: null }),
      extent: at(x),
    });
    const page = definitionOf(
      map('a', 1),
      { ...map('b', 2), link: { block: 'a', as: 'same' } },
      { ...map('c', 3), link: { block: 'a', as: 'inset' } },
    );
    const { next } = run(page, (draft) => removeBlocks(draft, ['a']));
    expect(pageOf(next).blocks).toEqual([map('b', 1), map('c', 3)]);
    const second = { ...page, pages: [{ id: 'page-0', grid: null, blocks: [] }, ...page.pages] };
    const { next: other } = run(second, (draft) => removeBlocks(draft, ['a']));
    expect(pageOf(other, 1).blocks).toEqual([map('b', 1), map('c', 3)]);
  });
});

describe('roomFor', () => {
  const full = (id: string, slot: SlotId, order: number) => sized(textBlock(id, slot, order), 12, 1);
  it('gives the first slot that takes the block and loses no other', () => {
    const page = definitionOf(full('a', 'footer', 0), full('lost', 'footer', 1));
    expect(roomFor(page)(blockOf(page, 'lost'))).toBe('main');
  });
  it('gives nothing when every slot is full', () => {
    const rows = { banner: 2, hero: 3, main: 10, side: 10, footer: 2 };
    const page = definitionOf(
      ...Object.entries(rows).flatMap(([slot, count]) =>
        Array.from({ length: count }, (_, i) => full(`${slot}-${i}`, slot as SlotId, i)),
      ),
    );
    expect(roomFor(page)(blockOf(page, 'footer-1'))).toBeNull();
  });
});

it('answers for many blocks without computing the page for each', () => {
  const full = (_: unknown, i: number) => sized(textBlock(`t${i}`, 'footer', i), 12, 1);
  const crowded = definitionOf(...Array.from({ length: 200 }, full));
  vi.mocked(layoutPage).mockClear();
  const roomOf = roomFor(crowded);
  for (const block of pageOf(crowded).blocks.slice(1)) expect(roomOf(block)).toBe('main');
  expect(vi.mocked(layoutPage).mock.calls.length).toBeLessThan(10);
});

describe('reducedOf', () => {
  const layoutOf = (definition: Definition) =>
    layoutPage(pageOf(definition), GRID_TEMPLATE, 'a4-portrait', 'standard', () => 0);
  it('names the blocks that did not get the size asked for', () => {
    const crowded = definitionOf(
      sized(textBlock('constructor', 'main', 0), 8, 8),
      sized(textBlock('b', 'main', 1), 8, 8),
      sized(textBlock('wide', 'side', 0), 12, 2),
      sized(textBlock('fine', 'footer', 0), 3, 1),
      textBlock('auto', 'hero', 0),
      freeBlock('f', 0, 0),
    );
    expect(reducedOf(pageOf(crowded), layoutOf(crowded))).toEqual([
      { id: 'constructor', wanted: { cols: 8, rows: 8 }, obtained: { cols: 8, rows: 5 } },
      { id: 'b', wanted: { cols: 8, rows: 8 }, obtained: { cols: 8, rows: 5 } },
      { id: 'wide', wanted: { cols: 12, rows: 2 }, obtained: { cols: 4, rows: 2 } },
    ]);
  });
  it('leaves out a block without a place: it has its own problem', () => {
    const full = definitionOf(
      sized(textBlock('a', 'footer', 0), 12, 1),
      sized(textBlock('b', 'footer', 1), 12, 1),
    );
    expect(layoutOf(full).unplaced).toEqual(['b']);
    expect(reducedOf(pageOf(full), layoutOf(full))).toEqual([]);
  });
});

it('a size is in whole rows, even where a slot ends within one', () => {
  const definition = definitionOf(textBlock('a', 'hero', 0), textBlock('b', 'side', 0));
  definition.template.ref = 'change@1';
  definition.parameters.format = 'banner';
  expect(clampSpan(definition, 'hero', { cols: 12, rows: 9 }).rows).toBe(1);
});

describe('on another page than the first one', () => {
  const two: Definition = {
    ...page,
    pages: [
      { id: 'p1', grid: null, blocks: [textBlock('a', 'main', 0), textBlock('b', 'main', 1)] },
      { id: 'p2', grid: null, blocks: [textBlock('c', 'main', 0), textBlock('d', 'main', 1)] },
    ],
  };
  const orderOn = ({ pages }: Definition, rank: number) =>
    blocksOfSlot(pages[rank] as Definition['pages'][number], 'main').map(({ id }) => id);
  it.each<[string, (draft: Definition) => void, string[]]>([
    ['moves', (draft) => moveBlock(draft, 'd', 'main', 0), ['d', 'c']],
    ['steps', (draft) => stepBlock(draft, 'c', 1), ['d', 'c']],
    ['removes', (draft) => removeBlocks(draft, ['c']), ['d']],
    ['inserts', (draft) => insertBlock(draft, textBlock('e', 'main', 1), 1), ['c', 'e', 'd']],
  ])('%s a block there, and leaves the first one as it is', (_, recipe, expected) => {
    const { next } = run(two, recipe);
    expect(orderOn(next, 1)).toEqual(expected);
    expect(next.pages[0]).toBe(two.pages[0]);
  });
});
