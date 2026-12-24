import type { DataResult } from '@mapstudio/core';
import { DataError } from '@mapstudio/data';
import { expect, test } from 'vitest';
import { texts } from '../texts.ts';
import { type BlockData, follow, messageOf } from './useBlockData.ts';

const result = (total: number) => ({ total, period: null }) as DataResult;
const ready = (value: DataResult): BlockData => ({ status: 'ready', result: value });
const loading: BlockData = { status: 'loading' };

test('nothing changed: the same Map, and the same entries', () => {
  const [a, b] = [result(1), result(2)];
  const before = follow(new Map(), [
    ['a', ready(a)],
    ['b', ready(b)],
    ['c', { status: 'error', message: 'x' }],
    ['d', loading],
  ]);
  const again = follow(before, [
    ['a', ready(a)],
    ['b', ready(b)],
    ['c', { status: 'error', message: 'x' }],
    ['d', { status: 'loading' }],
  ]);
  expect(again).toBe(before);
  const changed = follow(before, [
    ['a', ready(a)],
    ['b', ready(result(3))],
    ['c', { status: 'error', message: 'y' }],
    ['d', loading],
  ]);
  expect(changed).not.toBe(before);
  expect(changed.get('a')).toBe(before.get('a'));
  expect(changed.get('c')).toEqual({ status: 'error', message: 'y' });
});
test('a block that leaves the page leaves the Map', () => {
  const before = follow(new Map(), [
    ['a', loading],
    ['b', loading],
  ]);
  expect([...follow(before, [['b', loading]]).keys()]).toEqual(['b']);
});
test('the last value stays while the next one loads, however many times the request changes', () => {
  const value = result(240);
  const first = follow(new Map(), [['a', ready(value)]]);
  const second = follow(first, [['a', loading]]);
  expect(second.get('a')).toEqual({ status: 'loading', previous: value });
  expect(follow(second, [['a', loading]])).toBe(second);
  const failed = follow(second, [['a', { status: 'error', message: 'x' }]]);
  expect(follow(failed, [['a', loading]]).get('a')).toEqual({ status: 'loading' });
});
test('every failure has its sentence, which quotes nobody', () => {
  expect(messageOf(new DataError('changed'))).toBe('Les données ont changé pendant la lecture.');
  expect(messageOf(new DataError('refused', 'period-not-started'))).toBe(
    'Cette période n’a pas encore commencé.',
  );
  expect(messageOf(new DataError('refused'))).toBe(texts.data.errors.refused);
  expect(messageOf(new Error('select * from secret'))).toBe(texts.data.errors.unexpected);
});
