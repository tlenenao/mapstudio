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
    modules: ['index.html', 'src/routes/Editor.tsx', 'src/blocks/TextEditor.tsx'],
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

function withImports(module, found = new Set()) {
  if (found.has(module)) return found;
  found.add(module);
  for (const imported of manifest[module].imports ?? []) withImports(imported, found);
  return found;
}

for (const { screen, limit, modules } of budgets) {
  const found = new Set();
  for (const module of modules) {
    if (Object.hasOwn(manifest, module)) withImports(module, found);
    else if (module === values.pending) console.log(`${screen}: ${module} is pending, not counted`);
    else {
      console.error(`${screen}: ${module} is not in the manifest`);
      process.exitCode = 1;
    }
  }
  // By file: several modules may start the same Worker, whose script is an asset of each.
  const files = new Map();
  for (const module of found) {
    const { file, assets = [] } = manifest[module];
    files.set(file, module);
    for (const asset of assets) if (asset.endsWith('.js')) files.set(asset, asset);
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
