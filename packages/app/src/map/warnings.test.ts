import type { Block } from '@mapstudio/core';
import { expect, test } from 'vitest';
import type { Shown } from './live.ts';
import { mayReopen, warningsOf } from './warnings.ts';

const map = (id: string): Block => ({
  ...{ id, type: 'map', mode: 'locked', alt: `Carte ${id}`, webmap: null, style: null, extent: 'auto' },
  placement: { mode: 'grid', slot: 'main', order: 0, span: null },
});
const shown = (changes: Partial<Shown>): Shown => ({
  ...{ picture: null, isLive: false, problem: null, lacks: [], lacksBackground: false },
  ...changes,
});
const of = (...all: Partial<Shown>[]) =>
  warningsOf(
    all.map((_, i) => map(`${i}`)),
    new Map(all.map((one, i) => [`${i}`, shown(one)])),
  );

test('each map says what it lacks, by its name', () => {
  const lacks = [{ title: 'Zones', problem: 'forbidden' as const }];
  expect(of({}, { problem: 'unreachable' }, { lacks, lacksBackground: true })).toEqual([
    expect.stringMatching(/Carte 1 : .*ne répond pas/),
    expect.stringMatching(/Carte 2 : .*« Zones »/),
    expect.stringMatching(/Carte 2 : .*fond de carte/),
  ]);
});
test('what is not of one map is said once, and opening again is not offered', () => {
  expect(of({ problem: 'no-webgl' }, { problem: 'no-webgl' })).toEqual([
    expect.stringMatching(/^Ce navigateur/),
  ]);
  expect(mayReopen(shown({ problem: 'no-webgl' }))).toBe(false);
  expect(mayReopen(shown({ problem: 'too-heavy' }))).toBe(true);
  expect(mayReopen(shown({ lacksBackground: true }))).toBe(true);
  expect(mayReopen(shown({}))).toBe(false);
});
