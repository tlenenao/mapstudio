import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { searches } from './map-resources.mjs';

const plain = {
  // The images keep it, and it names every package of the project.
  'app/pnpm-lock.yaml': '@amcharts/amcharts5@5.20.8',
  'app/packages/app/dist/assets/main.js': 'const answer = 42;',
  'usr/share/doc/mapstudio/licenses.txt': 'react 19.3.1 MIT',
};
// What each search finds in an image that holds these files.
function search(files) {
  const root = mkdtempSync(join(tmpdir(), 'image-'));
  try {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    return searches(root).map((script) => {
      const { status, stdout } = spawnSync('sh', ['-c', script], { encoding: 'utf8' });
      return status === 0 ? stdout.trim() !== '' : 'failed';
    });
  } finally {
    rmSync(root, { recursive: true });
  }
}
const dist = 'app/packages/app/dist';

test('finds nothing without the maps', () => assert.deepEqual(search(plain), [false, false]));
for (const [file, text, found] of [
  [`${dist}/sdk/a.wasm`, '', [true, false]],
  [`${dist}/glyphs/noto/0-255.pbf`, '', [true, false]],
  ['app/node_modules/@arcgis/core/a.js', '', [true, false]],
  ['app/node_modules/@amcharts/amcharts5/a.js', '', [true, false]],
  [`${dist}/assets/a.js`, '/* COPYRIGHT Esri */', [false, true]],
  [`${dist}/assets/a.js`, 'https://www.amcharts.com/', [false, true]],
  ['usr/share/doc/mapstudio/licenses.txt', '@amcharts/amcharts5 5.20.8', [false, true]],
]) {
  test(`finds ${file} ${text}`, () => assert.deepEqual(search({ ...plain, [file]: text }), found));
}
test('fails, instead of finding nothing, when a folder is missing', () => {
  assert.deepEqual(search({}), ['failed', 'failed']);
});
