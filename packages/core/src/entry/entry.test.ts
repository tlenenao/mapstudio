import { expect, test } from 'vitest';
import { type Entry, type EntryFilter, entrySchema, entryUrl, readEntry } from './index.ts';

const BASE = 'https://mapstudio.example';
const LAYER = 'https://portal.example/server/rest/services/Repairs/FeatureServer/0';
const NOTHING: Entry = { layer: null, entity: null, filter: [], ignored: [] };
const searchOf = (address: string) => new URL(address).search;
const search = (parameters: Record<string, string>) => `?${new URLSearchParams({ v: '1', ...parameters })}`;
const filtered = (filter: unknown) => readEntry(search({ layer: LAYER, filter: JSON.stringify(filter) }));
const condition = { field: 'kind', op: 'in', values: ['bike'] };

test('writes an address that reads the same', () => {
  const filter: EntryFilter = [
    { field: 'kind', op: 'in', values: ["vélo d'été & co #1", 'a+b = 100 %?', '', 'œuvre\t日本', 3, -0.5] },
    { field: 'repairs.cost', op: 'between', values: [-10, 1e6] },
  ];
  const entries: Omit<Entry, 'ignored'>[] = [
    { layer: LAYER, entity: { level: 'workshop', code: "É&'#+ 01" }, filter },
    { layer: LAYER, entity: null, filter: [] },
    { layer: null, entity: { level: 'workshop', code: '01' }, filter: [] },
    { layer: null, entity: null, filter: [] },
    {
      layer: 'http://portal.example:6080/arcgis/rest/services/D%C3%A9p%20A/MapServer/12',
      entity: null,
      filter,
    },
  ];
  for (const entry of entries) {
    const address = entryUrl(BASE, entry);
    expect(address.startsWith(`${BASE}/new?v=1`)).toBe(true);
    expect(readEntry(searchOf(address))).toEqual({ ...entry, ignored: [] });
    expect(entrySchema.parse({ ...entry, ignored: [] })).toEqual({ ...entry, ignored: [] });
  }
});
test('the address of the documentation', () => {
  const entry = { layer: LAYER, entity: { level: 'workshop', code: '01' }, filter: [] };
  const expected = `?v=1&layer=https%3A%2F%2Fportal.example%2Fserver%2Frest%2Fservices%2FRepairs%2FFeatureServer%2F0&level=workshop&code=01`;
  expect(entryUrl(BASE, entry)).toBe(`${BASE}/new${expected}`);
  expect(entryUrl('https://intranet.example/mapstudio//', entry)).toBe(
    `https://intranet.example/mapstudio/new${expected}`,
  );
});
test('reads an address without anything, and leaves the parameters of the creation to it', () => {
  for (const empty of ['', '?', '?v=1', '?subject=repairs&period=2026&format=a4-portrait'])
    expect(readEntry(empty)).toEqual(NOTHING);
  // Those of the creation itself have no version.
  expect(readEntry('level=workshop&code=01').entity).toEqual({ level: 'workshop', code: '01' });
});

test.each([
  'javascript:alert(1)',
  'data:text/html,x',
  '//portal.example/rest/services/A/FeatureServer/0',
  'https://someone:secret@portal.example/rest/services/A/FeatureServer/0',
  `${LAYER}?token=abc`,
  `${LAYER}#x`,
  // What a careless server would read as a query, or as a parameter.
  `${LAYER.replace('/0', '%3Ftoken%3Dabc')}/0`,
  `${LAYER};token=abc`,
  `${LAYER.replace('Repairs', '..')}`,
  'https://portal.example/server/rest/services/Repairs/FeatureServer',
  'https://portal.example/',
  LAYER.replace('Repairs', 'Rep airs'),
  '',
])('ignores the layer %j, and names it', (layer) => {
  expect(readEntry(search({ layer, level: 'workshop', code: '01' }))).toEqual({
    ...NOTHING,
    entity: { level: 'workshop', code: '01' },
    ignored: ['layer'],
  });
});

test('an entity needs its two parts', () => {
  const ignored = (parameters: Record<string, string>) => {
    const entry = readEntry(search(parameters));
    expect(entry.entity).toBeNull();
    return entry.ignored;
  };
  expect(ignored({ level: 'workshop' })).toEqual(['level']);
  expect(ignored({ code: '01' })).toEqual(['code']);
  expect(ignored({ level: 'Work Shop', code: '01' })).toEqual(['level', 'code']);
  expect(ignored({ level: 'workshop', code: '' })).toEqual(['level', 'code']);
  expect(ignored({ level: 'workshop', code: 'x'.repeat(41) })).toEqual(['level', 'code']);
  expect(ignored({ level: 'workshop', code: 'a\u0000' })).toEqual(['level', 'code']);
  // An escape that is not UTF-8 would be read as another code.
  expect(readEntry('?v=1&level=workshop&code=%E9').ignored).toEqual(['level', 'code']);
});

