/**
 * The layers of a map, or of one group, from the bottom to the top. `layers`: as in the web map, then the added ones.
 * Those that have a setting share their own places, in the order of the settings. The others stay where they are.
 * `rank`: of the setting of a layer. Under zero: it has none.
 */
export function inOrder<T>(layers: readonly T[], rank: (layer: T) => number): T[] {
  const set = layers.filter((layer) => rank(layer) >= 0).sort((a, b) => rank(a) - rank(b));
  return layers.map((layer) => (rank(layer) < 0 ? layer : (set.shift() as T)));
}
