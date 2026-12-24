import { changeOf } from '../charts/numbers.ts';
import { marksOf, NONE, OTHERS } from '../charts/points.ts';
import type { DataResult } from '../schema/index.ts';
import { type Angle, MIN_SCORE, scoreOf } from './score.ts';

// At equal notes, the first of this list comes first.
const KINDS = ['change', 'trend', 'rank', 'share', 'gap', 'record', 'concentration'] as const;
export type FactKind = (typeof KINDS)[number];
export type FactValue =
  | { kind: 'number'; value: number; unit: string; decimals: number }
  | { kind: 'name'; text: string }
  | { kind: 'count'; value: number }
  | { kind: 'period'; key: string }
  | { kind: 'fraction'; one: number; of: number };
export type Sentence = { subject: string; plural: boolean };
export type Fact = {
  // Unique among the facts given together; it does not depend on the values.
  id: string;
  kind: FactKind;
  indicator: string;
  subject: { name: string; sentence: Sentence | null };
  word: 'up' | 'down' | 'stable' | 'above' | 'below' | 'highest' | 'lowest' | null;
  sense: 'good' | 'bad' | 'neutral';
  // Raw: the reader of a fact rounds and writes. By kind:
  // change: change, compared (the `compare` of the result); trend: pace (for each period), periods, from, to;
  // rank: rank, of, tied (how many have this rank), entity; share: category, share; gap: gap, reference;
  // record: value, period, periods (how many before it are lower); concentration: categories, share.
  values: Readonly<Record<string, FactValue>>;
  provisional: boolean;
  score: number;
};
export type FactInput = {
  result: DataResult;
  sentence: Sentence | null;
  // The same indicator by period, when the page has it.
  trend: DataResult | null;
  // The entity of the page among its peers: the key of its point in `result`.
  self: string | null;
  reference: { label: string; result: DataResult } | null;
  provisional: boolean;
};

// Before its note. `size`: see `score.ts`. `figures`: the values it rests on.
type Found = Pick<Fact, 'word' | 'values'> & { about: string; size: number; figures: readonly number[] };
type Known = { key: string; label: string; value: number };

const number = (value: number, unit: string, decimals: number): FactValue => ({
  kind: 'number',
  value,
  unit,
  decimals,
});
// Written with one decimal, as a change.
const percent = (part: number, whole: number) => number((part * 100) / whole, '%', 1);
const count = (value: number): FactValue => ({ kind: 'count', value });
const name = (text: string): FactValue => ({ kind: 'name', text });
const period = (key: string): FactValue => ({ kind: 'period', key });
const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

// The total minus the others would give the only masked value.
const totalOf = (result: DataResult): number | null =>
  result.totalMasked || result.points.filter(({ masked }) => masked).length === 1 ? null : result.total;

// `sign` is that of the difference as it is written: 0 when it is written 0, as beside a key figure.
function differenceOf(value: number, base: number, { additivity, unit }: DataResult) {
  const written = changeOf(value, base, additivity, unit);
  if (!written) return null;
  const points = written.unit === 'point';
  const amount = points ? value - base : ((value - base) / base) * 100;
  return { sign: Math.sign(written.amount), amount: number(amount, written.unit, 1), size: amount / 100 };
}

function changeFrom({ result }: FactInput): Found | null {
  const total = totalOf(result);
  const { previousTotal: previous, compare } = result;
  if (total === null || !previous) return null;
  const change = differenceOf(total, previous, result);
  if (!change) return null;
  return {
    about: compare,
    word: change.sign > 0 ? 'up' : change.sign < 0 ? 'down' : 'stable',
    values: { change: change.amount, compared: name(compare) },
    size: change.size,
    figures: [total, previous],
  };
}

function gapFrom({ result, reference }: FactInput): Found | null {
  if (!reference || reference.result.unit !== result.unit) return null;
  if (result.additivity === 'sum' || reference.result.additivity === 'sum') return null;
  const [total, base] = [totalOf(result), totalOf(reference.result)];
  const gap = total !== null && base !== null && differenceOf(total, base, result);
  if (!gap) return null;
  return {
    about: reference.label,
    word: gap.sign > 0 ? 'above' : gap.sign < 0 ? 'below' : 'stable',
    values: { gap: gap.amount, reference: name(reference.label) },
    size: gap.size,
    figures: [total, base],
  };
}

