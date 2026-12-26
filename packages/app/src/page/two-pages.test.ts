import { type Block, DEFAULT_THEME, type SvgNode } from '@mapstudio/core';
import { expect, test, vi } from 'vitest';
import { definitionOf } from '../editor/testing.ts';
import { type compose, createComposer } from './compose.ts';
import { fakeMeasurer } from './testing.ts';

const drawing: SvgNode = {
  tag: 'svg',
  attributes: { viewBox: '0 0 2 1' },
  children: [{ tag: 'path', attributes: { d: 'M0 0H2V1H0Z' }, children: [] }],
};
const image = (id: string, asset: string): Block =>
  ({
    ...{ id, mode: 'locked', type: 'image', asset, alt: 'Logo', group: null, tone: 'original' },
    crop: { x: 0, y: 0, width: 1, height: 1 },
    placement: {
      mode: 'free',
      slot: null,
      density: null,
      rect: { x: 10, y: 10, width: 60, height: 40 },
      rotation: 0,
      z: 1,
    },
  }) as Block;

/** As `useComposition`: one screen, composed again when its source says so. */
function screen(key: object, blocks: Block[], read: (id: string) => Promise<SvgNode>) {
  let shown: Awaited<ReturnType<typeof compose>> | null = null;
  const composer = createComposer(fakeMeasurer().measurer, (next) => {
    shown = next;
  });
  const ask = () =>
    composer.request({
      ...{ definition: definitionOf(...blocks), theme: DEFAULT_THEME, results: new Map() },
      ...{
        timeZone: 'Europe/Paris',
        metadata: { author: '', date: '2026-01-15T09:00:00.000Z', revision: 1 },
      },
      objects: { key, read, tries: 0, again: ask },
    });
  ask();
  return () => shown?.problems.map(({ kind }) => kind);
}
const slow = async () => {
  await new Promise((resolve) => setTimeout(resolve, 20));
  return drawing;
};

test('two pages compared both get their image', async () => {
  const auth = {};
  const present = screen(auth, [image('logo', 'x')], slow);
  const old = screen(auth, [image('logo', 'x')], slow);
  await vi.waitFor(() => expect([present(), old()]).toEqual([[], []]), 10_000);
});
test('two pages compared both get their own image', async () => {
  const auth = {};
  const present = screen(auth, [image('logo', 'x')], slow);
  const old = screen(auth, [image('logo', 'y')], slow);
  await vi.waitFor(() => expect([present(), old()]).toEqual([[], []]), 10_000);
});
test('an image of an old version, once the version is back, is there', async () => {
  const auth = {};
  let isNamed = false;
  const read = async () => {
    if (!isNamed) throw Object.assign(new Error('not-found'), { code: 'not-found' });
    return drawing;
  };
  const before = screen(auth, [image('logo', 'x')], read);
  await vi.waitFor(() => expect(before()).toEqual(['error']), 10_000);
  isNamed = true;
  const restored = screen(auth, [image('logo', 'x')], read);
  await vi.waitFor(() => expect(restored()).toEqual([]), 10_000);
});
test('an image that does not come is asked for once by each of two pages, not in turn for ever', async () => {
  const auth = {};
  let reads = 0;
  const read = async () => {
    reads++;
    throw new Error('offline');
  };
  const pages = [1, 2].map(() => screen(auth, [image('logo', 'x')], read));
  await vi.waitFor(() => expect(pages.map((shown) => shown())).toEqual([['error'], ['error']]), 10_000);
  expect(reads).toBeLessThanOrEqual(2);
});
test('the editor and two versions, full of different images, read each of them once', async () => {
  const auth = {};
  let reads = 0;
  const read = async () => {
    reads++;
    await slow();
    // Otherwise a failure of this test would never end.
    return reads > 200 ? new Promise<never>(() => {}) : drawing;
  };
  const pages = ['a', 'b', 'c'].map((name) => {
    const images = Array.from({ length: 20 }, (_, i) => image(`${name}${i}`, `${name}${i}`));
    return screen(auth, images, read);
  });
  await vi.waitFor(() => expect(pages.map((shown) => shown())).toEqual([[], [], []]), 10_000);
  expect(reads).toBe(60);
}, 15_000);
