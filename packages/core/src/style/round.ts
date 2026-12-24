// A share of the narrower of the two classes that a limit separates.
const MOVE = 0.05;

// To the next number with so many digits. Never down: the features on a limit are in the class below it, and most
// limits are the value of a feature.
function up(value: number, digits: number): number {
  const nearest = Number(value.toPrecision(digits));
  if (nearest >= value) return nearest + 0;
  const power = Number(value.toExponential().split('e')[1]);
  return Number((nearest + 10 ** (power - digits + 1)).toPrecision(digits)) + 0;
}

/**
 * Limits between classes, rounded up to as few digits as possible, from 2 to 4, that stay distinct, below the highest
 * value, and close to what they were. The same limits if there are none. No class is emptied when each limit is the
 * value of a feature. `limits`: distinct, in order, from `min` included to `max` excluded.
 */
export function roundLimits(limits: readonly number[], min: number, max: number): number[] {
  const all = [min, ...limits, max];
  // A limit on the lowest value makes a class of it, which has no width.
  const width = (i: number) => (all[i + 1] as number) - (all[i] as number) || Number.POSITIVE_INFINITY;
  for (const digits of [2, 3, 4]) {
    const rounded = limits.map((limit) => up(limit, digits));
    const close = (value: number, i: number) =>
      value - (limits[i] as number) <= MOVE * Math.min(width(i), width(i + 1));
    if (rounded.every(close)) return rounded;
  }
  return [...limits];
}
