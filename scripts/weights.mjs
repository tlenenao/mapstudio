// Checks the weight of the JavaScript that each screen loads, compressed with gzip. 1 KB = 1000 bytes.
// Usage: node scripts/weights.mjs <dist> [--pending <module>]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';

// The modules of each screen, with their static imports and the Workers they start. A module loaded on demand counts only if named here.
const budgets = [
  { screen: 'library', limit: 150, modules: ['index.html', 'src/routes/Library.tsx'] },
  {
    screen: 'editor',
    limit: 350,
    modules: [
      ...['index.html', 'src/routes/Editor.tsx', 'src/data/open.ts', 'src/blocks/BlockPanel.tsx'],
      'src/blocks/TextEditor.tsx',
    ],
  },
];

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { pending: { type: 'string' } },
});
const dist = positionals[0];
if (!dist) throw new Error('Usage: node scripts/weights.mjs <dist> [--pending <module>]');
const manifest = JSON.parse(readFileSync(join(dist, '.vite/manifest.json'), 'utf8'));
const kilobytes = (file) => gzipSync(readFileSync(join(dist, file))).length / 1000;

const moduleOf = new Map(Object.entries(manifest).map(([module, { file }]) => [file, module]));

// Adds the files of a module: its own, those it imports, and those of the Workers it starts, which are assets.
function addFiles(module, files) {
  const { file, imports = [], assets = [] } = manifest[module];
  if (files.has(file)) return;
  files.set(file, module);
  for (const imported of imports) addFiles(imported, files);
  for (const asset of assets.filter((name) => name.endsWith('.js'))) {
    if (moduleOf.has(asset)) addFiles(moduleOf.get(asset), files);
    else files.set(asset, asset);
  }
}

for (const { screen, limit, modules } of budgets) {
  const files = new Map();
  for (const module of modules) {
    if (Object.hasOwn(manifest, module)) addFiles(module, files);
    else if (module === values.pending) console.log(`${screen}: ${module} is pending, not counted`);
    else {
      console.error(`${screen}: ${module} is not in the manifest`);
      process.exitCode = 1;
    }
  }
  const weights = [...files].map(([file, module]) => ({ module, weight: kilobytes(file) }));
  const total = weights.reduce((sum, { weight }) => sum + weight, 0);
  const summary = `${screen}: ${total.toFixed(1)} KB of ${limit}`;
  if (total <= limit) {
    console.log(summary);
    continue;
  }
  console.error(`${summary}, over budget. Largest modules:`);
  for (const { module, weight } of weights.sort((a, b) => b.weight - a.weight).slice(0, 10)) {
    console.error(`  ${weight.toFixed(1)} KB ${module}`);
  }
  process.exitCode = 1;
}
