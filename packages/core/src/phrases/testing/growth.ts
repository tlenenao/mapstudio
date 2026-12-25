// How many times longer a text eight times longer takes: about 8 when the time is linear, 64 when it is quadratic.
// The best of several runs, as another program may slow one of them down. Below a millisecond, only noise.
export function growthOf(read: (text: string) => unknown, piece: string): number {
  const best = (length: number) => {
    const text = piece.repeat(Math.ceil(length / piece.length));
    const runs = Array.from({ length: 5 }, () => {
      const start = Date.now();
      read(text);
      return Date.now() - start;
    });
    return Math.max(1, ...[Math.min(...runs)]);
  };
  best(4000);
  return best(32_000) / best(4000);
}
