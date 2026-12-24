/**
 * Which counts to hide (ADR-53). A count from 1 up to `threshold` - 1 is hidden, zero is shown.
 * `total`: the total must be hidden too.
 *
 * A single hidden count would be the total minus the others, so more are hidden, the smallest first, until
 * the hidden ones tell nothing: at least two, together worth publishing, and neither all 1 nor all `threshold` - 1.
 * Those two last cases would give every value away: zeros are shown, so a hidden count is never 0.
 */
export function disclose(
  counts: readonly number[],
  threshold: number,
): { hidden: ReadonlySet<number>; total: boolean } {
  const small = (count: number) => count > 0 && count < threshold;
  const total = counts.reduce((sum, count) => sum + count, 0);
  const hidden = new Set(counts.flatMap((count, index) => (small(count) ? [index] : [])));
  if (hidden.size === 0) return { hidden, total: small(total) };
  const others = counts
    .map((count, index) => ({ count, index }))
    .filter(({ count }) => count >= threshold)
    .sort((a, b) => a.count - b.count);
  const safe = () => {
    const values = [...hidden].map((index) => counts[index] as number);
    return (
      values.length > 1 &&
      values.reduce((sum, count) => sum + count, 0) >= threshold &&
      !values.every((count) => count === 1) &&
      !values.every((count) => count === threshold - 1)
    );
  };
  while (!safe()) {
    const smallest = others[0]?.count;
    if (smallest === undefined) return { hidden, total: true };
    // Equal counts go together: choosing one of them by its position would be a clue.
    while (others[0]?.count === smallest) hidden.add((others.shift() as { index: number }).index);
  }
  return { hidden, total: false };
}
