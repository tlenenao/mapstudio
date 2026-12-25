import { blockSchema, DEFAULT_THEME, newDefinition, pageOf } from '@mapstudio/core';
import { REPAIRS } from '@mapstudio/data/testing';
import { describe, expect, it } from 'vitest';
import { definitionOf, freeBlock, textBlock } from '../editor/testing.ts';
import { ICON_IDS } from '../icons/icons.ts';
import { dataBlock } from './data-blocks.ts';
import {
  addressOf,
  filling,
  firstIcon,
  insertObject,
  moved,
  type ObjectKind,
  objectBlock,
  paintColors,
  resized,
  zoomed,
} from './objects.ts';

const context = { icon: 'house', url: 'https://atelier.example/bilan' };
const WHOLE = { x: 0, y: 0, width: 1, height: 1 };

describe('a new object', () => {
  it.each<ObjectKind>(['pictogram', 'image', 'shape', 'qr'])('a %s is valid as it is', (kind) => {
    const draft = newDefinition('page-1');
    insertObject(draft, objectBlock(kind, 'new', context));
    const [block] = pageOf(draft).blocks;
    expect(blockSchema.safeParse(block).success).toBe(true);
    expect(block).toMatchObject({ id: 'new', type: kind, alt: null });
  });
  it('asks what an image shows, and nothing about an ornament', () => {
    expect(objectBlock('image', 'a', context)).toMatchObject({ mode: 'locked', asset: null, crop: WHOLE });
    expect(objectBlock('pictogram', 'a', context)).toMatchObject({ mode: 'auto', icon: 'house' });
  });
  it('a shape is painted before the other blocks of its slot, the others come after them', () => {
    const order = (kind: ObjectKind) => {
      const draft = definitionOf(textBlock('t1', 'main', 0), textBlock('t2', 'main', 1));
      const block = objectBlock(kind, 'new', context);
      insertObject(draft, { ...block, placement: { mode: 'grid', slot: 'main', order: 0, span: null } });
      return pageOf(draft)
        .blocks.toSorted(
          (a, b) => (a.placement as { order: number }).order - (b.placement as { order: number }).order,
        )
        .map(({ id }) => id);
    };
    expect(order('shape')).toEqual(['new', 't1', 't2']);
    expect(order('image')).toEqual(['t1', 't2', 'new']);
    expect(freeBlock('f', 0, 0).placement.mode).toBe('free');
  });
});
describe('the address of a QR code', () => {
  it.each([
    ['https://atelier.example/bilan', 'https://atelier.example/bilan'],
    ['  http://atelier.example/a b ', null],
    ['  https://atelier.example/a ', 'https://atelier.example/a'],
    ['atelier.example/bilan', 'https://atelier.example/bilan'],
    ['javascript:alert(1)', null],
    ['JavaScript:alert(1)', null],
    ['data:text/html,<script>1</script>', null],
    ['file:///etc/hosts', null],
    ['mailto:amber@atelier.example', null],
    ['https://amber:secret@atelier.example/', null],
    ['', null],
    [`https://atelier.example/${'a'.repeat(600)}`, null],
    // Few characters, but too many bytes.
    [`https://atelier.example/${'é'.repeat(450)}`, null],
  ])('%s gives %s', (typed, address) => {
    expect(addressOf(typed)).toBe(address);
  });
});
describe('a crop', () => {
  it('stays inside the image', () => {
    const half = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
    expect(moved(half, 0.1, -0.1)).toEqual({ x: 0.35, y: 0.15, width: 0.5, height: 0.5 });
    expect(moved(half, 1, -1)).toEqual({ x: 0.5, y: 0, width: 0.5, height: 0.5 });
    expect(resized(half, 0.1, 9)).toEqual({ x: 0.25, y: 0.25, width: 0.6, height: 0.75 });
    expect(resized(half, -9, 0).width).toBe(0.02);
    expect(zoomed(WHOLE, 0.5)).toEqual(half);
    expect(zoomed(half, 2)).toEqual(WHOLE);
    expect(zoomed(half, 9)).toEqual(WHOLE);
    for (const crop of [moved(half, 1 / 3, 1 / 7), zoomed(half, 1.234), resized(half, 0.333, 0.777)])
      expect(blockSchema.safeParse({ ...objectBlock('image', 'a', context), crop }).success).toBe(true);
  });
  it('can take the proportions of the frame, around its middle', () => {
    expect(filling({ width: 400, height: 200 }, { width: 100, height: 100 }, WHOLE)).toEqual({
      ...{ x: 0.25, y: 0, width: 0.5, height: 1 },
    });
    const { width, height } = filling({ width: 300, height: 400 }, { width: 160, height: 90 }, WHOLE);
    expect((width * 300) / (height * 400)).toBeCloseTo(16 / 9, 2);
  });
});
it('the colours of a shape are those of the skin, and one of another skin is kept', () => {
  const values = paintColors(DEFAULT_THEME, '#123456').map(({ value }) => value);
  expect(values).toContain(DEFAULT_THEME.colors.primary);
  expect(values.at(-1)).toBe('#123456');
  expect(new Set(values).size).toBe(values.length);
  expect(paintColors(DEFAULT_THEME, null).map(({ value }) => value)).not.toContain('#123456');
});

it('the first pictogram is that of the indicator, then of the subject', async () => {
  const data = structuredClone(definitionOf(dataBlock('kpi', 'figure', REPAIRS)));
  data.parameters.subject = 'homes';
  const indicator = { ...REPAIRS, name: 'Zzz', keywords: [], icon: null };
  const subject = { id: 'homes', name: 'Logement', icon: 'house' };
  const of = (one: object, two: object) =>
    firstIcon(data, [{ ...indicator, ...one }], [{ ...subject, ...two }]);
  expect(ICON_IDS).toEqual(expect.arrayContaining(['house', 'star', 'wrench']));
  expect(await of({ icon: 'wrench' }, {})).toBe('wrench');
  expect(await of({}, {})).toBe('house');
  expect(await of({ icon: 'not-here' }, { icon: 'not-here', name: 'Zzz' })).toBe('star');
});
