import { Readable } from 'node:stream';
import { afterEach, expect, test, vi } from 'vitest';
import { memberOf, outline, readOnce, release } from './body.ts';

afterEach(() => void vi.restoreAllMocks());
const MB = 1024 * 1024;
const invalid = expect.objectContaining({ code: 'invalid' });
const outlineOf = (value: unknown) => outline(Buffer.from(JSON.stringify(value)));

test('reads a request as it is', () => {
  const request = { title: 'Zoé \\ "à, [l’atelier] {', list: [1, null, { a: 'x'.repeat(200_000) }] };
  expect(outlineOf(request)).toEqual(request);
});
test('a file is left out, whatever surrounds it: its text would take twice its size', () => {
  const parse = vi.spyOn(JSON, 'parse');
  const file = (id: string) => ({ id: `${id} \\"`, base64: 'A'.repeat(15 * MB) });
  expect(outlineOf({ title: 'Zoé', files: [file('a'), file('b')], end: 1 })).toEqual({
    title: 'Zoé',
    files: [
      { id: 'a \\"', base64: 'AAAA' },
      { id: 'b \\"', base64: 'AAAA' },
    ],
    end: 1,
  });
  expect(String(parse.mock.lastCall?.[0]).length).toBeLessThan(1000);
});
test('refuses what would fill the memory, before it is read', () => {
  const parse = vi.spyOn(JSON, 'parse');
  for (const text of [
    `[${'{},'.repeat(5_000_000)}{}]`,
    JSON.stringify(Array.from({ length: 50 }, () => 'x'.repeat(190_000))),
  ])
    expect(() => outline(Buffer.from(text))).toThrow(invalid);
  expect(parse).not.toHaveBeenCalled();
});
test('takes the separators of the largest document', () => {
  // 50,000 values: one list of empty lists.
  const largest = Array.from({ length: 50_000 }, () => []);
  expect(outlineOf(largest)).toEqual(largest);
});
test.each(['', '{"output"', '"'.padEnd(300_000, 'x')])('refuses what is not JSON', (text) => {
  expect(() => outline(Buffer.from(text))).toThrow(invalid);
});

const stream = (...parts: string[]) => Readable.from(parts.map((part) => Buffer.from(part)));
test('puts the pieces of a body in one place', async () => {
  const concat = vi.spyOn(Buffer, 'concat');
  expect(String(await readOnce(stream('ab', 'cde', 'f'), '6', 10))).toBe('abcdef');
  expect(concat).not.toHaveBeenCalled();
});
test('a body tells its size, which is the size it has', async () => {
  await expect(readOnce(stream('a'), undefined, 10)).rejects.toThrow(invalid);
  await expect(readOnce(stream('a'), 'x', 10)).rejects.toThrow(invalid);
  await expect(readOnce(stream('a'), '2', 10)).rejects.toThrow(invalid);
  await expect(readOnce(stream('abc'), '2', 10)).rejects.toThrow(invalid);
  await expect(readOnce(stream('a'), '11', 10)).rejects.toMatchObject({ code: 'too-large' });
});

test.each([
  ['{"a":{"b":[1,2]},"c":3}', 'a', '{"b":[1,2]}'],
  ['{"c":3 , "a" : "x\\"}, \\\\" }', 'a', '"x\\"}, \\\\"'],
  // Inside a text, or deeper: not the member.
  ['{"c":"\\"a\\":1","d":{"a":2},"a":[3]}', 'a', '[3]'],
  // The one that `JSON.parse` keeps, whatever its spelling.
  ['{"a":1,"\\u0061":2}', 'a', '2'],
])('gives the bytes of a member of %s', (text, name, bytes) => {
  const body = Buffer.from(text);
  expect(memberOf(body, name).toString()).toBe(bytes);
  expect(JSON.parse(bytes)).toEqual(JSON.parse(text)[name]);
  // Not a copy.
  expect(memberOf(body, name).buffer).toBe(body.buffer);
});
test('a member that is not there is refused', () => {
  expect(() => memberOf(Buffer.from('{"b":{"a":1}}'), 'a')).toThrow('invalid');
});
test('a refused body gives its memory back at once', () => {
  const body = Buffer.allocUnsafeSlow(1000);
  release(body);
  expect(body.length).toBe(0);
  release(body);
  release(undefined);
});
