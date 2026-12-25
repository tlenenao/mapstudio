// From d3-array 3.2.5, by Mike Bostock, under the licence in d3-array.LICENSE.txt: these are all that is used, and the
// build keeps much more of the package.

// The step of about `count` values, one, two or five times a power of ten, and the first and last multiples of it
// from `low` to `high`. A step under one is written as minus its inverse, which is exact.
function stepsOf(low: number, high: number, count: number): [first: number, last: number, step: number] {
  const step = (high - low) / count;
  const power = Math.floor(Math.log10(step));
  const error = step / 10 ** power;
  const factor = error >= Math.sqrt(50) ? 10 : error >= Math.sqrt(10) ? 5 : error >= Math.sqrt(2) ? 2 : 1;
  const inverse = power < 0 ? 10 ** -power / factor : 0;
  const size = 10 ** power * factor;
  const at = (i: number) => (inverse ? i / inverse : i * size);
  let [first, last] = [low, high].map((end) => Math.round(inverse ? end * inverse : end / size)) as [
    number,
    number,
  ];
  if (at(first) < low) first++;
  if (at(last) > high) last--;
  return last < first && count < 2 ? stepsOf(low, high, count * 2) : [first, last, inverse ? -inverse : size];
}

/** The distance between about `count` round values, from `low` to `high`. */
export function tickStep(low: number, high: number, count: number): number {
  const [, , step] = stepsOf(low, high, count);
  return step < 0 ? 1 / -step : step;
}

/** About `count` round values, from `low` to `high`, which is higher. */
export function ticks(low: number, high: number, count: number): number[] {
  const [first, last, step] = stepsOf(low, high, count);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) =>
    step < 0 ? (first + i) / -step : (first + i) * step,
  );
}

/**
 * The value under which this share of the values are, between two of them if need be. What is not a number does not
 * count. Zero without values.
 */
export function quantile(values: readonly number[], share: number): number {
  const sorted = values.filter((value) => !Number.isNaN(value)).sort((a, b) => a - b);
  const place = (sorted.length - 1) * share;
  const before = sorted[Math.floor(place)] ?? 0;
  const after = sorted[Math.floor(place) + 1] ?? before;
  return before + (after - before) * (place - Math.floor(place));
}
