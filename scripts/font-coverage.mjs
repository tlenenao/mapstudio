// Writes the characters that the four styles of each font have, from the files that the application serves.
// Usage: node scripts/font-coverage.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { openSync } from 'fontkit';

const root = join(import.meta.dirname, '..');
const target = join(root, 'packages/core/src/text/coverage.ts');
const app = join(root, 'packages/app');
const styles = ['400', '400-italic', '700', '700-italic'];
const require = createRequire(join(app, 'package.json'));
const served = readFileSync(join(app, 'src/fonts.css'), 'utf8');
const sheets = [...served.matchAll(/@import "(@fontsource\/([\w-]+)\/[a-z-]+-(\d+(?:-italic)?)\.css)"/g)];

// The characters of every file of a style: the browser looks in one, then in the other.
function charactersOf(name, style) {
  const paths = sheets.filter((sheet) => sheet[2] === name && sheet[3] === style).map((sheet) => sheet[1]);
  if (paths.length === 0) throw new Error(`fonts.css does not serve ${name} ${style}`);
  return new Set(
    paths.flatMap((path) => {
      const sheet = require.resolve(path);
      const css = readFileSync(sheet, 'utf8');
      if (css.includes('unicode-range')) throw new Error(`${path} limits its characters: read the limits`);
      const [, file] = /url\(([^)]+\.woff2)\)/.exec(css);
      return openSync(join(dirname(sheet), file)).characterSet;
    }),
  );
}

function rangesOf(name) {
  const [first, ...others] = styles.map((style) => charactersOf(name, style));
  const codes = [...first].filter((code) => others.every((set) => set.has(code))).sort((a, b) => a - b);
  const ranges = [];
  for (const code of codes) {
    if (code === ranges.at(-1) + 1) ranges[ranges.length - 1] = code;
    else ranges.push(code, code);
  }
  return ranges;
}

const families = { 'Source Sans 3': 'source-sans-3', 'Source Serif 4': 'source-serif-4' };
const entries = Object.entries(families).map(([family, name]) => {
  const lines = [''];
  for (const number of rangesOf(name)) {
    if (lines.at(-1).length > 100) lines.push('');
    lines[lines.length - 1] += `${lines.at(-1) ? ' ' : ''}${number},`;
  }
  return `  // biome-ignore format: generated\n  '${family}': [\n${lines.map((line) => `    ${line}`).join('\n')}\n  ],`;
});
const content = `// Written by scripts/font-coverage.mjs: first and last code of each range, one after the other.
import type { FontFamily } from '../schema/index.ts';

export const COVERAGE: Readonly<Record<FontFamily, readonly number[]>> = {
${entries.join('\n')}
};
`;
if (!process.argv.includes('--check')) writeFileSync(target, content);
else if (readFileSync(target, 'utf8') !== content) {
  console.error('coverage.ts does not match the font files. Run: node scripts/font-coverage.mjs');
  process.exitCode = 1;
}
