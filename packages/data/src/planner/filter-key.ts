import type { Condition, DataFilter } from '@mapstudio/core/schema';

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