const MONTHS = { year: 12, quarter: 3, month: 1 };
// The periods that are over and that the period asked for does not cut, in order. The value may be unknown.
function periodsOf(series: DataResult | null) {
  if (series?.grouping.kind !== 'time' || series.totalMasked) return [];
  const length = MONTHS[series.grouping.unit];
  // The day in the last time zone to reach it: the one of the data is not known here.
  const today = Temporal.Instant.from(series.source.queriedAt)
    .toZonedDateTimeISO('-12:00')
    .toPlainDate()
    .toString();
  const from = series.period?.from ?? '';
  const end = series.period ? Temporal.PlainDate.from(series.period.to).add({ days: 1 }).toString() : '';
  return marksOf(series).filter(({ key }) => {
    const [, year, quarter, month] = /^(\d{4})(?:-Q([1-4])|-(\d\d))?$/.exec(key) ?? [];
    if (year === undefined) return false;
    const first = quarter ? Number(quarter) * 3 - 2 : Number(month ?? 1);
    const dayOne = (n: number) =>
      `${Number(year) + (n > 12 ? 1 : 0)}-${String(n > 12 ? n - 12 : n).padStart(2, '0')}-01`;
    const [start, next] = [dayOne(first), dayOne(first + length)];
    const cut = (day: string) => start < day && day < next;
    return next <= today && !cut(from) && !cut(end);
  });
}

function trendFrom({ trend }: FactInput): Found | null {
  const recent = periodsOf(trend).slice(-5);
  const [first, last] = [recent[0], recent.at(-1)];
  const values = recent.flatMap(({ value }) => value ?? []);
  if (!first || !last || values.length < 3 || values.length < recent.length) return null;
  const mean = sum(values) / values.length;
  // A part of a mean with negative values has a misleading sign, as for a change.
  if (values.some((value) => value < 0)) return null;
  const middle = (values.length - 1) / 2;
  // From the first value: equal values give exactly 0.
  const slope =
    sum(values.map((value, i) => (i - middle) * (value - (values[0] as number)))) /
    sum(values.map((_, i) => (i - middle) ** 2));
  const steps = values.slice(1).map((value, i) => value - (values[i] as number));
  const [against = 0, ...more] = steps.filter((step) => Math.sign(step) !== Math.sign(slope));
  const largest = Math.max(...steps.map(Math.abs));
  if (more.length > 0 || (against !== 0 && Math.abs(against) >= largest / 2)) return null;
  const pace = slope / mean;
  return {
    about: last.key,
    word: Math.abs(pace) < 0.02 ? 'stable' : pace > 0 ? 'up' : 'down',
    values: {
      pace: percent(slope, mean),
      periods: count(values.length),
      from: period(first.key),
      to: period(last.key),
    },
    size: pace,
    figures: values,
  };
}

function recordFrom({ trend }: FactInput): Found | null {
  const [last, ...before] = periodsOf(trend).reverse();
  if (!trend || !last || last.value === null) return null;
  const figures = [last.value];
  for (const { value } of before) {
    // "For at least so many periods" would say something about a value that is not shown.
    if (value === null) return null;
    if (value >= last.value) break;
    figures.push(value);
  }
  const lower = figures.length - 1;
  if (lower < 3) return null;
  return {
    about: last.key,
    word: 'highest',
    values: {
      value: number(last.value, trend.unit, trend.decimals),
      period: period(last.key),
      periods: count(lower),
    },
    size: lower,
    figures,
  };
}

// The groups of a dimension, the largest first. Null: one of them is masked or missing.
function categoriesOf(result: DataResult): { all: Known[]; named: Known[] } | null {
  if (result.grouping.kind !== 'dimension' || result.totalMasked) return null;
  const marks = marksOf(result);
  const all = marks.flatMap(({ key, label, value }) => (value === null ? [] : [{ key, label, value }]));
  if (all.length < marks.length) return null;
  const named = all.filter(({ key }) => key !== NONE && key !== OTHERS).sort((a, b) => b.value - a.value);
  return { all, named };
}

function rankFrom({ result, self }: FactInput): Found | null {
  const categories = categoriesOf(result);
  // Without the peers that are together in the others, "third of eight" would be false.
  if (!categories || categories.all.some(({ key }) => key === OTHERS)) return null;
  const peers = categories.named;
  const own = peers.find(({ key }) => key === self);
  if (!own || peers.length < 5) return null;
  const higher = peers.filter(({ value }) => value > own.value).length;
  const tied = peers.filter(({ value }) => value === own.value).length;
  if (tied > 2) return null;
  return {
    about: own.key,
    word: higher === 0 ? 'highest' : higher + tied === peers.length ? 'lowest' : null,
    values: { rank: count(higher + 1), of: count(peers.length), tied: count(tied), entity: name(own.label) },
    size: (2 * higher) / (peers.length - 1) - 1,
    figures: peers.map(({ value }) => value),
  };
}

