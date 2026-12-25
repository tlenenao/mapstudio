// The widget of Experience Builder is built elsewhere, without our packages: it holds a copy of `entryUrl`. Both must
// write the same addresses. What it takes from an application is checked here too, since nothing else runs it.
import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import {
  addressProblem,
  entryUrl as copied,
  type EntrySource,
  entryOf,
  filterOf,
  isLevel,
} from '../../../../widget/mapstudio-entry/src/runtime/entry-url.ts';
import { type EntryFilter, entryUrl, readEntry } from './index.ts';

const BASE = 'https://mapstudio.example';
const LAYER = 'https://portal.example/server/rest/services/Repairs/FeatureServer/0';
const widget = resolve(import.meta.dirname, '../../../../widget');
const readBack = (entry: Parameters<typeof copied>[1]) => readEntry(new URL(copied(BASE, entry)).search);

test('the copy writes the addresses of the original', () => {
  const entity = { level: 'workshop', code: "É&'#+ 01" };
  const filter: EntryFilter = [
    { field: 'kind', op: 'in', values: ["vélo d'été & co #1", 'a+b = 100 %?', '', 'œuvre\t日本', 3, -0.5] },
    { field: 'repairs.cost', op: 'between', values: [-10, 1e6] },
  ];
  const long: EntryFilter = [{ field: 'kind', op: 'in', values: Array(50).fill('é'.repeat(200)) }];
  const cases: Parameters<typeof entryUrl>[1][] = [
    { layer: LAYER, entity, filter },
    { layer: LAYER, entity: null, filter: [] },
    { layer: null, entity, filter: [] },
    { layer: null, entity: null, filter: [] },
    { layer: null, entity: { level: 'workshop', code: '\ud800' }, filter: [] },
    { layer: LAYER, entity, filter: [], ignored: ['filter'] },
    { layer: null, entity, filter, ignored: ['layer'] },
    { layer: LAYER, entity, filter: long },
    { layer: LAYER.replace('Repairs', 'é'.repeat(400)), entity, filter: long },
    { layer: LAYER.replace('Repairs', 'é'.repeat(400)), entity, filter: [] },
  ];
  for (const entry of cases)
    for (const base of [BASE, `${BASE}/`, 'http://localhost:5173/studio//'])
      expect(copied(base, entry)).toBe(entryUrl(base, entry));
});

test.each<[string, EntryFilter]>([
  ['', []],
  ['1=1', []],
  ["kind = 'bike'", [{ field: 'kind', op: 'in', values: ['bike'] }]],
  // As Experience Builder joins the filters of several widgets.
  [
    "(((kind = 'bike') AND (cost BETWEEN -1.5 AND 20))) and (1=1) and (year IN (2025, 2026))",
    [
      { field: 'kind', op: 'in', values: ['bike'] },
      { field: 'cost', op: 'between', values: [-1.5, 20] },
      { field: 'year', op: 'in', values: [2025, 2026] },
    ],
  ],
  [
    "(kind IN (N'日本','l''été, OR (1=1)'))",
    [{ field: 'kind', op: 'in', values: ['日本', "l'été, OR (1=1)"] }],
  ],
])('takes the filter %s', (where, filter) => {
  expect(filterOf({ where })).toEqual(filter);
  expect(readBack({ layer: LAYER, entity: null, filter })).toEqual({
    layer: LAYER,
    entity: null,
    filter,
    ignored: [],
  });
});
test.each([
  "kind = 'bike' OR kind = 'tool'",
  "kind = 'bike' AND id IN (SELECT id FROM repairs)",
  'id = (SELECT 1)',
  "NOT (kind = 'bike')",
  "NOT kind = 'bike'",
  "kind NOT IN ('bike')",
  "kind <> 'bike'",
  "kind LIKE 'b%'",
  "LOWER(kind) = 'bike'",
  'kind IS NULL',
  'cost >= 5',
  'cost NOT BETWEEN 1 AND 5',
  "kind BETWEEN 'a' AND 'b'",
  "day = DATE '2026-01-01'",
  "day BETWEEN timestamp '2026-01-01 00:00:00' AND CURRENT_TIMESTAMP",
  'cost = 5 + 1',
  'cost = 5-1',
  'cost = 1e5',
  'cost = other',
  "kind = 'a' 'b'",
  "kind = 'bike",
  "kind = 'bike' --",
  "kind = 'bike';",
  "(kind = 'bike'",
  "kind = 'bike')",
  "kind = 'a') AND (cost = 1",
  "kind = 'a' AND",
  "kind = 'a' cost = 1",
  'kind IN ()',
  "kind IN ('a',)",
  'kind IN 1',
  '1=2',
  '()',
  'kind',
  '"kind" = 1',
])('leaves out the whole filter: %s', (where) => {
  expect(filterOf({ where })).toBeNull();
  expect(filterOf({ where: `cost = 1 and ${where}` })).toBeNull();
});
test('a filter by place, time or version cannot be said', () => {
  const where = 'cost = 1';
  expect(filterOf(null)).toEqual([]);
  for (const more of [
    { geometry: {} },
    { time: [0, 1] },
    { time: 0 },
    { objectIds: ['1'] },
    { gdbVersion: 'someone.draft' },
  ])
    expect(filterOf({ where, ...more })).toBeNull();
  expect(filterOf({ where, gdbVersion: 'sde.DEFAULT' })).toHaveLength(1);
  expect(filterOf({ where: '('.repeat(100_000) })).toBeNull();
});

