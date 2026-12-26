import {
  type DataPoint,
  type DataResult,
  type Definition,
  type EditionResults,
  formatNumber,
  formatPeriodKey,
  plainText,
} from '@mapstudio/core';
import { refreshTexts as say } from '../texts/refresh.ts';

/** `figure`: that of before, as a text would cite it. Null: there was none, or it was hidden. */
export type Change = { block: string; name: string; from: string; to: string; figure: string | null };

const idOf = ({ indicator }: DataResult) => indicator.split('@')[0];
const membersOf = ({ key, members = [key] }: DataPoint) => members;
const sameGroup = (a: DataPoint, b: DataPoint) => membersOf(a).join('\n') === membersOf(b).join('\n');

type Seen = { name: string; from: string; to: string; figure: string | null };
function between(before: DataResult, after: DataResult): Seen[] {
  // Written with its unit: the same figure in another one is not the same.
  const write = (value: number | null, of: DataResult) =>
    value === null ? say.noData : formatNumber(value, of);
  const figureOf = (value: number | null) =>
    value === null ? null : formatNumber(value, { decimals: before.decimals, unit: '' });
  const total = {
    name: after.name,
    from: before.totalMasked ? say.hidden : write(before.total, before),
    to: after.totalMasked ? say.hidden : write(after.total, after),
    figure: figureOf(before.total),
  };
  const isRegrouped = JSON.stringify(before.grouping) !== JSON.stringify(after.grouping);
  // With its total hidden, a page has no group either: they would all seem to come or go.
  if (before.totalMasked || after.totalMasked || isRegrouped) return [total];

  const isCurve = after.grouping.kind === 'time';
  const points = (name: string, old: readonly DataPoint[], now: readonly DataPoint[]): Seen[] => {
    const nameOf = ({ key, label }: DataPoint) => `${name}, ${isCurve ? formatPeriodKey(key) : label}`;
    const known = new Map(old.flatMap((point) => membersOf(point).map((key) => [key, point] as const)));
    const kept = new Set(now.flatMap(membersOf));
    return [
      ...now.flatMap((point): Seen[] => {
        const same = known.get(point.key);
        const to = write(point.value, after);
        // A curve moves on by itself. And groups that shared one value, told apart, would give each other away.
        if (same)
          return sameGroup(same, point)
            ? [{ name: nameOf(point), from: write(same.value, before), to, figure: figureOf(same.value) }]
            : [];
        const isNew = !isCurve && !membersOf(point).some((key) => known.has(key));
        return isNew ? [{ name: nameOf(point), from: say.unseen, to, figure: null }] : [];
      }),
      ...old
        .filter((point) => !isCurve && !membersOf(point).some((key) => kept.has(key)))
        .map((point) => ({
          ...{ name: nameOf(point), from: write(point.value, before), to: say.unseen },
          figure: figureOf(point.value),
        })),
    ];
  };
  const seriesBefore = new Map(before.series?.map((one) => [one.key, one]));
  return [
    total,
    ...points(after.name, before.points, after.points),
    ...(after.series ?? []).flatMap((one) =>
      points(`${after.name}, ${one.label}`, seriesBefore.get(one.key)?.points ?? [], one.points),
    ),
  ];
}

/** The figures that a reader would see change, in the order of `after`. Each is said once, whatever shows it. */
export function changesBetween(before: EditionResults, after: EditionResults): Change[] {
  const old = new Map(before.map(({ block, result }) => [block, result]));
  const said = new Set<string>();
  return after.flatMap(({ block, result }) => {
    const known = old.get(block);
    // Another question: nothing to compare.
    if (!known || idOf(known) !== idOf(result)) return [];
    return between(known, result).flatMap((seen) => {
      const line = JSON.stringify([seen.name, seen.from, seen.to]);
      if (seen.from === seen.to || said.has(line)) return [];
      said.add(line);
      return [{ block, ...seen }];
    });
  });
}

const NUMBER = /\d{1,3}(?:\s\d{3})+(?!\d)(?:,\d+)?|\d+(?:,\d+)?/g;
const numbersIn = (text: string) => (text.match(NUMBER) ?? []).map((one) => one.replace(/\s/g, ''));
/** The blocks whose text, kept as the person wrote it, cites a figure of before. */
export function lockedCiting(definition: Definition, changes: readonly Change[]): string[] {
  const old = new Set(changes.flatMap(({ figure }) => (figure === null ? [] : numbersIn(figure))));
  return definition.pages
    .flatMap(({ blocks }) => blocks)
    .flatMap((block) =>
      block.type === 'text' &&
      block.mode === 'locked' &&
      numbersIn(plainText(block.text)).some((one) => old.has(one))
        ? [block.id]
        : [],
    );
}
