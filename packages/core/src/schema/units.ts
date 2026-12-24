export type Unit = 'mm' | 'px' | 'pt';

// CSS definition: 1 in = 25.4 mm = 96 px = 72 pt.
const PER_INCH: Record<Unit, number> = { mm: 25.4, px: 96, pt: 72 };

export function convert(value: number, from: Unit, to: Unit): number {
  return from === to ? value : (value * PER_INCH[to]) / PER_INCH[from];
}
