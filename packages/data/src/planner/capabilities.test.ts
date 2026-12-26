import { expect, test } from 'vitest';
import { buildRequest, type RequestSpec, replayFetch } from '../testing/recording.ts';
import { RECORDINGS, requests } from '../testing/synthetic.ts';
import { parseCapabilities } from './capabilities.ts';
import { DataError } from './plan.ts';
import zones from './windows-zones.json' with { type: 'json' };

const recorded = async (name: string) => {
  const spec = requests.find((request) => request.name === name) as RequestSpec;
  return (await replayFetch(RECORDINGS)(buildRequest(spec, 'https://portal.example'))).json();
};
const map = await recorded('layer');
const feature = await recorded('feature-layer');
const zoneOf = (changes: object) =>
  parseCapabilities({ ...map, ...changes }, zones).timeZones.get('repaired_on');

test('reads a layer of a map service', () => {
  const layer = parseCapabilities(map);
  expect(layer).toMatchObject({
    objectIdField: 'OBJECTID',
    maxRecordCount: 100,
    statistics: true,
    percentiles: true,
    orderBy: true,
    pagination: true,
    aggregatedPagination: false,
    orderByStatistics: true,
    lastEditDate: null,
  });
  expect(layer.fields.get('repaired_on')).toBe('esriFieldTypeDate');
  expect([...layer.timeZones]).toEqual([['repaired_on', 'UTC']]);
});
test('reads a layer of a feature service', () => {
  expect(parseCapabilities(feature)).toMatchObject({
    objectIdField: 'OBJECTID',
    lastEditDate: 1735810200000,
  });
});
test('the date of the data is not that of a change to the layer', () => {
  const datesOf = (editingInfo: object) => parseCapabilities({ ...map, editingInfo });
  expect(datesOf({ lastEditDate: 5, dataLastEditDate: 3 })).toMatchObject({
    lastEditDate: 5,
    dataEditDate: 3,
  });
  expect(datesOf({ lastEditDate: 5 })).toMatchObject({ lastEditDate: 5, dataEditDate: 5 });
  expect(datesOf({ lastEditDate: 5, dataLastEditDate: null }).dataEditDate).toBe(5);
});
test('accepts spaces in the list of rights', () => {
  expect(parseCapabilities({ ...map, capabilities: 'Map, Query, Data' })).toEqual(parseCapabilities(map));
});
test('without advanced capabilities, the older properties give two of them', () => {
  const older = (supportsStatistics: boolean, supportsAdvancedQueries: boolean) =>
    parseCapabilities({
      ...map,
      advancedQueryCapabilities: undefined,
      supportsStatistics,
      supportsAdvancedQueries,
    });
  const none = { percentiles: false, pagination: false, aggregatedPagination: false };
  expect(older(true, false)).toMatchObject({ ...none, statistics: true, orderBy: false });
  expect(older(false, true)).toMatchObject({ ...none, statistics: false, orderBy: true });
});
test('the pagination of rows says nothing about that of groups', () => {
  const paging = (advancedQueryCapabilities: object) =>
    parseCapabilities({ ...map, advancedQueryCapabilities });
  expect(paging({ supportsPagination: true })).toMatchObject({
    pagination: true,
    aggregatedPagination: false,
  });
  const groups = { supportsPaginationOnAggregatedQueries: true };
  expect(paging(groups)).toMatchObject({ pagination: false, aggregatedPagination: true });
  // Pages of groups in no order could repeat or lose some.
  expect(paging({ ...groups, supportsOrderBy: false })).toMatchObject({ aggregatedPagination: false });
});
test('a layer can refuse to sort by a statistic', () => {
  const only = (supportsOrderByOnlyOnLayerFields: unknown) =>
    parseCapabilities({ ...map, advancedQueryCapabilities: { supportsOrderByOnlyOnLayerFields } });
  expect(only(true)).toMatchObject({ orderBy: true, orderByStatistics: false });
  expect(only(false)).toMatchObject({ orderBy: true, orderByStatistics: true });
});
test('gives the time zone of the dates', () => {
  expect(zoneOf({ dateFieldsTimeReference: null })).toBe('UTC');
  expect(zoneOf({ dateFieldsTimeReference: { timeZone: 'W. Europe Standard Time' } })).toBe('Europe/Berlin');
  expect(zoneOf({ dateFieldsTimeReference: { timeZone: 'Imaginary Standard Time' } })).toBe(null);
  expect(zoneOf({ datesInUnknownTimezone: true })).toBe('unknown');
});
test.each([false, true])('the dates of edits have their own time zone (others unknown: %s)', (unknown) => {
  const date = (name: string) => ({ name, type: 'esriFieldTypeDate' });
  const layer = {
    ...feature,
    fields: [...feature.fields, date('created'), date('edited')],
    dateFieldsTimeReference: { timeZone: 'W. Europe Standard Time' },
    datesInUnknownTimezone: unknown,
    editFieldsInfo: {
      creationDateField: 'created',
      creatorField: 'zone_name',
      editDateField: 'edited',
      dateFieldsTimeReference: { timeZone: 'UTC' },
    },
  };
  const { timeZones } = parseCapabilities(layer, zones);
  expect(Object.fromEntries(timeZones)).toEqual({
    repaired_on: unknown ? 'unknown' : 'Europe/Berlin',
    created: 'Etc/UTC',
    edited: 'Etc/UTC',
  });
});
test('without their own time zone, the dates of edits follow the layer', () => {
  const zone = zoneOf({
    dateFieldsTimeReference: { timeZone: 'W. Europe Standard Time' },
    editFieldsInfo: { editDateField: 'repaired_on', dateFieldsTimeReference: null },
  });
  expect(zone).toBe('Europe/Berlin');
});
test('keeps only the names that can be written in a query as they are', () => {
  const strange = ['a b', 'zone_code,outcome', '1=1', 'x)', ''].map((name) => ({
    name,
    type: 'esriFieldTypeString',
  }));
  const layer = parseCapabilities({ ...map, fields: [...map.fields, ...strange] });
  expect(layer.fields).toEqual(parseCapabilities(map).fields);
});
test.each<[string, unknown]>([
  ['no right to query', { ...map, capabilities: 'Map,Data' }],
  ['a right that only looks like it', { ...map, capabilities: 'Map,QueryDomains' }],
  ['no capabilities', { ...map, capabilities: undefined }],
  ['no identifier', { ...map, fields: map.fields.slice(1) }],
  ['an identifier that is not a field', { ...map, objectIdField: 'missing' }],
  ['no field', { ...map, fields: null }],
  ['a broken field', { ...map, fields: [...map.fields, null] }],
  ['no page size', { ...map, maxRecordCount: undefined }],
  ['a page size of zero', { ...map, maxRecordCount: 0 }],
  ['rights that are not a text', { ...map, capabilities: { toString: 1 } }],
  ['a field whose name is not a text', { ...map, fields: [...map.fields, { name: { toString: 1 } }] }],
  [
    'a field whose type is not a text',
    { ...map, fields: [...map.fields, { name: 'x', type: { toString: 1 } }] },
  ],
  ['an error', { error: { code: 400 } }],
  ['null', null],
  ['a text', 'Query'],
])('refuses %s', (_, json) => {
  expect(() => parseCapabilities(json)).toThrow(
    expect.objectContaining({ constructor: DataError, code: 'unexpected', reason: null }),
  );
});
