import { DataError } from './plan.ts';
import { layerTimeZone } from './time-zone.ts';

export type LayerCapabilities = {
  kind: 'map' | 'feature';
  objectIdField: string;
  // Name, then Esri type. Only the names that can be written in a query as they are.
  fields: ReadonlyMap<string, string>;
  maxRecordCount: number;
  statistics: boolean;
  percentiles: boolean;
  orderBy: boolean;
  pagination: boolean;
  // Not the same as `pagination`: false unless the layer announces it.
  aggregatedPagination: boolean;
  lastEditDate: number | null;
  // For each date field: a time zone for Temporal, 'unknown' if the layer says so, null if we do not know its name.
  timeZones: ReadonlyMap<string, string | null>;
};

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null;
const objectOf = (value: unknown): Json => (isObject(value) ? value : {});
// Same rule as the fields of an indicator.
const PLAIN_NAME = /^[A-Za-z_][A-Za-z0-9_.]*$/;

function readFields(json: Json): Map<string, string> {
  if (!Array.isArray(json.fields) || !json.fields.every(isObject)) throw new DataError('unexpected');
  const names = json.fields.map(({ name, type }): [string, string] => [String(name), String(type)]);
  return new Map(names.filter(([name]) => PLAIN_NAME.test(name)));
}

function readTimeZones(json: Json, fields: ReadonlyMap<string, string>): Map<string, string | null> {
  const edits = objectOf(json.editFieldsInfo);
  const editZone = edits.dateFieldsTimeReference;
  const zone = json.datesInUnknownTimezone === true ? 'unknown' : layerTimeZone(json.dateFieldsTimeReference);
  const zoneOf = (name: string) =>
    isObject(editZone) && (name === edits.creationDateField || name === edits.editDateField)
      ? layerTimeZone(editZone)
      : zone;
  const dates = [...fields].filter(([, type]) => type === 'esriFieldTypeDate');
  return new Map(dates.map(([name]) => [name, zoneOf(name)]));
}

/** Reads the description of a layer. Throws a DataError if it is not one, or if it cannot be queried. */
export function parseCapabilities(json: unknown): LayerCapabilities {
  if (!isObject(json) || 'error' in json) throw new DataError('unexpected');
  const rights = String(json.capabilities).split(/\s*,\s*/);
  const fields = readFields(json);
  // The layer of a map service has no `objectIdField`.
  const objectIdField =
    json.objectIdField ?? [...fields].find(([, type]) => type === 'esriFieldTypeOID')?.[0];
  const { maxRecordCount } = json;
  if (
    !rights.includes('Query') ||
    typeof objectIdField !== 'string' ||
    !fields.has(objectIdField) ||
    !Number.isSafeInteger(maxRecordCount) ||
    Number(maxRecordCount) < 1
  ) {
    throw new DataError('unexpected');
  }
  const advanced = objectOf(json.advancedQueryCapabilities);
  const { lastEditDate } = objectOf(json.editingInfo);
  return {
    // `Map` is a right of map services only.
    kind: rights.includes('Map') ? 'map' : 'feature',
    objectIdField,
    fields,
    maxRecordCount: Number(maxRecordCount),
    statistics: (advanced.supportsStatistics ?? json.supportsStatistics) === true,
    percentiles: advanced.supportsPercentileStatistics === true,
    orderBy: (advanced.supportsOrderBy ?? json.supportsAdvancedQueries) === true,
    pagination: advanced.supportsPagination === true,
    aggregatedPagination: advanced.supportsPaginationOnAggregatedQueries === true,
    lastEditDate: typeof lastEditDate === 'number' ? lastEditDate : null,
    timeZones: readTimeZones(json, fields),
  };
}
