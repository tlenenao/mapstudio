import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test } from 'vitest';

const src = join(import.meta.dirname, '..');
const isOfAssistant = (file: string) =>
  file.startsWith('assistant/') || /^texts\/(?:assistant(?:-maps)?|suggestions)\.ts$/.test(file);

test('the screens load the assistant on demand only: it weighs nothing until it is opened', () => {
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(
    (file) => /\.tsx?$/.test(file) && !/\.test\.|testing\//.test(file),
  );
  expect(files.filter(isOfAssistant).length).toBeGreaterThan(4);
  const loaded = files
    .filter((file) => !isOfAssistant(file))
    .flatMap((file) => {
      const text = readFileSync(join(src, file), 'utf8');
      // `import type` weighs nothing, and `import('…')` waits.
      return [...text.matchAll(/^(?:import|export)\s(?!type\s)[^;]*?'(\.[^']+)'/gm)]
        .map(([, path = '']) => relative(src, join(src, file, '..', path)))
        .filter(isOfAssistant)
        .map((path) => `${file} > ${path}`);
    });
  expect(loaded).toEqual([]);
});
