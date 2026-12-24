import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';

/** Writes, beside each file of text, the .br and the .gz that the service sends, unless they are not smaller. */
export function compress(dir: string): void {
  for (const file of globSync('**/*.{js,css,html,svg,json}', { cwd: dir })) {
    const path = join(dir, file);
    const source = readFileSync(path);
    // Without options, Brotli takes its highest quality, 11.
    const forms = { br: brotliCompressSync(source), gz: gzipSync(source, { level: 9 }) };
    for (const [extension, bytes] of Object.entries(forms))
      if (bytes.length < source.length) writeFileSync(`${path}.${extension}`, bytes);
  }
}
