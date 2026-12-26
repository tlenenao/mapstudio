import {
  type ComputedDocument,
  type DataPoint,
  type DataResult,
  type Definition,
  type EditionResults,
  formatNumber,
  formatPeriodKey,
  plainText,
  type SvgNode,
} from '@mapstudio/core';
import { isData } from '../data/bindings.ts';
import { nameOf } from '../editor/announce.ts';
import { refreshTexts as say } from '../texts/refresh.ts';

/** `figure`: that of before, as a text would cite it. Null: there was none, or it was hidden. */
export type Change = { block: string; name: string; from: string; to: string; figure: string | null };

const idOf = ({ indicator }: DataResult) => indicator.split('@')[0];
const membersOf = ({ key, members = [key] }: DataPoint) => members;
const sameGroup = (a: DataPoint, b: DataPoint) => membersOf(a).join('\n') === membersOf(b).join('\n');

type Seen = Omit<Change, 'block'> & { bare?: string };
/** `isWhole`: false when what is shown changes in another way too, that `seen` does not say. */
type Between = { seen: Seen[]; isWhole: boolean };
function between(before: DataResult, after: DataResult): Between {
  // Written with its unit: the same figure in another one is not the same.
  const write = (value: number | null, of: DataResult) =>
    value === null ? say.noData : formatNumber(value, of);
  const bareOf = (value: number | null, of: DataResult) => write(value, { ...of, unit: '' });
  const one = (name: string, old: number | null, now: number | null): Seen => ({
    ...{ name, from: write(old, before), to: write(now, after) },
    figure: old === null ? null : bareOf(old, before),
    bare: pairOf(bareOf(old, before), bareOf(now, after)),
  });
  const total = one(after.name, before.total, after.total);
  if (before.totalMasked) total.from = say.hidden;
  if (after.totalMasked) total.to = say.hidden;
  // With its total hidden, a page has no group either: they would all seem to come or go.
  if (before.totalMasked || after.totalMasked) return { seen: [total], isWhole: true };

  const isCompared = before.compare === after.compare;
  // Of the period or the year before.
  const previous = (name: string, old: number | null | undefined, now: number | null | undefined) =>
    isCompared && old !== undefined && now !== undefined ? [one(say.previous(name), old, now)] : [];
  const totals = [total, ...previous(after.name, before.previousTotal, after.previousTotal)];
  if (JSON.stringify(before.grouping) !== JSON.stringify(after.grouping))
    return { seen: totals, isWhole: false };

  let isWhole = isCompared;
  const isCurve = after.grouping.kind === 'time';
  const points = (name: string, old: readonly DataPoint[], now: readonly DataPoint[]): Seen[] => {
    const nameOf = ({ key, label }: DataPoint) => `${name}, ${isCurve ? formatPeriodKey(key) : label}`;
    const known = new Map(old.flatMap((point) => membersOf(point).map((key) => [key, point] as const)));
    const kept = new Set(now.flatMap(membersOf));
    const isGone = (point: DataPoint) => !membersOf(point).some((key) => kept.has(key));
    if (isCurve && old.some(isGone)) isWhole = false;
    return [
      ...now.flatMap((point): Seen[] => {
        const same = known.get(point.key);
        const to = write(point.value, after);
        if (same && sameGroup(same, point)) {
          if (JSON.stringify(same.spread) !== JSON.stringify(point.spread)) isWhole = false;
          return [
            one(nameOf(point), same.value, point.value),
            ...previous(nameOf(point), same.previous, point.previous),
          ];
        }
        // A curve moves on by itself. And groups that shared one value, told apart, would give each other away.
        const isNew = !isCurve && !membersOf(point).some((key) => known.has(key));
        if (!isNew) isWhole = false;
        return isNew ? [{ name: nameOf(point), from: say.unseen, to, figure: null }] : [];
      }),
      ...old
        .filter((point) => !isCurve && isGone(point))
        .map((point) => ({
          ...{ name: nameOf(point), from: write(point.value, before), to: say.unseen },
          figure: point.value === null ? null : bareOf(point.value, before),
        })),
    ];
  };
  const seriesBefore = new Map(before.series?.map((one) => [one.key, one]));
  const series = after.series ?? [];
  if (before.series?.some(({ key }) => !series.some((one) => one.key === key))) isWhole = false;
  const seen = [
    ...totals,
    ...points(after.name, before.points, after.points),
    ...series.flatMap((one) =>
      points(`${after.name}, ${one.label}`, seriesBefore.get(one.key)?.points ?? [], one.points),
    ),
  ];
  return { seen, isWhole };
}

type Shown = ComputedDocument['pages'][number]['blocks'][number]['content'];
const paragraphText = ({ lines }: { lines: readonly { runs: readonly { text: string }[] }[] }) =>
  lines.map(({ runs }) => runs.map(({ text }) => text).join('')).join(' ');
const inside = (node: SvgNode | string): string =>
  typeof node === 'string' ? node : node.children.map(inside).join('');
