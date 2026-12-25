import type { DayRange, LayerFacts, LayerFilter, Period } from '@mapstudio/core';
import { resolvePeriod } from '@mapstudio/core';
import { MapError } from './errors.ts';

/** What the filters of a map follow in its infographic. */
export type FilterContext = {
  /** The code of the entity. Null: none is chosen, and nothing is filtered by it. */
  entity: string | null;
  /** Of the page. */
  period: Period | null;
  /** The current day in the configured time zone. */
  today: string;
};
type Kind = LayerFacts['fields'][number]['kind'];

const wrongKind = () => new MapError('unsupported', null, 'wrong kind of field');
function number(value: number): string {
  if (!Number.isFinite(value)) throw wrongKind();
  return `${value}`;
}
const text = (value: string) => `'${value.replaceAll("'", "''")}'`;
function written(value: string | number, kind: Kind): string {
  if (kind === 'text') return text(`${value}`);
  // `other`: a number for the identifier of a row, a text for that of the whole database.
  if (kind === 'other') return typeof value === 'number' ? number(value) : text(value);
  if (kind === 'number' && typeof value === 'number') return number(value);
  throw wrongKind();
}
function codeOf(code: string, kind: Kind): string {
  if (kind !== 'number') return written(code, kind);
  if (!/^-?\d+$/.test(code)) throw wrongKind();
  return code;
}
// ponytail: midnight in the time zone of the layer. `LayerFacts` does not say which one it is, nor whether its dates
// are days or moments: `startIn` would convert the moments, once it does.
const during = (field: string, { from, to }: DayRange) =>
  `${field} >= TIMESTAMP '${from} 00:00:00' AND ${field} < TIMESTAMP '${Temporal.PlainDate.from(to).add({ days: 1 })} 00:00:00'`;

function conditionOf(
  { field: wanted, test }: LayerFilter,
  fields: LayerFacts['fields'],
  { entity, period, today }: FilterContext,
): string {
  const known = fields.find(({ name }) => name.toLowerCase() === wanted.toLowerCase());
  if (!known) throw new MapError('unsupported', null, 'unknown field');
  // Written as the layer does, never as the definition.
  const { name, kind } = known;
  switch (test.is) {
    case 'one-of':
      return `${name} IN (${test.values.map((value) => written(value, kind)).join(', ')})`;
    case 'between':
      if (kind !== 'number') throw wrongKind();
      return [
        test.from === null ? '' : `${name} >= ${number(test.from)}`,
        test.to === null ? '' : `${name} <= ${number(test.to)}`,
      ]
        .filter(Boolean)
        .join(' AND ');
    case 'entity':
      return entity === null ? '' : `${name} = ${codeOf(entity, kind)}`;
    case 'period': {
      if (kind !== 'date') throw wrongKind();
      const asked = test.period ?? period;
      return asked ? during(name, resolvePeriod(asked, today)) : '';
    }
  }
}

/** The SQL of these filters, all together. Empty: they keep every row. Throws rather than keep too many. */
export const whereOf = (
  filters: readonly LayerFilter[],
  fields: LayerFacts['fields'],
  context: FilterContext,
): string =>
  filters
    .map((filter) => conditionOf(filter, fields, context))
    .filter(Boolean)
    .map((condition) => `(${condition})`)
    .join(' AND ');
