import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// Bytes that nothing can compress.
const noise = (name, kilobytes) =>
  Buffer.concat(
    Array.from({ length: Math.ceil((kilobytes * 1000) / 32) }, (_, i) =>
      createHash('sha256').update(`${name}${i}`).digest(),
    ),
  );

// A file sent as its Brotli file, of this weight in KB, which its source does not tell. Or its source, with no Brotli file.
function write(path, name, weight = 1) {
  if (typeof weight !== 'number') return writeFileSync(path, weight);
  writeFileSync(path, 'a'.repeat(1000));
  writeFileSync(`${path}.br`, noise(name, weight));
}

// The chunks of an application: its weights in KB, and what differs from the usual manifest.
function weigh(kilobytes, changes = {}, ...args) {
  const manifest = {
    'index.html': {
      imports: ['_react.js'],
      dynamicImports: ['src/routes/Library.tsx', 'src/routes/Editor.tsx'],
    },
    '_react.js': {},
    '_shared.js': { imports: ['_react.js'] },
    'src/routes/Library.tsx': { imports: ['index.html', '_shared.js'] },
    'src/routes/Editor.tsx': {
      imports: ['index.html', '_shared.js'],
      dynamicImports: ['src/blocks/TextEditor.tsx', 'src/export/ExportDialog.tsx', 'src/Map.tsx'],
    },
    'src/blocks/TextEditor.tsx': { imports: ['_react.js'] },
    'src/blocks/BlockPanel.tsx': { imports: ['_react.js'] },
    'src/data/open.ts': {},
    'src/admin/Admin.tsx': { imports: ['index.html'] },
    'src/admin/forms.tsx': { imports: ['index.html'] },
    'src/export/ExportDialog.tsx': { imports: ['_react.js'] },
    '../core/src/charts/shapes/basic.ts': { imports: ['index.html'] },
    'src/Map.tsx': {},
    'src/icons/data.json': {},
    ...changes,
  };
  const dist = mkdtempSync(join(tmpdir(), 'weights-'));
  try {
    mkdirSync(join(dist, '.vite'));
    mkdirSync(join(dist, 'assets'));
    for (const [module, chunk] of Object.entries(manifest)) {
      if (!chunk) continue;
      chunk.file = `${module.replaceAll('/', '-')}.js`;
      for (const asset of chunk.assets ?? []) write(join(dist, asset), asset, kilobytes[asset]);
    }
    // After the assets: a Worker is both an asset and a module.
    for (const [module, chunk] of Object.entries(manifest)) {
      if (chunk) write(join(dist, chunk.file), module, kilobytes[module]);
    }
    writeFileSync(join(dist, '.vite/manifest.json'), JSON.stringify(manifest));
    const script = join(import.meta.dirname, 'weights.mjs');
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, dist, ...args], {
      encoding: 'utf8',
    });
    return { status, stdout, stderr };
  } finally {
    rmSync(dist, { recursive: true });
  }
}

