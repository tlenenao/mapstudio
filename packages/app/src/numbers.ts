/** As it is written in French. Null: not a number. */
export function numberIn(text: string): number | null {
  const plain = text.replace(/\s/g, '').replace(',', '.');
  return /^[-−]?\d{1,15}(\.\d{1,6})?$/.test(plain) ? Number(plain.replace('−', '-')) : null;
}
const format = new Intl.NumberFormat('fr-FR', { maximumSignificantDigits: 15, useGrouping: false });
/** What `numberIn` reads. */
export const decimal = (value: number): string => format.format(value);
