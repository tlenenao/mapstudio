import { DataError } from './plan.ts';
import { layerTimeZone, type Zones } from './time-zone.ts';

export type LayerCapabilities = {
  objectIdField: string;
  // Name, then Esri type. Only the names that can be written in a query as they are.
  fields: ReadonlyMap<string, string>;
  /** For the fields whose codes have names: these, by code. */
  domains: ReadonlyMap<string, ReadonlyMap<string, string>>;
  maxRecordCount: number;
  statistics: boolean;
  percentiles: boolean;
  orderBy: boolean;
  // False if the layer only sorts by its own fields, not by the name of a statistic.
  orderByStatistics: boolean;
  pagination: boolean;
  // Not the same as `pagination`: false unless the layer announces it, and can sort.
  aggregatedPagination: boolean;
  // Of anything in the layer: its fields or its style too.
  lastEditDate: number | null;
  // Of its rows, when the server tells them apart.
  dataEditDate: number | null;
  // For each date field: a time zone for Temporal, 'unknown' if the layer says so, null if we do not know its name.
  timeZones: ReadonlyMap<string, string | null>;
};

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null;
const objectOf = (value: unknown): Json => (isObject(value) ? value : {});
// Same rule as the fields of an indicator.
const PLAIN_NAME = /^[A-Za-z_][A-Za-z0-9_.]*$/;

function readFields(json: Json): Map<string, string> {
  if (!Array.isArray(json.fields)) throw new DataError('unexpected');
  const fields = new Map<string, string>();
  for (const field of json.fields) {
    const { name, type } = objectOf(field);
    if (typeof name !== 'string' || typeof type !== 'string') throw new DataError('unexpected');
    if (PLAIN_NAME.test(name)) fields.set(name, type);
  }
  return fields;
}

function readDomains({ fields }: Json): LayerCapabilities['domains'] {
  const domains = new Map<string, ReadonlyMap<string, string>>();
  for (const field of fields as unknown[]) {
    const { name, domain } = objectOf(field);
    const { codedValues } = objectOf(domain);
    if (!Array.isArray(codedValues)) continue;
    const named = codedValues.map(objectOf).filter((value) => typeof value.name === 'string');
    domains.set(String(name), new Map(named.map((value) => [String(value.code), String(value.name)])));
  }
  return domains;
}

function readTimeZones(
  json: Json,
  fields: ReadonlyMap<string, string>,
  zones?: Zones,
): Map<string, string | null> {
  const edits = objectOf(json.editFieldsInfo);
  const editZone = edits.dateFieldsTimeReference;
  const zone =
    json.datesInUnknownTimezone === true ? 'unknown' : layerTimeZone(json.dateFieldsTimeReference, zones);
  const zoneOf = (name: string) =>
    isObject(editZone) && (name === edits.creationDateField || name === edits.editDateField)
      ? layerTimeZone(editZone, zones)
      : zone;
  const dates = [...fields].filter(([, type]) => type === 'esriFieldTypeDate');
  return new Map(dates.map(([name]) => [name, zoneOf(name)]));
}

/** Reads the description of a layer. Throws a DataError if it is not one, or if it cannot be queried. */
export function parseCapabilities(json: unknown, zones?: Zones): LayerCapabilities {
  if (!isObject(json) || 'error' in json) throw new DataError('unexpected');
  const fields = readFields(json);
  // The layer of a map service has no `objectIdField`.
  const objectIdField =
    json.objectIdField ?? [...fields].find(([, type]) => type === 'esriFieldTypeOID')?.[0];
  const { capabilities, maxRecordCount } = json;
  if (
    typeof capabilities !== 'string' ||
    !capabilities.split(/\s*,\s*/).includes('Query') ||
    typeof objectIdField !== 'string' ||
    !fields.has(objectIdField) ||
    !Number.isSafeInteger(maxRecordCount) ||
    Number(maxRecordCount) < 1
  ) {
    throw new DataError('unexpected');
  }
  const advanced = objectOf(json.advancedQueryCapabilities);
  const orderBy = (advanced.supportsOrderBy ?? json.supportsAdvancedQueries) === true;
  const { lastEditDate, dataLastEditDate } = objectOf(json.editingInfo);
  const edited = typeof lastEditDate === 'number' ? lastEditDate : null;
  return {
    objectIdField,
    fields,
    domains: readDomains(json),
    maxRecordCount: Number(maxRecordCount),
    statistics: (advanced.supportsStatistics ?? json.supportsStatistics) === true,
    percentiles: advanced.supportsPercentileStatistics === true,
    orderBy,
    orderByStatistics: orderBy && advanced.supportsOrderByOnlyOnLayerFields !== true,
    pagination: advanced.supportsPagination === true,
    aggregatedPagination: orderBy && advanced.supportsPaginationOnAggregatedQueries === true,
    lastEditDate: edited,
    dataEditDate: typeof dataLastEditDate === 'number' ? dataLastEditDate : edited,
    timeZones: readTimeZones(json, fields, zones),
  };
}

const TEXT_TYPES = ['String', 'GUID', 'GlobalID'];
const NUMBER_TYPES = ['OID', 'SmallInteger', 'Integer', 'BigInteger', 'Single', 'Double'];
const isOneOf = (types: string[], type = '') => types.some((name) => type === `esriFieldType${name}`);
export const isText = (type: string | undefined): boolean => isOneOf(TEXT_TYPES, type);
export const isNumber = (type: string | undefined): boolean => isOneOf(NUMBER_TYPES, type);
export const quoted = (text: string): string => `'${text.replaceAll("'", "''")}'`;
