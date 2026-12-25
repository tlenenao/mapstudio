import { quantileSorted } from 'd3-array';

export type Classes = {
  // Between two classes, going up: a value on a limit is in the class above.
  limits: number[];
  classOf(value: number): number;
};
/**
 * At most `count` classes with about as many different values in each, and none empty: a value that comes back often,
 * like zero, does not take them all. Their limits have two significant digits, or more when two would put different values in a single class.
 */
export function classesFor(values: readonly number[], count: number): Classes {
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  // Halves: the difference of two huge values would not be finite.
  const quantiles = Array.from(
    { length: count - 1 },
    (_, i) =>
      2 *
      (quantileSorted(
        sorted.map((value) => value / 2),
        (i + 1) / count,
      ) ?? 0),
  );
  const [first, last] = [sorted[0] ?? 0, sorted.at(-1) ?? 0];
  const limits: number[] = [];
  // 17 digits write any number exactly. The last value is a limit in case the quantiles are all the lowest one.
  for (let digits = 2; count > 1 && digits <= 17 && limits.length === 0 && first < last; digits++) {
    for (const quantile of digits < 17 ? quantiles : [last]) {
      const limit = Number(quantile.toPrecision(digits));
      const below = limits.at(-1) ?? Number.NEGATIVE_INFINITY;
      // At least one value on each side, up to the limits beside it.
      if (limit <= last && sorted.some((value) => value >= below && value < limit)) limits.push(limit);
    }
  }
  return { limits, classOf: (value) => limits.filter((limit) => limit <= value).length };
}
