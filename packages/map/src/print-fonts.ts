import { readable } from './print-size.ts';

/** The fonts inside a PDF, when their names can be read without unpacking it. Null: nothing can be said. */
export function fontsOf(pdf: Uint8Array): string[] | null {
  const text = readable(pdf);
  // Its objects may be packed together: a font there would not be seen.
  if (!text.startsWith('%PDF-') || /\/ObjStm\b/.test(text)) return null;
  const found = new Set<string>();
  for (const [descriptor] of text.matchAll(/<<(?:[^<>]|<[\da-fA-F\s]*>)*>>/g)) {
    const [, name] = /\/FontName\s*\/([^\s/<>[\]()]+)/.exec(descriptor) ?? [];
    if (!name || !/\/FontFile[23]?\b/.test(descriptor)) continue;
    // `ABCDEF+Name`: a part of its characters.
    const plain = name.replace(/#([\da-fA-F]{2})/g, (_, code) =>
      String.fromCharCode(Number.parseInt(code, 16)),
    );
    found.add(plain.replace(/^[A-Z]{6}\+/, ''));
  }
  return [...found];
}
