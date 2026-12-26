import type { Condition, DataFilter, Indicator } from '@mapstudio/core/schema';
import type { LayerCapabilities } from './capabilities.ts';
import type { RefusalReason } from './plan.ts';

/** Of all the conditions of a filter, in SQL. */
export const MAX_FILTER = 8000;

const TEXT_TYPES = ['String', 'GUID', 'GlobalID'];
const NUMBER_TYPES = ['OID', 'SmallInteger', 'Integer', 'BigInteger', 'Single', 'Double'];
const isOneOf = (types: string[], type = '') => types.some((name) => type === `esriFieldType${name}`);
export const isText = (type: string | undefined): boolean => isOneOf(TEXT_TYPES, type);
export const isNumber = (type: string | undefined): boolean => isOneOf(NUMBER_TYPES, type);
export const quoted = (text: string): string => `'${text.replaceAll("'", "''")}'`;

/** The value as SQL writes it. Null: it cannot be one of the field. The key of a group is a text, even of a number. */
function literalOf(value: string | number, type: string | undefined): string | null {
  if (isText(type)) return quoted(String(value));
  return isNumber(type) && /^-?\d+(\.\d+)?$/.test(String(value)) ? String(value) : null;
}

function conditionOf(condition: Condition, field: string, type: string | undefined): string | null {
  // A blank text is in the group of the rows without a value.
  const none = type === 'esriFieldTypeString' ? `(${field} IS NULL OR ${field} = '')` : `${field} IS NULL`;
  switch (condition.op) {
    case 'in':
    case 'not-in': {
      const values = condition.values.map((value) => literalOf(value, type));
      if (values.includes(null)) return null;
      const list = `(${values.join(',')})`;
      return condition.op === 'in' ? `${field} IN ${list}` : `(${field} NOT IN ${list} OR ${field} IS NULL)`;
    }
    case 'between': {
      const bounds = [condition.from, condition.to].map((bound) => {
        if (typeof bound === 'number') return isNumber(type) ? literalOf(bound, type) : null;
        // ponytail: a field of moments needs the time zones of the layer. No dimension is one yet.
        return type === 'esriFieldTypeDateOnly' ? `DATE '${bound}'` : null;
      });
      return bounds.includes(null) ? null : `${field} BETWEEN ${bounds.join(' AND ')}`;
    }
    case 'empty':
      return none;
    case 'not-empty':
      return `NOT ${none.startsWith('(') ? none : `(${none})`}`;
  }
}

export type FilterRefusal = {
  reason: Extract<RefusalReason, `filter-${string}` | 'unknown-field'>;
  /** The name of the dimension. */
  about?: string;
};
/**
 * The rows that a filter keeps, in SQL. The fields come from the catalogue, never from the filter, whose words are
 * only ever values. Or why it cannot be written.
 */
export function whereOf(
  filter: DataFilter,
  { dimensions }: Pick<Indicator, 'dimensions'>,
  fields: LayerCapabilities['fields'],
): string | FilterRefusal {
  const joined = (match: DataFilter['match'], parts: string[]) =>
    `(${parts.join(match === 'all' ? ' AND ' : ' OR ')})`;
  const groups: string[] = [];
  for (const { match, conditions } of filter.groups) {
    const parts: string[] = [];
    for (const condition of conditions) {
      const dimension = dimensions.find(({ id }) => id === condition.dimension);
      if (!dimension) return { reason: 'filter-not-computable' };
      const { field, name } = dimension;
      if (!fields.has(field)) return { reason: 'unknown-field' };
      const part = conditionOf(condition, field, fields.get(field));
      if (part === null) return { reason: 'filter-wrong-value', about: name };
      parts.push(part);
    }
    groups.push(joined(match, parts));
  }
  const where = joined(filter.match, groups);
  return where.length > MAX_FILTER ? { reason: 'filter-too-long' } : where;
}

/** The same rows, whatever the order in which they were asked: one key of the cache. */
export function inOrder(filter: DataFilter | null): DataFilter | null {
  if (!filter) return null;
  const sorted = <T>(items: readonly T[]) => {
    const byText = new Map(items.map((item) => [JSON.stringify(item), item]));
    return [...byText].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, item]) => item);
  };
  const conditionIn = (condition: Condition): Condition =>
    'values' in condition ? { ...condition, values: sorted(condition.values) } : condition;
  return {
    ...filter,
    groups: sorted(
      filter.groups.map((group) => ({ ...group, conditions: sorted(group.conditions.map(conditionIn)) })),
    ),
  };
}

const NUMBERS = new Intl.NumberFormat('fr', { maximumFractionDigits: 20 });
const MOST_NAMED = 3;
/** A filter as a reader understands it: « Appareil : vélo, grille-pain ». */
export function wordsOf(
  filter: DataFilter,
  { dimensions }: Pick<Indicator, 'dimensions'>,
  domains?: LayerCapabilities['domains'],
): string {
  const said = (condition: Condition): string => {
    const dimension = dimensions.find(({ id }) => id === condition.dimension);
    if (!dimension) return condition.dimension;
    const { name, field, values = [] } = dimension;
    // ponytail: a code whose name is only in another field of the layer is written as it is.
    const named = (value: string | number) =>
      values.find(({ code }) => code === String(value))?.label ??
      domains?.get(field)?.get(String(value)) ??
      (typeof value === 'number' ? NUMBERS.format(value) : value);
    const bound = (value: string | number) =>
      typeof value === 'number' ? NUMBERS.format(value) : value.split('-').reverse().join('/');
    switch (condition.op) {
      case 'in':
      case 'not-in': {
        const more = condition.values.length - MOST_NAMED;
        const shown = condition.values.slice(0, more > 1 ? MOST_NAMED : undefined).map(named);
        const list = [...shown, ...(more > 1 ? [`et ${more} autres`] : [])].join(', ');
        return condition.op === 'in' ? `${name} : ${list}` : `${name} : tout sauf ${list}`;
      }
      case 'between':
        return `${name} : de ${bound(condition.from)} à ${bound(condition.to)}`;
      case 'empty':
        return `${name} : non renseigné`;
      case 'not-empty':
        return `${name} : renseigné`;
    }
  };
  const joined = (match: DataFilter['match'], parts: string[], isInner: boolean) => {
    const text = parts.join(match === 'all' ? ' et ' : ' ou ');
    return isInner && parts.length > 1 ? `[${text}]` : text;
  };
  const isAlone = filter.groups.length === 1;
  return joined(
    filter.match,
    filter.groups.map(({ match, conditions }) => joined(match, conditions.map(said), !isAlone)),
    false,
  );
}
