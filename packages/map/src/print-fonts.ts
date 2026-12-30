import { readable, unpacked } from './print-size.ts';

/** The fonts inside a PDF. Null: another file, or too large to be read. */
export async function fontsOf(pdf: Uint8Array): Promise<string[] | null> {
  const text = readable(pdf);
  if (!text.startsWith('%PDF-')) return null;
  // The print services pack their objects together.
  const parts = await unpacked(pdf, text);
  if (parts === null) return null;
  const found = new Set<string>();
  for (const [descriptor] of [text, ...parts].join('\n').matchAll(/<<(?:[^<>]|<[\da-fA-F\s]*>)*>>/g)) {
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
