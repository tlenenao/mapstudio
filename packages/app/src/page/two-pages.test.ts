import { type Block, DEFAULT_THEME, type SvgNode } from '@mapstudio/core';
import { expect, test } from 'vitest';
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
    ...{ id, mode: 'locked', type: 'image', asset, alt: 'Logo', tone: 'original' },
    crop: { x: 0, y: 0, width: 1, height: 1 },
    placement: { mode: 'free', rect: { x: 10, y: 10, width: 60, height: 40 }, rotation: 0, z: 1 },
  }) as Block;
const wait = () => new Promise((resolve) => setTimeout(resolve, 200));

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
  await wait();
  expect([present(), old()]).toEqual([[], []]);
});
test('two pages compared both get their own image', async () => {
  const auth = {};
  const present = screen(auth, [image('logo', 'x')], slow);
  const old = screen(auth, [image('logo', 'y')], slow);
  await wait();
  expect([present(), old()]).toEqual([[], []]);
});
test('an image of an old version, once the version is back, is there', async () => {
  const auth = {};
  let isNamed = false;
  const read = async () => {
    if (!isNamed) throw Object.assign(new Error('not-found'), { code: 'not-found' });
    return drawing;
  };
  screen(auth, [image('logo', 'x')], read);
  await wait();
  isNamed = true;
  const restored = screen(auth, [image('logo', 'x')], read);
  await wait();
  expect(restored()).toEqual([]);
});
test('an image that does not come is asked for once by each of two pages, not in turn for ever', async () => {
  const auth = {};
  let reads = 0;
  const read = async () => {
    reads++;
    throw new Error('offline');
  };
  const pages = [1, 2].map(() => screen(auth, [image('logo', 'x')], read));
  await wait();
  expect(reads).toBeLessThanOrEqual(2);
  expect(pages.map((problems) => problems())).toEqual([['error'], ['error']]);
});
