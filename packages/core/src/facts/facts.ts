import { changeOf, formatNumber } from '../charts/numbers.ts';
import { partsOf as chartPartsOf, MAX_PARTS, marksOf, NONE, OTHERS, share } from '../charts/points.ts';
import type { DataResult } from '../schema/index.ts';
import { type Angle, MIN_SCORE, scoreOf } from './score.ts';

// At equal notes, the first of this list comes first.
const KINDS = ['change', 'trend', 'rank', 'share', 'gap', 'record', 'concentration'] as const;
export type FactKind = (typeof KINDS)[number];
export type FactValue =
  | { kind: 'number'; value: number; unit: string; decimals: number }
  | { kind: 'name'; text: string }
  | { kind: 'count'; value: number }
  | { kind: 'period'; key: string };
export type Sentence = { subject: string; plural: boolean };
export type Fact = {
  // Unique among the facts given together; it does not depend on the values.
  id: string;
  kind: FactKind;
  indicator: string;
  subject: { name: string; sentence: Sentence | null };
  word: 'up' | 'down' | 'stable' | 'above' | 'below' | 'highest' | 'lowest' | null;
  sense: 'good' | 'bad' | 'neutral';
  // Raw, but a share that a donut rounds: the reader of a fact rounds and writes. By kind:
  // change: change, compared (the `compare` of the result); trend: pace (for each period), periods, from, to;
  // rank: rank, of, tied (how many have this rank), entity; gap: gap, reference; share: category, share, breakdown (the
  // name of the dimension), and shown (how many categories are named) when "Autres" may hold a larger one: say
  // "among the categories shown"; record: value, period, periods (how many before it are lower);
  // concentration: categories, share, breakdown. `among`, of a share or a concentration: the parts are those of
  // everything, on the page of one entity. Never write it as "the fewest": "Autres" may hold larger ones.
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
  // The one that the data are about, if any: it only tells the facts of two entities apart.
  entity: string | null;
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
const hidesTotal = ({ totalMasked, points }: DataResult) =>
  totalMasked || points.filter(({ masked }) => masked).length === 1;
// `result` and `trend` are cut in two ways: each could give what the other masks. A total may be that of a masked
// period, or give it by subtraction; the last periods may be the total, or the one before, that is masked.
const totalOf = ({ result, trend }: FactInput): number | null =>
  hidesTotal(result) || trend?.totalMasked || trend?.points.some(({ masked }) => masked)
    ? null
    : result.total;
// A comparison without a value may be a masked one.
const seriesOf = ({ result, trend }: FactInput): DataResult | null =>
  hidesTotal(result) || result.previousTotal === null ? null : trend;

// As the page writes them: two values that are written the same are equal. Writing is slow, so not when they are
// too far apart: by one unit of the last decimal, or by a thousandth for the huge ones, in scientific notation.
const sameIn =
  ({ decimals }: DataResult) =>
  (a: number, b: number) =>
    Math.abs(a - b) <= Math.max(10 ** -decimals, Math.abs(a) / 1000) &&
    formatNumber(a, { decimals, unit: '' }) === formatNumber(b, { decimals, unit: '' });

// `sign` is that of the difference as it is written: 0 when it is written 0, as beside a key figure.
function differenceOf(value: number, base: number, { additivity, unit }: DataResult) {
  const written = changeOf(value, base, additivity, unit);
  if (!written) return null;
  const points = written.unit === 'point';
  const amount = points ? value - base : ((value - base) / base) * 100;
  return { sign: Math.sign(written.amount), amount: number(amount, written.unit, 1), size: amount / 100 };
}

function changeFrom(input: FactInput): Found | null {
  const { result, self } = input;
  const total = totalOf(input);
  const { previousTotal: previous, compare } = result;
  // Among its peers, the total is not that of the entity.
  if (self !== null || total === null || !previous) return null;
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

// Only between ratios: a count of one entity is below that of all of them by construction.
const comparable = (a: DataResult, b: DataResult) =>
  a.additivity === 'ratio' &&
  b.additivity === 'ratio' &&
  a.indicator === b.indicator &&
  a.unit === b.unit &&
  a.period?.from === b.period?.from &&
  a.period?.to === b.period?.to;
function gapFrom(input: FactInput): Found | null {
  const { result, reference, self } = input;
  if (self !== null || !reference || !comparable(result, reference.result)) return null;
  const total = totalOf(input);
  const base = hidesTotal(reference.result) ? null : reference.result.total;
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

function trendFrom(input: FactInput): Found | null {
  const recent = periodsOf(seriesOf(input)).slice(-5);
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
  const [against = 0, ...more] = steps.filter((step) => step !== 0 && Math.sign(step) !== Math.sign(slope));
  const largest = Math.max(...steps.map(Math.abs));
  if (more.length > 0 || (against !== 0 && Math.abs(against) >= largest / 2)) return null;
  const pace = slope / mean;
  const stable = Math.abs(pace) < 0.02;
  // "Stable" would be read as false beside the last value, or beside a record.
  if (stable && (Math.max(...values) - Math.min(...values)) / mean >= 0.05) return null;
  return {
    about: last.key,
    word: stable ? 'stable' : pace > 0 ? 'up' : 'down',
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

function recordFrom(input: FactInput): Found | null {
  const trend = seriesOf(input);
  const [last, ...before] = periodsOf(trend).reverse();
  if (!trend || !last || last.value === null) return null;
  const same = sameIn(trend);
  const figures = [last.value];
  for (const { value } of before) {
    // "For at least so many periods" would say something about a value that is not shown.
    if (value === null) return null;
    if (value >= last.value || same(value, last.value)) break;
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
function categoriesOf(result: DataResult): { all: Known[]; named: Known[]; breakdown: FactValue } | null {
  if (result.grouping.kind !== 'dimension' || result.totalMasked) return null;
  const marks = marksOf(result);
  const all = marks.flatMap(({ key, label, value }) => (value === null ? [] : [{ key, label, value }]));
  if (all.length < marks.length) return null;
  const named = all.filter(({ key }) => key !== NONE && key !== OTHERS).sort((a, b) => b.value - a.value);
  return { all, named, breakdown: name(result.grouping.name) };
}

function rankFrom({ result, self }: FactInput): Found | null {
  const categories = categoriesOf(result);
  // Without the peers that are together in the others, "third of eight" would be false.
  if (!categories || categories.all.some(({ key }) => key === OTHERS)) return null;
  const peers = categories.named;
  const own = peers.find(({ key }) => key === self);
  if (!own || peers.length < 5) return null;
  const same = sameIn(result);
  const tied = peers.filter(({ value }) => same(value, own.value)).length;
  const higher = peers.filter(({ value }) => value > own.value && !same(value, own.value)).length;
  if (tied > 2) return null;
  return {
    about: own.key,
    word: higher === 0 ? 'highest' : higher + tied === peers.length ? 'lowest' : null,
    values: { rank: count(higher + 1), of: count(peers.length), tied: count(tied), entity: name(own.label) },
    size: (2 * higher) / (peers.length - 1) - 1,
    figures: peers.map(({ value }) => value),
  };
}

// Null: the groups are not parts of the total, or one of them is all of it.
function partsOf(input: FactInput) {
  const { result } = input;
  const categories = categoriesOf(result);
  const total = totalOf(input);
  if (!categories || result.additivity !== 'sum' || total === null || total <= 0) return null;
  const values = categories.all.map(({ value }) => value);
  // The sum of decimal numbers may be above by a hair.
  if (values.some((value) => value < 0) || sum(values) > total * (1 + 1e-9)) return null;
  const same = sameIn(result);
  if (values.filter((value) => !same(value, 0)).length < 2) return null;
  const others = categories.all.find(({ key }) => key === OTHERS)?.value;
  const unknown = categories.all.find(({ key }) => key === NONE)?.value;
  const { named, breakdown } = categories;
  return { named, breakdown, others, unknown, total, values, same };
}

// A donut rounds its parts so that they add up to 100: where one can be drawn, the same figure as it writes.
function shareOf({ key, value }: Known, result: DataResult, total: number): FactValue {
  const marks = marksOf(result);
  const whole = total - sum(marks.map((mark) => mark.value ?? 0)) <= total * 1e-9;
  const drawn = whole && share(MAX_PARTS)({ result }).length === 0;
  const parts = drawn ? chartPartsOf(marks, total) : null;
  const tenths = parts?.[marks.findIndex((mark) => mark.key === key)]?.tenths ?? 0;
  // 0 or 100 would be said of a share that is only near.
  return tenths > 0 && tenths < 1000 ? number(tenths / 10, '%', 1) : percent(value, total);
}
function shareFrom(input: FactInput): Found | null {
  const parts = partsOf(input);
  const [largest, second] = parts?.named ?? [];
  // Of two equal categories, none is the largest.
  if (!parts || !largest || parts.same(largest.value, second?.value ?? 0)) return null;
  const { others, unknown, same } = parts;
  const asLarge = (value: number | undefined) =>
    value !== undefined && (value > largest.value || same(value, largest.value));
  // What is not known may be of any category. It is never masked here: nothing is said then.
  if (asLarge(unknown)) return null;
  return {
    about: '',
    word: null,
    values: {
      category: name(largest.label),
      share: shareOf(largest, input.result, parts.total),
      breakdown: parts.breakdown,
      ...(asLarge(others) ? { shown: count(parts.named.length) } : {}),
      ...among(input),
    },
    size: largest.value / parts.total,
    figures: parts.values,
  };
}

function concentrationFrom(input: FactInput): Found | null {
  const parts = partsOf(input);
  if (!parts || parts.named.length < 6) return null;
  let [reached, categories] = [0, 0];
  for (const { value } of parts.named) {
    if (reached >= parts.total / 2) break;
    reached += value;
    categories++;
  }
  // One category: the share says it.
  if (categories < 2 || reached < parts.total / 2 || categories > Math.min(3, parts.named.length / 3))
    return null;
  return {
    about: '',
    word: null,
    values: {
      categories: count(categories),
      share: percent(reached, parts.total),
      breakdown: parts.breakdown,
      ...among(input),
    },
    size: 1 - categories / parts.named.length,
    figures: parts.values,
  };
}

// On the page of one entity, "of the total" would be read as of its own.
const among = ({ self }: FactInput) => (self === null ? {} : { among: name('tous territoires confondus') });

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
  const { result, sentence, trend, entity, provisional } = input;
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
    const id = [kind, result.indicator, entity, period?.from, period?.to, by, about].join(':');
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
// A page is written again at each of its changes, most often from the same inputs. The angle comes after.
const known = new WeakMap<FactInput, Candidate[]>();
function knownOf(input: FactInput): Candidate[] {
  const found = known.get(input) ?? candidatesOf(input);
  known.set(input, found);
  return found;
}
/** The last months may fall in a year that rises: only the season does. */
const isDenied = ({ fact }: Candidate, all: readonly Candidate[]) =>
  fact.kind === 'trend' &&
  fact.word !== 'stable' &&
  all.some(
    ({ fact: { kind, indicator, word } }) =>
      kind === 'change' && indicator === fact.indicator && word !== fact.word,
  );
const byText = (a: string, b: string) => (a < b ? -1 : Number(a > b));
/** What is worth saying, the best first, whatever the order of the inputs, which must not change afterwards. */
export function factsOf(inputs: readonly FactInput[], angle: Angle): Fact[] {
  const all = inputs.flatMap(knownOf);
  const sorted = all
    .filter((one) => !isDenied(one, all))
    // From 1 to 0 is no trend: a count this small moves by chance.
    .filter(({ fact, few }) => fact.kind !== 'trend' || !few)
    .map(({ fact, size, few }): Fact => ({ ...fact, score: scoreOf(fact, size, few, angle) }))
    .filter(({ score }) => score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || byText(a.id, b.id));
  // The same data in two blocks is said once.
  const facts = sorted.filter(({ id }, i) => sorted.findIndex((fact) => fact.id === id) === i);
  const first: Fact[] = [];
  for (const fact of facts) {
    const same = first.filter(({ indicator }) => indicator === fact.indicator).length;
    if (first.length < FIRST && same < 2) first.push(fact);
  }
  // With fewer, one more fact would be the third of its indicator among the first five.
  return first.length < FIRST ? first : [...first, ...facts.filter((fact) => !first.includes(fact))];
}
