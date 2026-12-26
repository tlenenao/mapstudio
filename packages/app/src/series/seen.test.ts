import { expect, test } from 'vitest';
import { markSeen, readSeen } from './seen.ts';

const memory = () => {
  const kept = new Map<string, string>();
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  } as Storage;
  return { kept, storage: () => storage };
};
test('what was looked at, by series', () => {
  const { storage } = memory();
  markSeen('a', '1', storage);
  markSeen('a', '2', storage);
  markSeen('a', '1', storage);
  expect([...readSeen('a', storage)]).toEqual(['1', '2']);
  expect(readSeen('b', storage).size).toBe(0);
});
test('something else under this name, or no storage at all, is nothing seen', () => {
  const { kept, storage } = memory();
  for (const value of ['{', '{"a":1}', 'null', '[1,null]']) {
    kept.set('mapstudio-seen-a', value);
    expect(readSeen('a', storage).size, value).toBe(0);
  }
  const refused = () => {
    throw new Error('refused');
  };
  expect(readSeen('a', refused).size).toBe(0);
  expect(() => markSeen('a', '1', refused)).not.toThrow();
});
