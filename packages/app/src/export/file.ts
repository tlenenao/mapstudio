import type { ExportOutput } from '@mapstudio/core';

// Of up to 4 bytes each: with the extension, within the 255 of most file systems.
const MAX_LETTERS = 60;
// Names of devices, whatever comes after the dot.
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** From the title of the page, whatever it contains. */
export function fileNameOf(title: string, output: ExportOutput | 'json'): string {
  const clean = title
    .normalize('NFC')
    // Refused by some systems; and what is not seen, such as what writes from right to left.
    .replace(/[\p{C}\p{Z}\\/:*?"<>|]+/gu, ' ');
  // Hidden with a dot before; a dot or a space after is lost by some systems.
  const trim = (text: string) => text.replace(/^[ .]+|[ .]+$/g, '');
  const name = trim([...trim(clean)].slice(0, MAX_LETTERS).join('')) || 'infographie';
  return `${RESERVED.test(name) ? '_' : ''}${name}.${output.replace(/-.*/, '')}`;
}

export function download(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // The click has already found the file behind the address.
  URL.revokeObjectURL(url);
}
