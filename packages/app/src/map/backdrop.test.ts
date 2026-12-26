import { newMapBlock } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { notesOf, refusesGrey, refusesLocal } from './backdrop.ts';

const map = newMapBlock('map', { mode: 'grid', slot: 'main', order: 0, span: null });
const URL = 'https://portal.example/server/rest/services/Ground/VectorTileServer';
const vector = { urls: [URL], isRaster: false, hasReference: false, tiled: [[102100, 3857]] };
const image = { ...vector, isRaster: true };
const settings = { local: 2154, isTrusted: (url: string) => url === URL, hasPrint: true };
const grey = { ...map, basemap: { ...map.basemap, grey: true } };

test('says how the background is printed, or why it is not', () => {
  expect(notesOf(map, vector, settings)).toEqual([]);
  expect(notesOf(map, null, settings)).toEqual([]);
  expect(notesOf(map, image, settings)).toEqual(['image']);
  expect(notesOf(grey, vector, settings)).toEqual(['image']);
  expect(notesOf({ ...grey, rotation: 30 }, vector, settings)).toEqual(['turned']);
  expect(notesOf(map, { ...image, urls: [URL, 'https://tiles.example/x'] }, settings)).toEqual(['untrusted']);
  expect(notesOf(map, image, { ...settings, hasPrint: false })).toEqual(['no-service']);
  expect(notesOf({ ...map, projection: 'local' }, vector, settings)).toEqual(['projection']);
  const none = { ...grey, basemap: { ...grey.basemap, source: { from: 'none' as const } } };
  expect(notesOf(none, image, settings)).toEqual([]);
});

test('grey is refused on a turned map only, and never with an image', () => {
  expect(refusesGrey(map, vector)).toBe(false);
  expect(refusesGrey({ ...map, rotation: 30 }, vector)).toBe(true);
  // Not known yet: as the strictest one.
  expect(refusesGrey({ ...map, rotation: 30 }, null)).toBe(true);
  expect(refusesGrey({ ...map, rotation: 30 }, image)).toBe(false);
});

test('tiles are only drawn in their own projection, by either of its numbers', () => {
  expect(refusesLocal(2154, vector)).toBe(true);
  expect(refusesLocal(3857, vector)).toBe(false);
  expect(refusesLocal(102100, vector)).toBe(false);
  expect(refusesLocal(2154, { ...image, tiled: [] })).toBe(false);
});
