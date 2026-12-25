// Checks the weight of the JavaScript that each screen loads, as sent: in Brotli. 1 KB = 1000 bytes.
// Usage: node scripts/weights.mjs <dist> [--pending <module>]...
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { brotliCompressSync } from 'node:zlib';

const pictograms = 'src/icons/data.json';
const basicCharts = '../core/src/charts/shapes/basic.ts';
const editor = [
  ...['index.html', 'src/routes/Editor.tsx', 'src/data/open.ts', 'src/blocks/BlockPanel.tsx'],
  ...['src/blocks/TextEditor.tsx', 'src/export/ExportDialog.tsx'],
];
// The modules of each screen, with their static imports and the Workers they start. A module loaded on demand counts only if named here.
const budgets = [
  { screen: 'library', limit: 150, modules: ['index.html', 'src/routes/Library.tsx'] },
  { screen: 'editor', limit: 350, modules: editor },
  // Most pages have one: on demand, but not free.
  { screen: 'editor, with a basic chart', limit: 350, modules: [...editor, basicCharts] },
  { screen: 'admin', limit: 200, modules: ['index.html', 'src/admin/Admin.tsx', 'src/data/open.ts'] },
  // Asked for as soon as the list is there: on demand, but not free.
  {
    screen: 'admin, a form open',
    limit: 200,
    modules: ['index.html', 'src/admin/Admin.tsx', 'src/admin/forms.tsx', 'src/data/open.ts'],
  },
  { screen: 'pictograms', limit: 45, modules: [pictograms] },
];

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { pending: { type: 'string', multiple: true, default: [] } },
});
const dist = positionals[0];
if (!dist) throw new Error('Usage: node scripts/weights.mjs <dist> [--pending <module>]...');
const manifest = JSON.parse(readFileSync(join(dist, '.vite/manifest.json'), 'utf8'));

// The build writes no Brotli file when it would be larger: the source is then what is sent.
function kilobytes(file) {
  const path = join(dist, file);
  if (existsSync(`${path}.br`)) return statSync(`${path}.br`).size / 1000;
  const source = readFileSync(path);
  if (brotliCompressSync(source).length < source.length) {
    console.error(`${file}.br is missing`);
    process.exitCode = 1;
  }
  return source.length / 1000;
}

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
    else if (values.pending.includes(module)) console.log(`${screen}: ${module} is pending, not counted`);
    else {
      console.error(`${screen}: ${module} is not in the manifest`);
      process.exitCode = 1;
    }
  }
  if (!modules.includes(pictograms) && [...files.values()].includes(pictograms)) {
    console.error(`${screen}: ${pictograms} must load on demand`);
    process.exitCode = 1;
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