const textsIn = (node: SvgNode | string): string[] => {
  if (typeof node === 'string') return [];
  return node.tag === 'text' ? [inside(node)] : node.children.flatMap(textsIn);
};
/** All that a block says on the page, text by text. */
function wordsOf(content: Shown): string[] {
  if (content.kind === 'text') return content.paragraphs.map(paragraphText);
  if (content.kind !== 'drawing') return [];
  return [...content.caption.map(paragraphText), ...textsIn(content.drawing)];
}
const pairOf = (from: string, to: string) => JSON.stringify([from, to].map((one) => one.replace(/\s/g, '')));
/** Without the words that both begin and end with. The spaces of a number are not those between two words. */
function trimmed(before: string, after: string): [string, string] {
  const [old, now] = [before.split(' '), after.split(' ')];
  while (old.length > 1 && now.length > 1 && old[0] === now[0]) for (const one of [old, now]) one.shift();
  while (old.length > 1 && now.length > 1 && old.at(-1) === now.at(-1))
    for (const one of [old, now]) one.pop();
  return [old.join(' '), now.join(' ')];
}

/** `others`: what changes without two figures to put side by side. `missed`: what nobody compared, and why. */
export type Comparison = { changes: Change[]; others: string[]; missed: string[] };
/**
 * All that a reader would see change, in the order of the page: the data, then what each block says, which also holds
 * what is worked out from them. Each change is said once, whatever shows it.
 */
export function compare({
  definition,
  before,
  after,
  broken,
  pages,
}: {
  definition: Definition;
  before: EditionResults;
  after: EditionResults;
  /** The blocks whose data did not all come. */
  broken: ReadonlySet<string>;
  /** As they are printed. Null: they could not be read. */
  pages: { before: ComputedDocument | null; after: ComputedDocument };
}): Comparison {
  const byBlock = (kept: EditionResults) => new Map(kept.map((one) => [one.block, one]));
  const [old, now] = [byBlock(before), byBlock(after)];
  const contents = (document: ComputedDocument | null) =>
    new Map(document?.pages.flatMap(({ blocks }) => blocks.map(({ id, content }) => [id, content] as const)));
  const [printed, drawn] = [contents(pages.before), contents(pages.after)];
  const others = new Set<string>();
  const missed = new Set<string>(pages.before ? [] : [say.noPages]);

  const found = definition.pages
    .flatMap(({ blocks }) => blocks)
    .map((block): { block: string; data: Seen[]; words: Seen[] } => {
      const { id } = block;
      const nothing = { block: id, data: [], words: [] };
      const [was, is] = [old.get(id), now.get(id)];
      const name = is?.result.name ?? nameOf(block);
      if (block.type === 'map') missed.add(say.noMaps);
      // Its words are the date of the data, which always moves.
      if (block.type === 'map' || (block.type === 'text' && block.role === 'sources')) return nothing;
      let data: Seen[] = [];
      if (isData(block)) {
        const why = !is
          ? say.notCame(name)
          : !was
            ? say.newBlock(name)
            : idOf(was.result) !== idOf(is.result)
              ? say.replaced(name, was.result.name)
              : null;
        if (why || !is || !was) {
          missed.add(why ?? '');
          return nothing;
        }
        const pairs = [[was.result, is.result] as const];
        // The oldest editions only kept the first one: a table says the others in words, a chart does not.
        let isMissing = broken.has(id);
        const isChart = block.type === 'chart';
        for (const other of is.others ?? []) {
          const same = was.others?.find((one) => idOf(one) === idOf(other));
          if (same) pairs.push([same, other]);
          else isMissing ||= isChart;
        }
        if (is.reference && was.reference) pairs.push([was.reference, is.reference]);
        else if (is.reference || was.reference) isMissing ||= isChart;
        const all = pairs.map((pair) => between(...pair));
        data = all.flatMap(({ seen }) => seen);
        if (all.some(({ isWhole }) => !isWhole)) others.add(say.others(name));
        if (isMissing) missed.add(say.partly(name));
        // The marks of its axes are no figures. And a column that is missing changes every word.
        if (isChart || broken.has(id)) return { block: id, data, words: [] };
      }
      const [content, next] = [printed.get(id), drawn.get(id)];
      if (!pages.before || !next) return { block: id, data, words: [] };
      if (!content) {
        missed.add(isData(block) ? say.partly(name) : say.newBlock(name));
        return { block: id, data, words: [] };
      }
      const [words, nextWords] = [wordsOf(content), wordsOf(next)];
      const differing = words.flatMap((word, i) =>
        word === nextWords[i] ? [] : [trimmed(word, nextWords[i] ?? '')],
      );
      // Side by side, only what is at the same place: the rows of a table may have moved.
      const isMoved =
        words.length !== nextWords.length ||
        (isData(block) && differing.some((pair) => pair.some((one) => !/\d/.test(one))));
      if (isMoved) others.add(say.others(name));
      return {
        ...{ block: id, data },
        words: (isMoved ? [] : differing).map(([from, to]) => ({
          ...{ name, from, to },
          figure: isData(block) ? from : null,
        })),
      };
    });

  const said = new Set<string>();
  const changes = found.flatMap(({ block, data, words }) => {
    // By its own data only: another block may change from the same value to the same value.
    const told = new Set(data.flatMap(({ from, to, bare = '' }) => [pairOf(from, to), bare]));
    const all = [...data, ...words.filter(({ from, to }) => !told.has(pairOf(from, to)))];
    return all.flatMap(({ name, from, to, figure }) => {
      const line = JSON.stringify([name, from, to]);
      if (from === to || said.has(line)) return [];
      said.add(line);
      return [{ block, name, from, to, figure }];
    });
  });
  return { changes, others: [...others], missed: [...missed] };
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
