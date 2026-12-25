// Copies the files that the SDK of the maps asks for while it runs, to be served by the application under /sdk.
// The whole folder of the package weighs 88 MB. Usage: node scripts/sdk-assets.mjs <folder named sdk>
import { cpSync, globSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';

// A first list. What a real map asks for completes it.
const needed = [
  // Its licence asks for this notice beside the code.
  'LICENSE.md',
  'assets/esri/core/libs/libtess/libtess-f32.wasm',
  'assets/esri/core/libs/libtess/libtess-f64.wasm',
  'assets/esri/core/workers/RemoteClient.js',
  // To go from one projection to another.
  'assets/esri/geometry/support/pe-wasm.wasm',
  // The values of image services.
  'assets/esri/layers/raster/formats/lerc-wasm.wasm',
  // Named after their content: nothing tells which ones a map takes.
  'assets/esri/core/workers/chunks/*',
  'assets/esri/**/t9n/messages.en.json',
  'assets/esri/**/t9n/messages.fr.json',
];

export function copyAssets(source, target) {
  // It is emptied first.
  if (basename(resolve(target)) !== 'sdk') throw new Error(`${target}: the folder must be named sdk`);
  const files = needed.flatMap((pattern) => {
    const found = globSync(pattern, { cwd: source });
    if (found.length === 0) throw new Error(`The SDK of the maps no longer has ${pattern}`);
    return found;
  });
  rmSync(target, { recursive: true, force: true });
  for (const file of files) cpSync(join(source, file), join(target, file.replace(/^assets[/\\]/, '')));
}

if (import.meta.main) {
  const target = process.argv[2];
  if (!target) throw new Error('Usage: node scripts/sdk-assets.mjs <folder named sdk>');
  const { resolve: find } = createRequire(new URL('../packages/map/package.json', import.meta.url));
  const core = dirname(find('@arcgis/core/package.json'));
  copyAssets(core, target);
  // The SDK brings amCharts, whose licence asks to go with its files.
  const amcharts = dirname(find('@amcharts/amcharts5/package.json', { paths: [core] }));
  for (const file of ['LICENSE', 'LICENSE-3RD-PARTY.md'])
    cpSync(join(amcharts, file), join(target, 'amcharts5', file));
}