test('counts a shared import once, and what loads on demand in the editor', () => {
  const { status, stdout } = weigh({
    '_react.js': 60,
    '_shared.js': 40,
    'src/blocks/TextEditor.tsx': 100,
    'src/export/ExportDialog.tsx': 10,
  });
  assert.equal(status, 0);
  assert.match(stdout, /^library: 102\.\d KB of 150$/m);
  assert.match(stdout, /^editor: 214\.\d KB of 350$/m);
});
test('ignores a dynamic import that is not on the list', () => {
  const { status, stdout } = weigh({ 'src/Map.tsx': 900 });
  assert.equal(status, 0);
  assert.match(stdout, /^editor: 8\.\d KB of 350$/m);
});
test('counts the script of a Worker, once, with the screens that start it', () => {
  const worker = { assets: ['assets/compute.worker-x.js', 'assets/font.woff2'] };
  const { status, stdout } = weigh(
    { 'assets/compute.worker-x.js': 100, 'assets/font.woff2': 900 },
    {
      'src/routes/Editor.tsx': { imports: ['index.html', '_shared.js'], ...worker },
      'src/blocks/TextEditor.tsx': worker,
    },
  );
  assert.equal(status, 0);
  assert.match(stdout, /^library: 4\.\d KB of 150$/m);
  assert.match(stdout, /^editor: 108\.\d KB of 350$/m);
});
test('counts a Worker started by a Worker, and what they import', () => {
  const { status, stdout } = weigh(
    { '_inner.js': 100, '_common.js': 50 },
    {
      'src/routes/Editor.tsx': { imports: ['index.html', '_shared.js'], assets: ['_outer.js.js'] },
      '_outer.js': { assets: ['_inner.js.js'], imports: ['_common.js'] },
      // One that starts itself again must not loop.
      '_inner.js': { assets: ['_outer.js.js'], imports: ['_common.js'] },
      '_common.js': {},
    },
  );
  assert.equal(status, 0);
  assert.match(stdout, /^library: 4\.\d KB of 150$/m);
  assert.match(stdout, /^editor: 159\.\d KB of 350$/m);
});
test('fails above a budget, and names the ten largest modules', () => {
  const imports = Array.from({ length: 12 }, (_, i) => `_part${i}.js`);
  const parts = Object.fromEntries(imports.map((name) => [name, {}]));
  const sizes = Object.fromEntries(imports.map((name, i) => [name, 10 + i]));
  const { status, stderr } = weigh(sizes, { ...parts, 'src/routes/Library.tsx': { imports } });
  assert.equal(status, 1);
  assert.match(stderr, /library/);
  assert.doesNotMatch(stderr, /editor/);
  assert.deepEqual(
    [...stderr.matchAll(/_part\d+\.js/g)].map(([name]) => name),
    imports.slice(2).reverse(),
  );
});
test('fails above the budget of the management screen alone', () => {
  const { status, stderr } = weigh({ 'src/admin/Admin.tsx': 201 });
  assert.equal(status, 1);
  assert.match(stderr, /^admin: 20\d\.\d KB of 200/m);
  assert.doesNotMatch(stderr, /library|editor/);
});
test('fails above the budget of the editor alone', () => {
  const { status, stderr } = weigh({ 'src/blocks/TextEditor.tsx': 351 });
  assert.equal(status, 1);
  assert.match(stderr, /editor/);
  assert.doesNotMatch(stderr, /library/);
});
test('counts the basic charts, which load on demand, on a line of their own', () => {
  const { status, stdout, stderr } = weigh({
    'src/blocks/TextEditor.tsx': 300,
    '../core/src/charts/shapes/basic.ts': 60,
  });
  assert.equal(status, 1);
  assert.match(stdout, /^editor: 30\d\.\d KB of 350$/m);
  assert.match(stderr, /^editor, with a basic chart: 36\d\.\d KB of 350, over budget/m);
});
test('weighs the pictograms alone', () => {
  const { status, stdout } = weigh({ 'src/icons/data.json': 40 });
  assert.equal(status, 0);
  assert.match(stdout, /^pictograms: 40\.\d KB of 45$/m);
  assert.match(stdout, /^editor: 8\.\d KB of 350$/m);
  const heavy = weigh({ 'src/icons/data.json': 46 });
  assert.equal(heavy.status, 1);
  assert.match(heavy.stderr, /^pictograms: 46\.\d KB of 45, over budget/m);
});
test('refuses the pictograms in what a screen loads at first', () => {
  const { status, stderr } = weigh(
    {},
    { 'src/routes/Editor.tsx': { imports: ['index.html', 'src/icons/data.json'] } },
  );
  assert.equal(status, 1);
  assert.match(stderr, /^editor: src\/icons\/data\.json must load on demand$/m);
  assert.doesNotMatch(stderr, /library/);
});
test('refuses a module missing from the manifest, unless it is pending', () => {
  const without = { 'src/blocks/TextEditor.tsx': undefined };
  const missing = weigh({}, without);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /src\/blocks\/TextEditor\.tsx/);
  const pending = weigh({}, without, '--pending', 'src/blocks/TextEditor.tsx');
  assert.equal(pending.status, 0);
  assert.match(pending.stdout, /src\/blocks\/TextEditor\.tsx.*pending/i);
  const both = { ...without, 'src/export/ExportDialog.tsx': undefined };
  const one = weigh({}, both, '--pending', 'src/blocks/TextEditor.tsx');
  assert.equal(one.status, 1);
  assert.match(one.stderr, /src\/export\/ExportDialog\.tsx/);
  const modules = ['src/blocks/TextEditor.tsx', 'src/export/ExportDialog.tsx'];
  assert.equal(weigh({}, both, ...modules.flatMap((module) => ['--pending', module])).status, 0);
  const other = weigh({}, { 'src/routes/Library.tsx': undefined }, '--pending', 'src/blocks/TextEditor.tsx');
  assert.equal(other.status, 1);
  assert.match(other.stderr, /src\/routes\/Library\.tsx/);
});
test('refuses a Brotli file that is missing, unless it would be larger than its source', () => {
  const missing = weigh({ 'src/routes/Library.tsx': 'a'.repeat(1000) });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /src-routes-Library\.tsx\.js\.br is missing/);
  const larger = weigh({ 'src/routes/Library.tsx': noise('library', 50) });
  assert.equal(larger.status, 0);
  assert.match(larger.stdout, /^library: 53\.\d KB of 150$/m);
});
