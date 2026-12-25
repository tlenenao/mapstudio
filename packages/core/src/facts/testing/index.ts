// Imaginary inputs, and a second way to find each fact: direct, slow, and sharing nothing with the first.
import { byMonth, masked, resultOf } from '../../charts/testing/index.ts';
import type { DataPoint, DataResult } from '../../schema/index.ts';
import type { Fact, FactInput, FactKind } from '../facts.ts';

// `provisional` is a word of both.
type Inputs = Omit<Partial<DataResult>, 'provisional'> &
  Partial<Omit<FactInput, 'result' | 'provisional'>> & { provisional?: boolean | undefined };
export const inputOf = ({
  sentence = null,
  trend = null,
  self = null,
  entity = null,
  reference = null,
  provisional = false,
  ...changes
}: Inputs = {}): FactInput => ({
  result: resultOf(changes),
  sentence,
  trend,
  self,
  entity,
  reference,
  provisional,
});
export const kindsOf = (facts: readonly { kind: FactKind }[]): FactKind[] => facts.map(({ kind }) => kind);

// Months from January 2020, all of them whole and in the past.
export function months(values: (number | null)[], changes: Partial<DataResult> = {}): DataResult {
  const end = Temporal.PlainDate.from('2020-01-01').add({ months: values.length }).subtract({ days: 1 });
  return byMonth(values, { period: { from: '2020-01-01', to: end.toString() }, ...changes });
}

// Park-Miller, exact in a double.
export function random(seed: number) {
  let state = seed;
  const next = (limit: number) => {
    state = (state * 48271) % 2147483647;
    return state % limit;
  };
  return { next, pick: <T>(list: readonly T[]) => list[next(list.length)] as T };
}

export function randomInput(seed: number): FactInput {
  const { next, pick } = random(seed);
  const additivity = pick(['sum', 'sum', 'ratio', 'ratio', 'none'] as const);
  const unit = additivity === 'sum' ? '' : pick(['%', 'j']);
  const direction = pick(['up-is-good', 'down-is-good', 'neutral'] as const);
  const common = { additivity, unit, direction, decimals: pick([0, 1]) };
  const scale = pick([10, 60, 3000]);
  const hole = (point: DataPoint, odds: number): DataPoint => {
    const drawn = next(odds);
    return drawn === 0 ? masked(point.key) : drawn === 1 ? { ...point, value: null } : point;
  };

  const heavy = next(3);
  const drawn = Array.from({ length: pick([3, 5, 6, 8, 12]) }, (_, i): DataPoint => {
    return { key: `G${i}`, label: `Zone ${i}`, value: next(scale) * (i < heavy ? 8 : 1) + next(4) / 10 };
  });
  if (next(3) === 0) drawn.push({ key: '__none__', label: 'Non renseigné', value: next(scale) });
  if (next(3) === 0) drawn.push({ key: '__others__', label: 'Autres', value: next(scale * 3) });
  const sum = drawn.reduce((all, { value }) => all + (value ?? 0), 0);
  const total = additivity === 'sum' ? sum : sum / drawn.length;
  const odds = pick([20, 1000, 1000]);
  const points = drawn.map((point) => hole(point, odds));

  const [start, drift, noise] = [next(scale), next(9) - 3, pick([1, 4, 30])];
  const walk = Array.from({ length: pick([2, 4, 6, 10, 14]) }, (_, i) =>
    Math.max(0, start + drift * i + next(noise) + next(4) / 10),
  );
  const whole = months(walk, common);
  const last = Temporal.PlainDate.from(`2020-01-15`).add({ months: walk.length - 1 });
  const cut = next(4);
  const seriesOdds = pick([12, 1000, 1000]);
  const trend: DataResult = {
    ...whole,
    points: whole.points.map((point) => hole(point, seriesOdds)),
    period: cut === 0 ? { from: '2020-01-01', to: last.toString() } : whole.period,
    source: { ...whole.source, ...(cut === 1 ? { queriedAt: `${last}T10:00:00Z` } : {}) },
  };
  return inputOf({
    ...common,
    points,
    total,
    compare: 'previous-year',
    previousTotal: pick([null, 0, total, next(scale) + 1, total * 1.1]),
    trend: next(5) === 0 ? null : trend,
    self: pick([null, null, null, 'G0', 'G1', 'G2', '__others__']),
    reference:
      next(4) === 0
        ? null
        : {
            label: 'Ensemble',
            result: resultOf({
              ...common,
              total: next(scale),
              unit: pick([unit, unit, unit, 'h']),
              ...pick([{}, {}, {}, { indicator: 'delays@1' }, { period: null }]),
            }),
          },
    provisional: next(4) === 0,
  });
}

