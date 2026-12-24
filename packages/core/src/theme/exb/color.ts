type Color = { hex: string } | { hex: null; problem: 'missing' | 'transparent' };

const SEPARATOR = String.raw`(?:\s*,\s*|\s+)`;
const RGB = new RegExp(
  String.raw`^rgba?\(\s*(\d{1,3})${SEPARATOR}(\d{1,3})${SEPARATOR}(\d{1,3})(?:\s*[,/]\s*(\d*\.?\d+)(%?))?\s*\)$`,
  'i',
);

/** A colour of a theme, written again and never passed on as it came. */
export function readColor(value: unknown): Color {
  // The limit of length comes first: it also bounds the time of the expressions.
  const text = typeof value === 'string' && value.length <= 64 ? value.trim().toLowerCase() : '';
  if (/^#[0-9a-f]{6}$/.test(text)) return { hex: text };
  if (/^#[0-9a-f]{3}$/.test(text)) return { hex: text.replace(/[0-9a-f]/g, '$&$&') };
  if (text === 'transparent') return { hex: null, problem: 'transparent' };
  const [, red, green, blue, alpha = '1', percent] = RGB.exec(text) ?? [];
  const channels = [red, green, blue].map(Number);
  // Also when nothing was read: `Number(undefined)` is not a number.
  if (!channels.every((channel) => channel <= 255)) return { hex: null, problem: 'missing' };
  if (Number(alpha) < (percent ? 100 : 1)) return { hex: null, problem: 'transparent' };
  return { hex: `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}` };
}

/** `#rgb`, `#rrggbb`, `rgb()` or an opaque `rgba()`, as `#rrggbb`. Null for anything else. */
export const parseColor = (text: string): string | null => readColor(text).hex;