test.each([
  ['not JSON', '[{'],
  ['not a list', '{"field":"kind"}'],
  ['nothing', ''],
  ['null', 'null'],
  // A number too large for JavaScript would become another one.
  ['a number that changes', '[{"field":"id","op":"in","values":[12345678901234567890]}]'],
  ['an infinite number', '[{"field":"id","op":"in","values":[1e999]}]'],
  ['a hidden key', '[{"field":"kind","op":"in","values":["a"],"__proto__":{"where":"1=1"}}]'],
])('ignores a filter that is %s; the rest is used', (_, filter) => {
  expect(readEntry(search({ layer: LAYER, filter }))).toEqual({
    ...NOTHING,
    layer: LAYER,
    ignored: ['filter'],
  });
});
test.each<[string, unknown]>([
  ['SQL as a field', { ...condition, field: 'kind) OR (1=1' }],
  ['a clause', { ...condition, where: '1=1' }],
  ['another operator', { ...condition, op: 'like' }],
  ['no value', { ...condition, values: [] }],
  ['too many values', { ...condition, values: Array(51).fill(1) }],
  ['a long value', { ...condition, values: ['x'.repeat(201)] }],
  ['a value that is a list', { ...condition, values: [['bike']] }],
  ['a control character', { ...condition, values: ['a\u0000'] }],
  ['a lone surrogate', { ...condition, values: ['\ud800'] }],
  ['three bounds', { ...condition, op: 'between', values: [1, 2, 3] }],
  ['bounds that are texts', { ...condition, op: 'between', values: ['1', '2'] }],
  ['bounds upside down', { ...condition, op: 'between', values: [2, 1] }],
])('one condition with %s: the whole filter goes', (_, wrong) => {
  expect(filtered([condition]).filter).toEqual([condition]);
  expect(filtered([condition, wrong])).toEqual({ ...NOTHING, layer: LAYER, ignored: ['filter'] });
});
test('ten conditions, not eleven', () => {
  expect(filtered(Array(10).fill(condition)).filter).toHaveLength(10);
  expect(filtered(Array(11).fill(condition))).toMatchObject({ filter: [], ignored: ['filter'] });
});

test('names what it does not know, never its value', () => {
  const entry = readEntry(search({ token: 'abc', layer: LAYER, constructor: 'abc' }));
  expect(entry).toEqual({ ...NOTHING, layer: LAYER, ignored: ['token', 'constructor'] });
  // A name written by a stranger is not a text to show.
  expect(readEntry('?v=1&call%20this%20number=1&<b>=1').ignored).toEqual(['?']);
  const many = Array.from({ length: 200 }, (_, i) => `p${i}=1`).join('&');
  expect(readEntry(many).ignored).toHaveLength(20);
});
test('a parameter given twice says nothing sure', () => {
  const twice = `${search({ layer: LAYER })}&layer=${LAYER}&level=a&code=1&level=b`;
  expect(readEntry(twice)).toEqual({ ...NOTHING, ignored: ['layer', 'level', 'code'] });
});
test('another version: nothing is read', () => {
  for (const v of ['2', '', '01', 'x'])
    expect(readEntry(`?v=${v}&level=workshop&code=01`)).toEqual({ ...NOTHING, ignored: ['v'] });
  expect(readEntry('?v=1&v=1&level=workshop&code=01')).toEqual({ ...NOTHING, ignored: ['v'] });
});
test('too long: nothing is read, at once', () => {
  const start = performance.now();
  expect(readEntry(search({ level: 'workshop', code: '01', layer: LAYER + '/a'.repeat(5000) }))).toEqual({
    ...NOTHING,
    ignored: ['*'],
  });
  expect(performance.now() - start).toBeLessThan(50);
});

test('a filter that was left out is said in the address', () => {
  const entry = { layer: LAYER, entity: null, filter: [], ignored: ['filter'] };
  expect(readEntry(searchOf(entryUrl(BASE, entry)))).toEqual(entry);
});
test('never writes an address that is too long: the filter goes first, then the layer', () => {
  const entity = { level: 'workshop', code: '01' };
  const filter: EntryFilter = [{ field: 'kind', op: 'in', values: Array(50).fill('é'.repeat(200)) }];
  const long = entryUrl(BASE, { layer: LAYER, entity, filter });
  expect(long.length).toBeLessThanOrEqual(2000);
  expect(readEntry(searchOf(long))).toEqual({ layer: LAYER, entity, filter: [], ignored: ['filter'] });
  const far = LAYER.replace('Repairs', 'é'.repeat(400));
  expect(readEntry(searchOf(entryUrl(BASE, { layer: far, entity, filter: [] })))).toEqual({
    ...NOTHING,
    entity,
    ignored: ['layer'],
  });
});
test('writes a broken text without failing; it is then refused', () => {
  const entity = { level: 'workshop', code: '\ud800' };
  expect(readEntry(searchOf(entryUrl(BASE, { layer: null, entity, filter: [] }))).entity).toBeNull();
});
