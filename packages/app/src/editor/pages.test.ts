import {
  type Block,
  commit,
  createHistory,
  type Definition,
  definitionSchema,
  MAX_PAGES,
  newMapBlock,
} from '@mapstudio/core';
import { describe, expect, it } from 'vitest';
import { emptyText } from '../blocks/data-blocks.ts';
import { addPage, duplicatePage, movePage, pageAfter, removePage } from './pages.ts';
import { definitionOf, textBlock } from './testing.ts';

const info = {
  ...{ id: 'c1', at: '2026-01-15T09:00:00.000Z', label: 'x' },
  author: { kind: 'person', name: '' },
} as const;
const run = (definition: Definition, recipe: (draft: Definition) => void) =>
  commit(createHistory(definition), info, recipe).history.definition;
const withPages = (...pages: Block[][]): Definition => ({
  ...definitionOf(),
  pages: pages.map((blocks, i) => ({ id: `p${i + 1}`, grid: null, blocks })),
});
const ids = ({ pages }: Definition) => pages.map(({ id }) => id);
const counter = () => {
  let count = 0;
  return () => `new-${++count}`;
};
const three = withPages([textBlock('a', 'main', 0)], [textBlock('b', 'main', 0)], []);

describe('the recipes of the pages', () => {
  it('add an empty page after another one, up to the limit', () => {
    const four = run(three, (draft) => addPage(draft, 0, 'n'));
    expect(ids(four)).toEqual(['p1', 'n', 'p2', 'p3']);
    expect(four.pages).toHaveLength(MAX_PAGES);
    expect(run(four, (draft) => addPage(draft, 0, 'm'))).toBe(four);
    expect(run(four, (draft) => duplicatePage(draft, 0, counter()))).toBe(four);
  });
  it('move a page, and leave the others as they are', () => {
    expect(ids(run(three, (draft) => movePage(draft, 0, 2)))).toEqual(['p2', 'p3', 'p1']);
    expect(ids(run(three, (draft) => movePage(draft, 2, 1)))).toEqual(['p1', 'p3', 'p2']);
    expect(run(three, (draft) => movePage(draft, 0, -1))).toBe(three);
    expect(run(three, (draft) => movePage(draft, 2, 3))).toBe(three);
    expect(run(three, (draft) => movePage(draft, 0, 2)).pages[2]).toEqual(three.pages[0]);
  });
  it('remove a page, never the last one', () => {
    expect(ids(run(three, (draft) => removePage(draft, 1)))).toEqual(['p1', 'p3']);
    const one = withPages([]);
    expect(run(one, (draft) => removePage(draft, 0))).toBe(one);
  });
  it('duplicate a page: new names, and the copy of a map follows the copy', () => {
    const place = { mode: 'grid', slot: 'main', order: 0, span: null } as const;
    const lead = newMapBlock('lead', place);
    const linked = {
      ...newMapBlock('linked', { ...place, order: 1 }),
      link: { block: 'lead', as: 'same' } as const,
    };
    const start = withPages([lead, linked, textBlock('t', 'main', 2)], []);
    const next = run(start, (draft) => duplicatePage(draft, 0, counter()));
    const [first, copy, last] = next.pages;
    expect(first).toBe(start.pages[0]);
    expect(last).toBe(start.pages[1]);
    expect(copy?.blocks.map(({ id }) => id)).not.toContain('lead');
    expect(copy?.blocks[1]).toMatchObject({ link: { ...linked.link, block: copy?.blocks[0]?.id } });
    expect(copy?.blocks[2]).toEqual({ ...textBlock('t', 'main', 2), id: copy?.blocks[2]?.id });
    expect(definitionSchema.safeParse(next).success).toBe(true);
  });
  it('do not copy the summary, of which there is one', () => {
    const start = withPages([emptyText('summary', 's'), emptyText('method', 'm')]);
    const next = run(start, (draft) => duplicatePage(draft, 0, counter()));
    expect(next.pages[1]?.blocks.map((block) => block.type === 'text' && block.role)).toEqual(['method']);
    expect(definitionSchema.safeParse(next).success).toBe(true);
  });
});

describe('pageAfter', () => {
  const change = (recipe: (draft: Definition) => void) => run(three, recipe);
  it('goes to a page that is new, or back again', () => {
    expect(
      pageAfter(
        three,
        change((draft) => addPage(draft, 1, 'n')),
        0,
        false,
      ),
    ).toBe(2);
    expect(
      pageAfter(
        change((draft) => removePage(draft, 2)),
        three,
        0,
        true,
      ),
    ).toBe(2);
  });
  it('follows the page shown', () => {
    expect(
      pageAfter(
        three,
        change((draft) => movePage(draft, 0, 2)),
        0,
        false,
      ),
    ).toBe(2);
    expect(
      pageAfter(
        three,
        change((draft) => movePage(draft, 0, 2)),
        1,
        false,
      ),
    ).toBe(0);
    expect(
      pageAfter(
        three,
        change((draft) => removePage(draft, 0)),
        1,
        false,
      ),
    ).toBe(0);
  });
  it('takes the next one of a page removed, or the last one', () => {
    expect(
      pageAfter(
        three,
        change((draft) => removePage(draft, 1)),
        1,
        false,
      ),
    ).toBe(1);
    expect(
      pageAfter(
        three,
        change((draft) => removePage(draft, 2)),
        2,
        false,
      ),
    ).toBe(1);
  });
  it('goes to the page that an undo changes, and stays for what is of no page', () => {
    const typed = change((draft) => {
      draft.pages[0]?.blocks.pop();
    });
    expect(pageAfter(typed, three, 2, true)).toBe(0);
    // The change of somewhere else does not call back.
    expect(pageAfter(three, typed, 2, false)).toBe(2);
    const squared = change((draft) => {
      draft.parameters.format = 'square';
    });
    expect(pageAfter(squared, three, 2, true)).toBe(2);
  });
});
