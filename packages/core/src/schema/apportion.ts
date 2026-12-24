// Largest remainder: whole shares in proportion to the weights, that add up to `total`.
// Without any weight above zero there is no proportion: every share is `minimum`, whatever the total.
export function apportion(weights: readonly number[], total: number, minimum = 0): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const free = total - minimum * weights.length;
  if (free < 0) throw new RangeError('total too small');
  if (sum <= 0) return weights.map(() => minimum);
  const exact = weights.map((weight) => (weight * free) / sum);
  const shares = exact.map(Math.floor);
  const missing = free - shares.reduce((a, b) => a + b, 0);
  const byRemainder = exact.map((value, i) => ({ i, rest: value - Math.floor(value) }));
  byRemainder.sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of byRemainder.slice(0, missing)) shares[i] = (shares[i] ?? 0) + 1;
  return shares.map((share) => share + minimum);
}
