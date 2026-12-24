// A share of the narrower of the two classes that a limit separates. Without it, rounding emptied one class or more
// in 18 % of random layers of ten features, and put one feature in ten in another class.
const MOVE = 0.05;

/**
 * Limits between classes with as few digits as possible, from 2 to 4, that stay distinct, between the lowest and the
 * highest value, and close to what they were. The same limits if there are none. A limit on the lowest value makes a
 * class of it: it stays.
 */
export function roundLimits(limits: readonly number[], min: number, max: number): number[] {
  const all = [min, ...limits, max];
  const width = (i: number) => (all[i + 1] as number) - (all[i] as number) || Number.POSITIVE_INFINITY;
  for (const digits of [2, 3, 4]) {
    const rounded = limits.map((limit) => Number(limit.toPrecision(digits)) + 0);
    const kept = rounded.every((value, i) => {
      const limit = limits[i] as number;
      const before = i === 0 ? min : (rounded[i - 1] as number);
      return (
        (value > before || (i === 0 && value === min && limit === min)) &&
        value < max &&
        Math.abs(value - limit) <= MOVE * Math.min(width(i), width(i + 1))
      );
    });
    if (kept) return rounded;
  }
  return [...limits];
}
