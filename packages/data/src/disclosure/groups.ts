import { TOGETHER } from '@mapstudio/core/schema';
import { DataError } from '../planner/plan.ts';
import { NONE } from '../runtime/compute.ts';

export type Member = { key: string; name: string };
/** Members that share one number, in the order of the public list. */
export type SharedGroup = {
  // That of its first member: a code that everyone knows.
  key: string;
  label: string;
  members: string[];
  // Its rows, by period and by condition: those that a block reads must be the same. See `countKey`.
  counts: Readonly<Record<string, number>>;
};
export type Series = 'current' | 'previous';
export const countKey = (series: Series, condition: string) => `${series} ${condition}`;
export type Counts = Record<Series, ReadonlyMap<string, number>>;

const SERIES: readonly Series[] = ['current', 'previous'];

/**
 * Puts together the neighbours of a line of members. A line is cut after a member only if enough rows are left on
 * both sides, from the last cut and up to the end: none, or the threshold, in every case. Null: the whole line has
 * too few rows in one of the cases, and nothing can be shown.
 */
export function cut<T>(
  members: readonly T[],
  counts: readonly (readonly number[])[],
  threshold: number,
): T[][] | null {
  const isSafe = (some: readonly number[]) => some.every((count) => count === 0 || count >= threshold);
  const rest = (counts[0] ?? []).map((_, at) => counts.reduce((sum, own) => sum + (own[at] ?? 0), 0));
  if (!isSafe(rest)) return null;
  const open = rest.map(() => 0);
  const groups: T[][] = [[]];
  members.forEach((member, i) => {
    groups.at(-1)?.push(member);
    counts[i]?.forEach((count, at) => {
      open[at] = (open[at] ?? 0) + count;
      rest[at] = (rest[at] ?? 0) - count;
    });
    if (i === members.length - 1 || !isSafe(open) || !isSafe(rest)) return;
    groups.push([]);
    open.fill(0);
  });
  return groups;
}

const MAX_NAMES = 3;
/** Never by size: in the order of the list. */
function labelOf(group: readonly Member[]): string {
  const [first, ...more] = group;
  if (!first || more.length === 0) return first?.name ?? '';
  const listed = group.filter(({ key }) => key !== NONE);
  const names =
    listed.length > MAX_NAMES
      ? [`${first.name} à ${listed.at(-1)?.name} (${listed.length})`]
      : listed.map(({ name }) => name);
  if (listed.length < group.length) names.push('hors liste');
  const last = names.pop();
  return `${names.length > 0 ? `${names.join(', ')} et ` : ''}${last}${TOGETHER}`;
}

/**
 * The groups that every block of a page shows. `tables`: the rows of each member that fill some of the conditions,
 * all of those named by `of`; one for each set of them. A case is a period, with each condition true or false.
 */
export function sharedGroups(
  conditions: readonly string[],
  tables: readonly { of: readonly string[]; counts: Counts }[],
  members: readonly Member[],
  threshold: number,
): SharedGroup[] | null {
  const numberOf = (table: (typeof tables)[number] | undefined, series: Series, key: string) =>
    table?.counts[series].get(key) ?? 0;
  // The rows that fill these conditions and no other one. Those that fill none are only read when '' is asked, and
  // only then have a table.
  const casesOf = ({ key }: Member) =>
    SERIES.flatMap((series) =>
      tables.map(({ of }) => {
        const count = tables
          .filter((wider) => of.every((one) => wider.of.includes(one)))
          .reduce(
            (sum, wider) => sum + (-1) ** (wider.of.length - of.length) * numberOf(wider, series, key),
            0,
          );
        // The layer changed between two of its answers.
        if (count < 0) throw new DataError('changed');
        return count;
      }),
    );
  const groups = cut(members, members.map(casesOf), threshold);
  if (!groups) return null;
  return groups.map((group) => ({
    ...{ key: group[0]?.key ?? NONE, label: labelOf(group), members: group.map(({ key }) => key) },
    counts: Object.fromEntries(
      SERIES.flatMap((series) =>
        conditions.map((condition) => {
          const table = tables.find(({ of }) =>
            condition ? of.length === 1 && of[0] === condition : !of.length,
          );
          const count = group.reduce((sum, { key }) => sum + numberOf(table, series, key), 0);
          return [countKey(series, condition), count];
        }),
      ),
    ),
  }));
}