export type Plain = { word: Fact['word']; values: Record<string, number | string> };
const plainNumber = (value: number) => Number(value.toFixed(6)) + 0;
export const plainOf = ({ word, values }: Pick<Fact, 'word' | 'values'>): Plain => ({
  word,
  values: Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      value.kind === 'name' ? value.text : value.kind === 'period' ? value.key : plainNumber(value.value),
    ]),
  ),
});

type Expected = Partial<Record<FactKind, Plain>>;
const written = (value: number, { decimals }: DataResult) => Number(value.toFixed(decimals));
export function expectedOf({ result, trend, self, reference }: FactInput): Expected {
  const found: Expected = {};
  const add = (kind: FactKind, word: Fact['word'], values: Plain['values']) => {
    found[kind] = {
      word,
      values: Object.fromEntries(
        Object.entries(values).map(([name, value]) => [
          name,
          typeof value === 'number' ? plainNumber(value) : value,
        ]),
      ),
    };
  };
  const hidden = result.points.filter((point) => point.masked).length;
  const covered = trend?.totalMasked || trend?.points.some((point) => point.masked);
  const total = hidden === 1 || covered ? null : result.total;
  const inPoints = result.unit === '%' && result.additivity !== 'sum';
  const between = (value: number, base: number) => (inPoints ? value - base : (100 * value) / base - 100);
  const worded = <T>(amount: number, more: T, less: T) =>
    Math.abs(amount) < 0.05 ? 'stable' : amount > 0 ? more : less;

  if (total !== null && result.previousTotal && self === null) {
    const amount = between(total, result.previousTotal);
    add('change', worded(amount, 'up' as const, 'down' as const), {
      change: amount,
      compared: result.compare,
    });
  }
  const base = reference?.result.total ?? null;
  if (reference && total !== null && base !== null && result.additivity === 'ratio' && self === null) {
    const same = (['unit', 'indicator', 'period'] as const).every(
      (field) => JSON.stringify(reference.result[field]) === JSON.stringify(result[field]),
    );
    if (same && (inPoints || base > 0)) {
      const amount = between(total, base);
      add('gap', worded(amount, 'above' as const, 'below' as const), {
        gap: amount,
        reference: reference.label,
      });
    }
  }

  const known = result.points.every(({ value }) => value !== null);
  const named = result.points.filter(({ key }) => !key.startsWith('__'));
  const sizes = named.map(({ value }) => value ?? 0).sort((a, b) => b - a);
  const own = named.find(({ key }) => key === self);
  if (own && known && named.length >= 5 && !result.points.some(({ key }) => key === '__others__')) {
    const texts = sizes.map((value) => written(value, result));
    const text = written(own.value ?? 0, result);
    const [first, last] = [texts.indexOf(text), texts.lastIndexOf(text)];
    if (last - first < 2)
      add('rank', first === 0 ? 'highest' : last === sizes.length - 1 ? 'lowest' : null, {
        rank: first + 1,
        of: sizes.length,
        tied: last - first + 1,
        entity: own.label,
      });
  }
  if (known && result.additivity === 'sum' && total) {
    const whole = total;
    const breakdown = result.grouping.kind === 'dimension' ? result.grouping.name : '';
    // As a donut: tenths of a percent, one more for the largest remainders, so that they add up to 1,000.
    const tenths = new Map<string, number>();
    const exact = result.points.map(({ key, value }) => ({ key, tenths: (1000 * (value ?? 0)) / whole }));
    for (const { key, tenths: part } of exact) tenths.set(key, Math.floor(part));
    const left = 1000 - [...tenths.values()].reduce((a, b) => a + b, 0);
    for (const { key } of exact.toSorted((a, b) => (b.tenths % 1) - (a.tenths % 1)).slice(0, left))
      tenths.set(key, (tenths.get(key) ?? 0) + 1);
    // Beyond eight parts, no chart writes them.
    const part = (key = '') => (result.points.length > 8 ? undefined : (tenths.get(key) ?? 0) / 10);
    const unknown = result.points.find(({ key }) => key === '__none__')?.value ?? 0;
    const [largest = 0, second = 0] = sizes;
    const others = result.points.find(({ key }) => key === '__others__')?.value ?? null;
    const filled = result.points.filter(({ value }) => written(value ?? 0, result) > 0);
    if (written(largest, result) > written(Math.max(second, unknown), result) && filled.length >= 2)
      add('share', null, {
        category: named.find(({ value }) => value === largest)?.label ?? '',
        share: part(named.find(({ value }) => value === largest)?.key) ?? (100 * largest) / whole,
        breakdown,
        ...(self !== null && { among: 'tous territoires confondus' }),
        ...(others !== null && written(others, result) >= written(largest, result)
          ? { shown: sizes.length }
          : {}),
      });
    // Every group of one, two or three categories.
    const best = [1, 2, 3].map((size) => {
      const sums = (from: number, left: number): number[] =>
        left === 0
          ? [0]
          : sizes.flatMap((value, i) => (i < from ? [] : sums(i + 1, left - 1).map((rest) => value + rest)));
      return Math.max(0, ...sums(0, size));
    });
    const count = best.findIndex((reached) => reached >= whole / 2) + 1;
    if (count > 1 && sizes.length >= 6 && count * 3 <= sizes.length)
      add('concentration', null, {
        categories: count,
        share: (100 * (best[count - 1] ?? 0)) / whole,
        breakdown,
        ...(self !== null && { among: 'tous territoires confondus' }),
      });
  }

  const secret = result.totalMasked || hidden === 1 || result.previousTotal === null;
  if (trend?.period && !secret) {
    const { to } = trend.period;
    const past = trend.points.filter(({ key }) => {
      const end = Temporal.PlainDate.from(`${key}-01`).add({ months: 1 }).subtract({ days: 1 }).toString();
      return end <= to && end < trend.source.queriedAt.slice(0, 10);
    });
    const recent = past.slice(-5);
    const y = recent.flatMap(({ value }) => value ?? []);
    const n = y.length;
    const all = y.reduce((a, b) => a + b, 0);
    if (n >= 3 && n === recent.length && all > 0) {
      const sumX = (n * (n - 1)) / 2;
      const sumXX = ((n - 1) * n * (2 * n - 1)) / 6;
      const sumXY = y.reduce((sum, value, x) => sum + x * value, 0);
      const slope = (n * sumXY - sumX * all) / (n * sumXX - sumX * sumX);
      const pace = (100 * slope * n) / all;
      const steps = y.slice(1).map((value, i) => value - (y[i] ?? 0));
      const against = steps.filter((step) => step !== 0 && step * slope <= 0);
      const largest = Math.max(...steps.map(Math.abs));
      const oneWay =
        against.length === 0 || (against.length === 1 && 2 * Math.abs(against[0] ?? 0) < largest);
      const near = (n * (Math.max(...y) - Math.min(...y))) / all < 0.05;
      if (oneWay && (near || Math.abs(pace) >= 2))
        add('trend', Math.abs(pace) < 2 ? 'stable' : pace > 0 ? 'up' : 'down', {
          pace,
          periods: n,
          from: recent[0]?.key ?? '',
          to: recent.at(-1)?.key ?? '',
        });
    }
    const top = past.at(-1);
    if (top && top.value !== null) {
      const { value } = top;
      const stop = past.findLastIndex(
        (point, i) =>
          i < past.length - 1 &&
          (point.value === null || written(point.value, trend) >= written(value, trend)),
      );
      const count = past.length - 2 - stop;
      if (count >= 3 && past[stop]?.value !== null)
        add('record', 'highest', { value, period: top.key, periods: count });
    }
  }
  return found;
}