const source = (more: Partial<EntrySource> = {}): EntrySource => ({
  url: LAYER,
  query: { where: "kind = 'bike'" },
  codes: ['01'],
  ...more,
});
const filter: EntryFilter = [{ field: 'kind', op: 'in', values: ['bike'] }];
const taking = { level: 'workshop', withFilter: true };
test('the layer, the selected record and the filter of an application', () => {
  expect(entryOf(taking, source())).toEqual({
    layer: LAYER,
    entity: { level: 'workshop', code: '01' },
    filter,
    ignored: [],
  });
  expect(entryOf(taking, null)).toEqual({ layer: null, entity: null, filter: [], ignored: [] });
  expect(entryOf(taking, source({ url: `${LAYER}/` })).layer).toBe(LAYER);
  expect(entryOf(taking, source({ codes: [12] })).entity).toEqual({ level: 'workshop', code: '12' });
});
test('no entity without exactly one record, a level and a code', () => {
  for (const codes of [[], ['01', '02'], [null], [undefined], [''], ['x'.repeat(41)], [Number.NaN]])
    expect(entryOf(taking, source({ codes })).entity).toBeNull();
  for (const level of ['', 'Work Shop']) expect(entryOf({ ...taking, level }, source()).entity).toBeNull();
  expect(isLevel('workshop-2')).toBe(true);
});
test('without the choice of the author, no value of a filter is in the address', () => {
  const quiet = { ...taking, withFilter: false };
  const address = copied(BASE, entryOf(quiet, source({ query: { where: "owner = 'someone'" } })));
  expect(address).not.toMatch(/owner|someone/);
  expect(readEntry(new URL(address).search)).toMatchObject({ layer: LAYER, filter: [], ignored: ['filter'] });
  // Nothing was left out when there was nothing.
  expect(entryOf(quiet, source({ query: { where: '1=1' } })).ignored).toEqual([]);
});
test('what is left out is said to MapStudio', () => {
  const kept = { layer: LAYER, entity: { level: 'workshop', code: '01' } };
  expect(readBack(entryOf(taking, source({ query: { where: 'cost > 1' } })))).toEqual({
    ...kept,
    filter: [],
    ignored: ['filter'],
  });
  for (const url of [
    undefined,
    `${LAYER}?a=1`,
    'https://portal.example/server/rest/services/Repairs/FeatureServer',
  ]) {
    const entry = entryOf(taking, source({ url }));
    expect(entry.layer).toBeNull();
    expect(readBack(entry)).toEqual({ ...kept, layer: null, filter, ignored: ['layer'] });
  }
  // Beyond the limits of the format: MapStudio refuses it, and says so.
  const many = Array.from({ length: 11 }, (_, i) => `cost = ${i}`).join(' AND ');
  for (const where of [many, 'cost BETWEEN 5 AND 1', 'cost = 12345678901234567890'])
    expect(readBack(entryOf({ ...taking, level: '' }, source({ query: { where } }))).ignored).toEqual([
      'filter',
    ]);
});

test.each([
  ['', 'empty'],
  ['  ', 'empty'],
  ['mapstudio.example', 'malformed'],
  ['javascript:alert(1)', 'malformed'],
  ['https:mapstudio.example', 'malformed'],
  ['https:/mapstudio.example', 'malformed'],
  ['https:///mapstudio.example', 'malformed'],
  ['http:localhost', 'malformed'],
  ['https://mapstudio.example/a b', 'malformed'],
  ['HTTPS://mapstudio.example', null],
  ['https://someone:secret@mapstudio.example', 'malformed'],
  ['https://mapstudio.example/?a=1', 'malformed'],
  ['https://mapstudio.example/#a', 'malformed'],
  ['http://mapstudio.example', 'insecure'],
  ['http://localhost.example', 'insecure'],
  ['http://localhost:5173', null],
  ['http://127.0.0.1:5173', null],
  ['https://mapstudio.example', null],
  ['https://intranet.example/mapstudio/', null],
])('the address of MapStudio %j: %s', (address, problem) => {
  expect(addressProblem(address)).toBe(problem);
});

test('the widget asks for nothing and knows nobody', () => {
  const files = globSync('**/*', { cwd: widget, withFileTypes: true }).filter((file) => file.isFile());
  expect(files.map(({ name }) => name)).toEqual(
    expect.arrayContaining(['widget.tsx', 'setting.tsx', 'README.md']),
  );
  for (const { parentPath, name } of files) {
    const text = readFileSync(resolve(parentPath, name), 'utf8');
    expect(text, name).not.toMatch(
      /token|getSession|SessionManager|fetch\(|XMLHttpRequest|sendBeacon|credential/i,
    );
  }
  expect(readFileSync(resolve(widget, 'mapstudio-entry/src/runtime/entry-url.ts'), 'utf8')).not.toMatch(
    /^import|\bimport\(|require\(/m,
  );
});
test('the manifest', () => {
  const manifest = JSON.parse(readFileSync(resolve(widget, 'mapstudio-entry/manifest.json'), 'utf8'));
  expect(JSON.parse(readFileSync(resolve(widget, 'mapstudio-entry/config.json'), 'utf8')).withFilter).toBe(
    false,
  );
  expect(manifest).toMatchObject({
    name: 'mapstudio-entry',
    type: 'widget',
    exbVersion: '1.17.0',
    properties: { hasSettingPage: true },
    translatedLocales: ['fr'],
  });
});
