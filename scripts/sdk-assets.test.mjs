import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { copyAssets } from './sdk-assets.mjs';

const needed = [
  'LICENSE.md',
  'assets/esri/core/libs/libtess/libtess-f32.wasm',
  'assets/esri/core/libs/libtess/libtess-f64.wasm',
  'assets/esri/core/workers/RemoteClient.js',
  'assets/esri/geometry/support/pe-wasm.wasm',
  'assets/esri/layers/raster/formats/lerc-wasm.wasm',
  'assets/esri/core/workers/chunks/1a2b.js',
  'assets/esri/core/t9n/messages.en.json',
  'assets/esri/core/t9n/messages.fr.json',
];
const useless = [
  'assets/esri/core/t9n/messages.de.json',
  'assets/esri/images/a.png',
  'assets/components/b.js',
];

// Copies from a made-up package that holds these files, each with its own path as content.
function copy(files, name = 'sdk', body = () => {}) {
  const folder = mkdtempSync(join(tmpdir(), 'sdk-assets-'));
  try {
    for (const file of files) {
      const path = join(folder, 'package', file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, file);
    }
    const target = join(folder, name);
    body(target);
    copyAssets(join(folder, 'package'), target);
    return (file) => existsSync(join(target, file)) && readFileSync(join(target, file), 'utf8');
  } finally {
    // Read before the folder goes.
    process.once('exit', () => rmSync(folder, { recursive: true, force: true }));
  }
}

test('copies what the maps need, with the notice, and nothing else', () => {
  const read = copy([...needed, ...useless]);
  for (const file of needed) assert.equal(read(file.replace('assets/', '')), file);
  for (const file of useless) assert.equal(read(file.replace('assets/', '')), false, file);
});
for (const missing of needed) {
  test(`fails without ${missing}`, () => {
    const name = missing.split('/').at(-1).replace('1a2b.js', 'chunks/*');
    assert.throws(
      () => copy([...needed.filter((file) => file !== missing), ...useless]),
      ({ message }) => message.includes(name),
    );
  });
}
test('leaves nothing of the version before', () => {
  const read = copy(needed, 'sdk', (target) => {
    mkdirSync(target);
    writeFileSync(join(target, 'old.js'), 'old');
  });
  assert.equal(read('old.js'), false);
});
test('refuses to empty a folder of another name', () => {
  assert.throws(() => copy(needed, 'src'), /sdk/);
});
test('asks for its folder', () => {
  const { status, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, 'sdk-assets.mjs')], {
    encoding: 'utf8',
  });
  assert.equal(status, 1);
  assert.match(stderr, /Usage/);
});
test('serves the licence of amCharts beside its code, from the installed packages', () => {
  const folder = mkdtempSync(join(tmpdir(), 'sdk-assets-'));
  try {
    const target = join(folder, 'sdk');
    const script = join(import.meta.dirname, 'sdk-assets.mjs');
    assert.equal(spawnSync(process.execPath, [script, target]).status, 0);
    assert.match(readFileSync(join(target, 'amcharts5/LICENSE'), 'utf8'), /Free amCharts license/);
    assert.ok(existsSync(join(target, 'amcharts5/LICENSE-3RD-PARTY.md')));
  } finally {
    rmSync(folder, { recursive: true });
  }
});
