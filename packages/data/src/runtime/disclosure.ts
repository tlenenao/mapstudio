/**
 * Which counts to hide (ADR-53). A count from 1 up to `threshold` - 1 is hidden, zero is shown.
 * `total`: the total must be hidden too.
 *
 * A single hidden count would be the total minus the others, so more are hidden, the smallest first, until
 * the hidden ones tell nothing: at least two, together worth publishing, and neither all 1 nor all `threshold` - 1.
 * Those two last cases would give every value away: zeros are shown, so a hidden count is never 0.
 *
 * `of`: what each count is a part of, when a reader may know it: the denominators of a rate.
 */
export function disclose(
  counts: readonly number[],
  threshold: number,
  of?: readonly number[],
): { hidden: ReadonlySet<number>; total: boolean } {
  if (of) return discloseShares(counts, threshold, of);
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

/**
 * The same for the counts of a rate and for what is left of its denominators, judged together. Adding the smallest
 * ones, or only as many as needed, would be a clue: a reader who knows the denominators would try each value. So
 * the groups are hidden by blocks that only depend on the denominators: two or more that follow each other by size.
 * Groups at 0 or 100 % are in no block: they are shown, unless their denominator is hidden.
 */
function discloseShares(counts: readonly number[], threshold: number, of: readonly number[]) {
  const parts = [counts, counts.map((count, index) => (of[index] as number) - count)];
  const sumOf = (values: readonly number[]) => values.reduce((sum, count) => sum + count, 0);
  const small = (count: number) => count > 0 && count < threshold;
  const ofAll = disclose(of, threshold);
  const total = ofAll.total || parts.some((part) => small(sumOf(part)));
  const sizeOf = (index: number) => of[index] as number;
  const blocks: number[][] = [];
  const inBlocks = [...counts.keys()].filter(
    (index) => ofAll.hidden.has(index) || parts.every((part) => part[index] !== 0),
  );
  for (const index of inBlocks.sort((a, b) => sizeOf(a) - sizeOf(b))) {
    const block = blocks.at(-1);
    // Equal denominators stay together: nothing else tells them apart.
    if (block && (block.length < 2 || sizeOf(block.at(-1) as number) === sizeOf(index))) block.push(index);
    else blocks.push([index]);
  }
  if (blocks.length > 1 && blocks.at(-1)?.length === 1) blocks.at(-2)?.push(...(blocks.pop() as number[]));
  const isSmall = (index: number) =>
    ofAll.hidden.has(index) || parts.some((part) => small(part[index] as number));
  const hidden = new Set(blocks.filter((block) => block.some(isSmall)).flat());
  if (hidden.size === 0) return { hidden, total };
  // Only judges what a reader can work out too: the sum of what is hidden, which must leave a choice. A hidden
  // count is known not to be 0, unless its denominator is hidden.
  const safe = () => {
    const least = [...hidden].filter((index) => !ofAll.hidden.has(index)).length;
    return (
      hidden.size > 1 &&
      parts.every((part) => {
        const sum = sumOf([...hidden].map((index) => part[index] as number));
        return sum >= threshold && sum > least;
      })
    );
  };
  while (!safe()) {
    const next = blocks.find(([first]) => !hidden.has(first as number));
    // What stays visible beside a hidden total would tell that nothing was enough.
    if (!next) return { hidden: new Set(counts.keys()), total: true };
    for (const index of next) hidden.add(index);
  }
  return { hidden, total };
}
