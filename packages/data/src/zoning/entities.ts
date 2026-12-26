import type { Zoning } from '@mapstudio/core/schema';
import type { LayerCapabilities } from '../planner/capabilities.ts';
import { DataError, type PlannedQuery } from '../planner/plan.ts';
import { cellOf, isBlank, NONE, numberOf, OTHERS, type Table } from '../runtime/compute.ts';
import type { EntityRow } from './reference.ts';

export const MAX_ENTITIES = 40_000;

/** Every row of the layer of a zoning, without its shapes. */
export function entityQuery(
  { codeField, nameField, parent, denominators }: Zoning,
  { fields, objectIdField, orderBy }: LayerCapabilities,
  common: PlannedQuery['params'],
): PlannedQuery {
  const read = [
    codeField,
    nameField,
    ...(parent ? [parent.field] : []),
    ...denominators.map(({ field }) => field),
  ];
  // Only the names of the layer can be written in a query as they are.
  if (!read.every((field) => fields.has(field))) throw new DataError('refused', 'unknown-field');
  return {
    series: 'current',
    term: 'value',
    measure: { kind: 'count' },
    bucket: null,
    shape: 'rows',
    groupFields: read.map((field) => ({ field, role: 'dimension' })),
    params: {
      ...common,
      outFields: [...new Set([objectIdField, ...read])].join(','),
      ...(orderBy ? { orderByFields: objectIdField } : {}),
    },
  };
}

/** Null: empty, or made of spaces. */
const textOf = (row: Table[number], field: string) => {
  const cell = cellOf(row, field);
  return isBlank(cell) ? null : String(cell);
};
const { compare } = new Intl.Collator('fr');

/** By name. Codes are texts, whatever the type of the field: 1 and "1" are the same one, "01" is another. */
export function entitiesOf(
  { codeField, nameField, parent, denominators }: Zoning,
  table: Table,
): readonly EntityRow[] {
  const codes = new Set<string>([NONE, OTHERS]);
  const rows = table.map((row): EntityRow => {
    // One zone without a code must not take the others away.
    const code = textOf(row, codeField) ?? '';
    // Two rows with one code: nobody knows which denominator is the right one.
    // Many databases ignore the spaces at the end: a condition would find both.
    if (codes.has(code.trim())) throw new DataError('unexpected');
    if (code) codes.add(code.trim());
    return {
      code,
      name: textOf(row, nameField)?.trim() || code,
      parent: parent && textOf(row, parent.field),
      denominators: Object.fromEntries(denominators.map(({ id, field }) => [id, numberOf(row, field)])),
    };
  });
  return rows.sort((a, b) => compare(a.name, b.name) || (a.code < b.code ? -1 : 1));
}
