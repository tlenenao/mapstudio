/** What the key figures and the forms of chart with a target share: neither loads the other. */
import type { DataResult, PageTheme } from '../schema/index.ts';
import { readable } from '../theme/colors.ts';
import { formatNumber } from './numbers.ts';

// As for the values of a chart: beyond, a difference or a margin would not be a number.
export const isTooLarge = (value: number | null | undefined) => Math.abs(value ?? 0) > 1e300;

// On the paper, and on the panel that may be behind the block.
export const onPage = ({ colors }: PageTheme, color: string): string =>
  readable(readable(color, colors.surface, 3), colors.background, 3);

// Around a line that crosses marks of any colour.
export const HALO = 0.25;
// What a person typed keeps its own decimals: it is not a measure. At most 6, as in an indicator.
export function formatTarget(value: number, { decimals, unit }: DataResult): string {
  let own = decimals;
  while (own < 6 && Number(value.toFixed(own)) !== value) own++;
  return formatNumber(value, { decimals: own, unit: unit === '%' ? '%' : '' });
}