// Null: the groups are not parts of the total.
function partsOf(result: DataResult) {
  const categories = categoriesOf(result);
  const { total, additivity } = result;
  if (!categories || additivity !== 'sum' || total === null || total <= 0) return null;
  const values = categories.all.map(({ value }) => value);
  // The sum of decimal numbers may be above by a hair.
  if (values.some((value) => value < 0) || sum(values) > total * (1 + 1e-9)) return null;
  return { named: categories.named, total, values };
}

function shareFrom({ result }: FactInput): Found | null {
  const parts = partsOf(result);
  const [largest, second] = parts?.named ?? [];
  // Of two equal categories, none is the largest.
  if (!parts || !largest?.value || largest.value === second?.value) return null;
  return {
    about: '',
    word: null,
    values: { category: name(largest.label), share: percent(largest.value, parts.total) },
    size: largest.value / parts.total,
    figures: parts.values,
  };
}

function concentrationFrom({ result }: FactInput): Found | null {
  const parts = partsOf(result);
  if (!parts || parts.named.length < 6) return null;
  let [reached, categories] = [0, 0];
  for (const { value } of parts.named) {
    if (reached >= parts.total / 2) break;
    reached += value;
    categories++;
  }
  if (reached < parts.total / 2 || categories > Math.min(3, parts.named.length / 3)) return null;
  return {
    about: '',
    word: null,
    values: { categories: count(categories), share: percent(reached, parts.total) },
    size: 1 - categories / parts.named.length,
    figures: parts.values,
  };
}

const FINDERS: Record<FactKind, (input: FactInput) => Found | null> = {
  change: changeFrom,
  trend: trendFrom,
  rank: rankFrom,
  share: shareFrom,
  gap: gapFrom,
  record: recordFrom,
  concentration: concentrationFrom,
};

function senseOf(word: Fact['word'], { direction }: DataResult): Fact['sense'] {
  if (word === null || word === 'stable' || direction === 'neutral') return 'neutral';
  const more = word === 'up' || word === 'above' || word === 'highest';
  return more === (direction === 'up-is-good') ? 'good' : 'bad';
}

type Candidate = { fact: Omit<Fact, 'score'>; size: number; few: boolean };
// Every fact of an input, whatever its note.
export function candidatesOf(input: FactInput): Candidate[] {
  const { result, sentence, trend, provisional } = input;
  return KINDS.flatMap((kind): Candidate[] => {
    const found = FINDERS[kind](input);
    if (!found) return [];
    const { about, word, values, size, figures } = found;
    // The sum of huge numbers is not finite, nor is a part of a mean of 0.
    if (!Object.values(values).every((value) => value.kind !== 'number' || Number.isFinite(value.value)))
      return [];
    const { period, grouping } = (kind === 'trend' || kind === 'record' ? trend : result) ?? result;
    const groups = grouping.kind === 'dimension' ? grouping.dimension : grouping.kind;
    // The groups count only for the facts that compare them: a total is the same in every block.
    const by = kind === 'change' || kind === 'gap' ? '' : groups;
    const id = [kind, result.indicator, period?.from, period?.to, by, about].join(':');
    const subject = { name: result.name, sentence };
    const sense = senseOf(word, result);
    return [
      {
        fact: { id, kind, indicator: result.indicator, subject, word, sense, values, provisional },
        size,
        few: result.additivity === 'sum' && figures.some((value) => value < 30),
      },
    ];
  });
}

const FIRST = 5;
const byText = (a: string, b: string) => (a < b ? -1 : Number(a > b));
/** What is worth saying, the best first, whatever the order of the inputs. */
export function factsOf(inputs: readonly FactInput[], angle: Angle): Fact[] {
  const sorted = inputs
    .flatMap(candidatesOf)
    .map(({ fact, size, few }): Fact => ({ ...fact, score: scoreOf(fact, size, few, angle) }))
    .filter(({ score }) => score >= MIN_SCORE)
    .sort(
      (a, b) =>
        b.score - a.score ||
        KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) ||
        byText(a.id, b.id) ||
        byText(JSON.stringify(a), JSON.stringify(b)),
    );
  // The same data in two blocks is said once. Two entities also have the same identifier: nothing in a result
  // tells which one it is about, so their sentences would contradict each other.
  const facts = sorted.filter(({ id }, i) => sorted.findIndex((fact) => fact.id === id) === i);
  const first: Fact[] = [];
  for (const fact of facts) {
    const same = first.filter(({ indicator }) => indicator === fact.indicator).length;
    if (first.length < FIRST && same < 2) first.push(fact);
  }
  // With fewer, one more fact would be the third of its indicator among the first five.
  return first.length < FIRST ? first : [...first, ...facts.filter((fact) => !first.includes(fact))];
}
