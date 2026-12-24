import { expect, test } from 'vitest';
import { find } from './read.ts';

// a1 refers to a2, and so on; the last one holds a colour.
const chain = (length: number) => ({
  sys: Object.fromEntries(
    Array.from({ length: length + 1 }, (_, i) => [`a${i}`, i === length ? '#8a2f4d' : `sys.a${i + 1}`]),
  ),
});

test('looks in the whole item before the base', () => {
  expect(find([{ b: 'item' }, { a: 'base', b: 'base' }], ['a', 'b'])).toBe('item');
  expect(find([{ c: 1 }, { a: 'base' }], ['a', 'b'])).toBe('base');
  expect(find([null, undefined, 3, 'a', ['a']], ['a'])).toBeUndefined();
});
test('an empty value is as good as none', () => {
  expect(find([{ a: '' }, { a: null }, { a: 'here' }], ['a'])).toBe('here');
});
test('follows the references, from the item to the base and back', () => {
  const base = { body: { bg: 'var(--light-100)' }, colors: { palette: { light: { 100: 'var(--paper)' } } } };
  expect(find([{ colors: { paper: '#f6f8f3' } }, base], ['body.bg'])).toBe('#f6f8f3');
  expect(find([{ a: 'ref.palette.b.40', ref: { palette: { b: { 40: '#2f7f79' } } } }], ['a'])).toBe(
    '#2f7f79',
  );
});
test('follows four references and no more', () => {
  expect(find([chain(4)], ['sys.a0'])).toBe('#8a2f4d');
  expect(find([chain(5)], ['sys.a0'])).toBeUndefined();
});
test('follows a reference of 200 characters at most', () => {
  const read = (length: number) => {
    const name = 'a'.repeat(length - 'sys.'.length);
    return find([{ a: `sys.${name}`, sys: { [name]: 'found' } }], ['a']);
  };
  expect(read(200)).toBe('found');
  expect(read(201)).not.toBe('found');
});
test('a loop has no value', () => {
  expect(find([{ colors: { a: 'var(--b)', b: 'var(--a)' } }], ['colors.a'])).toBeUndefined();
  expect(find([{ sys: { a: 'sys.a' } }], ['sys.a'])).toBeUndefined();
});
test('reads only what the theme holds itself', () => {
  const hostile = JSON.parse(
    '{"__proto__":{"a":"no"},"constructor":{"a":"no"},"colors":{"constructor":"no","b":"var(--constructor)"}}',
  );
  for (const path of ['a', '__proto__.a', 'constructor.a', 'toString', 'colors.constructor', 'colors.b'])
    expect(find([hostile], [path])).toBeUndefined();
  expect(find([Object.create({ a: 'inherited' })], ['a'])).toBeUndefined();
});
