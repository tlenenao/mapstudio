import { convert } from '@mapstudio/core';

export type PrintFormat = 'pdf' | 'svg' | 'png';
export type Size = { widthMm: number; heightMm: number };

/** The service takes whole pixels only. */
export const pixelsOf = (mm: number, dpi: number): number => Math.round((mm / 25.4) * dpi);

const START: Record<PrintFormat, RegExp> = {
  pdf: /^%PDF-/,
  svg: /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*|<!DOCTYPE\s+svg[^[>]*(?:\[[^\]]*\]\s*)?>\s*)*<svg[\s>]/i,
  png: /^.PNG\r\n/,
};
/** Whether it is the file that was asked, and not a page or an error. */
export const isOfFormat = (text: string, format: PrintFormat): boolean => START[format].test(text);

const END: Record<PrintFormat, RegExp> = {
  // The specification wants it within the last 1024 bytes.
  pdf: /%%EOF[\s\S]{0,1024}$/,
  svg: /(?:<\/svg\s*|\/)>\s*(?:<!--[\s\S]*?-->\s*)*$/i,
  png: /IEND[\s\S]{4}$/,
};
/** Whether it came whole: a file cut on its way still has its start. */
export const isWhole = (text: string, format: PrintFormat): boolean => END[format].test(text.slice(-2048));

/** One character for each byte, whatever the file is. */
export const readable = (bytes: Uint8Array): string => new TextDecoder('latin1').decode(bytes);

// The largest map of the trials: 18 MB once unpacked.
const MAX_UNPACKED = 128 * 1024 * 1024;
/** The parts of a PDF, unpacked: its page, and what is written about it, may be in one. Null: too large to be read. */
export async function unpacked(bytes: Uint8Array, text = readable(bytes)): Promise<string[] | null> {
  const parts: string[] = [];
  let total = 0;
  for (const { index, 0: start } of text.matchAll(/(?<!end)stream\r?\n/g)) {
    const from = index + start.length;
    // The sign of a zlib stream.
    if (text[from] !== 'x') continue;
    const end = text.indexOf('endstream', from);
    const packed = bytes.slice(from, end < 0 ? undefined : end);
    const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    let part = '';
    try {
      for (let read = await reader.read(); !read.done; read = await reader.read()) {
        total += read.value.length;
        if (total > MAX_UNPACKED) {
          reader.cancel().catch(() => {});
          return null;
        }
        part += readable(read.value);
      }
    } catch {
      // The end of the line after the data, or a picture that only looks like one: what was read counts.
    }
    parts.push(part);
  }
  return parts;
}

const number = String.raw`\s*(-?[\d.]+)`;
const BOX = new RegExp(String.raw`/MediaBox\s*\[${number}\s${number}\s${number}\s${number}\s*\]`);
const lengthOf = (tag: string, name: string): number | null => {
  const [, value, unit = ''] =
    new RegExp(String.raw`\s${name}\s*=\s*["']\s*([\d.]+)\s*(\w*)\s*["']`).exec(tag) ?? [];
  if (value === undefined) return null;
  const px = 25.4 / 96;
  const all: Record<string, number> = { '': px, px, in: 25.4, cm: 10, mm: 1, pt: 25.4 / 72 };
  const factor = Object.hasOwn(all, unit) ? all[unit] : undefined;
  return factor === undefined ? null : Number(value) * factor;
};
/** Of the drawing in a file. `parts`: what a PDF holds. Null: it does not say it in a way that is read here. */
export function sizeOf(parts: readonly string[], format: PrintFormat, dpi: number): Size | null {
  if (format === 'pdf') {
    for (const part of parts) {
      const box = BOX.exec(part)?.slice(1).map(Number);
      if (!box) continue;
      const [left = 0, low = 0, right = 0, high = 0] = box;
      return {
        widthMm: convert(Math.abs(right - left), 'pt', 'mm'),
        heightMm: convert(Math.abs(high - low), 'pt', 'mm'),
      };
    }
    return null;
  }
  const [text = ''] = parts;
  if (format === 'png') {
    const side = (at: number) =>
      [0, 1, 2, 3].reduce((sum, i) => sum * 256 + (BYTES.get(text.charAt(at + i)) ?? 0), 0);
    return { widthMm: (side(16) / dpi) * 25.4, heightMm: (side(20) / dpi) * 25.4 };
  }
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0] ?? '';
  const [widthMm, heightMm] = [lengthOf(tag, 'width'), lengthOf(tag, 'height')];
  return widthMm === null || heightMm === null ? null : { widthMm, heightMm };
}
// `latin1` is that of Windows for a browser: some bytes give another character than their number.
const BYTES = new Map(
  [...readable(Uint8Array.from({ length: 256 }, (_, i) => i))].map((sign, i) => [sign, i] as const),
);
