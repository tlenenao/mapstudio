import type { Condition, DataFilter, Indicator } from '@mapstudio/core/schema';
import { isNumber, isText, type LayerCapabilities, quoted } from './capabilities.ts';
import type { RefusalReason } from './plan.ts';

export { wordsOf } from './filter-words.ts';

// Loaded with the first filter: few pages have one, and all of them would carry it.

/** Of all the conditions of a filter, in SQL. */
export const MAX_FILTER = 8000;

/** The value as SQL writes it. Null: it cannot be one of the field. The key of a group is a text, even of a number. */
function literalOf(value: string | number, type: string | undefined): string | null {
  if (isText(type)) return quoted(String(value));
  // A person writes « 3,5 ».
  const number = String(value).replace(',', '.');
  return isNumber(type) && /^-?\d+(\.\d+)?$/.test(number) ? number : null;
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
