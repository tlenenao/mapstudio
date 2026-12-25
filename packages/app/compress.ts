import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, gzip } from 'node:zlib';

const brotli = promisify(brotliCompress);
const gzipped = promisify(gzip);

/** Writes, beside each file of text, the .br and the .gz that the service sends, unless they are not smaller. */
export async function compress(dir: string): Promise<void> {
  // Several at once, on the threads of Node: the SDK of the maps has more than a thousand files.
  await Promise.all(
    globSync('**/*.{js,css,html,svg,json}', { cwd: dir }).map(async (file) => {
      const path = join(dir, file);
      const source = readFileSync(path);
      // Without options, Brotli takes its highest quality, 11.
      const forms = { br: await brotli(source), gz: await gzipped(source, { level: 9 }) };
      for (const [extension, bytes] of Object.entries(forms))
        if (bytes.length < source.length) writeFileSync(`${path}.${extension}`, bytes);
    }),
  );
}
