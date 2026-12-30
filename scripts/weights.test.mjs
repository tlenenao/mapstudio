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

// The chunks of an application: its weights in KB, and what differs from the usual manifest. `sdk`: holds a part of it.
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
    'src/create/Create.tsx': { imports: ['index.html'] },
    'src/create/VariantStep.tsx': { imports: ['index.html'] },
    'src/admin/Admin.tsx': { imports: ['index.html'] },
    'src/admin/Transfer.tsx': { imports: ['index.html'] },
    'src/admin/Audit.tsx': { imports: ['index.html'] },
    'src/admin/forms.tsx': { imports: ['index.html'] },
    'src/admin/IndicatorCheck.tsx': { imports: ['index.html'] },
    'src/admin/PoliciesTab.tsx': { imports: ['index.html'] },
    'src/export/ExportDialog.tsx': { imports: ['_react.js'] },
    'src/reader/Reader.tsx': { imports: ['_react.js'] },
    'src/refresh/Refreshes.tsx': { imports: ['_react.js'] },
    'src/share/ShareDialog.tsx': { imports: ['_react.js'] },
    '../core/src/charts/annotate.ts': { imports: ['index.html'] },
    '../core/src/charts/shapes/basic.ts': { imports: ['index.html'] },
    '../core/src/charts/shapes/amounts.ts': { imports: ['index.html'] },
    '../core/src/charts/shapes/time.ts': { imports: ['index.html'] },
    '../core/src/charts/shapes/relations.ts': { imports: ['index.html'] },
    '../core/src/charts/shapes/dots.ts': { imports: ['index.html'] },
    '../core/src/charts/shapes/maps.ts': { imports: ['index.html'] },
    '../core/src/charts/table.ts': { imports: ['index.html'] },
    '../core/src/charts/figures.ts': { imports: ['index.html'] },
    'src/blocks/choices.ts': { imports: ['src/blocks/BlockPanel.tsx'] },
    'src/blocks/options.ts': { imports: ['src/blocks/BlockPanel.tsx'] },
    'src/panel/PagePanel.tsx': {},
    'src/editor/ActionsMenu.tsx': { imports: ['_react.js', '_shared.js'] },
    'src/versions/VersionsPanel.tsx': { imports: ['_react.js', '_shared.js'] },
    'src/data/EntityPicker.tsx': {},
    'src/Map.tsx': {},
    'src/page/auto-text.ts': { imports: ['index.html'] },
    'src/blocks/ObjectPanel.tsx': { imports: ['index.html'] },
    'src/import/TablePanel.tsx': { imports: ['index.html'] },
    'src/data/typed.ts': { imports: ['index.html'] },
    'src/map/open.ts': { imports: ['index.html'] },
    'src/map/MapPicker.tsx': {},
    'src/map/MapSettings.tsx': {},
    'src/page/maps.ts': {},
    'src/page/locator.ts': {},
    'src/page/ramps.ts': {},
    'src/themes/charter.ts': {},
    '../data/src/planner/windows-zones.json': {},
    'src/editor/Handles.tsx': { imports: ['index.html'] },
    'src/advanced/AdvancedPanel.tsx': { imports: ['index.html'] },
    'src/advanced/ChartTab.tsx': { imports: ['index.html'] },
    'src/advanced/data/FilterFields.tsx': { imports: ['index.html'] },
    'src/advanced/data/OwnMeasure.tsx': { imports: ['index.html'] },
    'src/editor/ManyLayer.tsx': { imports: ['index.html'] },
    'src/editor/ArrangeBar.tsx': { imports: ['index.html'] },
    'src/editor/LayersPanel.tsx': { imports: ['index.html'] },
    'src/editor/Palette.tsx': { imports: ['index.html'] },
    'src/assistant/command.ts': { imports: ['index.html'] },
    'src/assistant/Assistant.tsx': { imports: ['index.html'] },
    'src/assistant/open-maps.ts': { imports: ['index.html'] },
    'src/map/MapPanel.tsx': { imports: ['index.html'] },
    'src/atlas/AtlasPanel.tsx': { imports: ['index.html'] },
    'src/series/SeriesLaunch.tsx': { imports: ['index.html'] },
    'src/series/Board.tsx': { imports: ['index.html'] },
    'src/series/ExportAll.tsx': { imports: ['index.html'] },
    'src/models/ModelList.tsx': { imports: ['index.html'] },
    'src/models/UseModel.tsx': { imports: ['index.html'] },
    'src/models/SaveModel.tsx': { imports: ['index.html'] },
    'src/models/Check.tsx': { imports: ['index.html'] },
    'src/models/ModelBanner.tsx': { imports: ['index.html'] },
    'src/editions/EditionsPanel.tsx': { imports: ['index.html'] },
    'src/editions/FreezeDialog.tsx': { imports: ['index.html'] },
    'src/jobs/Progress.tsx': { imports: ['index.html'] },
    'src/onboarding/Help.tsx': { imports: ['index.html'] },
    'src/library/Notices.tsx': { imports: ['index.html'] },
    'src/library/Bin.tsx': { imports: ['index.html'] },
    'src/icons/data.json': {},
    'src/themes/SkinForm.tsx': { imports: ['index.html'] },
    'src/themes/ThemeImport.tsx': { imports: ['index.html'] },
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
    const holders = Object.values(manifest).filter((chunk) => chunk?.sdk);
    writeFileSync(join(dist, '.vite/sdk.json'), JSON.stringify(holders.map(({ file }) => file)));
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
  assert.match(stdout, /^library: 103\.\d KB of 150$/m);
  assert.match(stdout, /^editor: 215\.\d KB of 350$/m);
});
test('counts the forms of chart beyond what is already there', () => {
  const forms = (kilobytes) =>
    weigh({ '_react.js': 60, '../core/src/charts/table.ts': kilobytes, 'src/blocks/choices.ts': 20 });
  const { status, stdout } = forms(20);
  assert.equal(status, 0);
  assert.match(stdout, /^chart forms: 25\.\d KB of 40$/m);
  assert.match(stdout, /^editor, with the choice of a chart: 8\d\.\d KB of 350$/m);
  assert.equal(forms(36).status, 1);
});
test('ignores a dynamic import that is not on the list', () => {
  const { status, stdout } = weigh({ 'src/Map.tsx': 900 });
  assert.equal(status, 0);
  assert.match(stdout, /^editor: 9\.\d KB of 350$/m);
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
  assert.match(stdout, /^library: 5\.\d KB of 150$/m);
  assert.match(stdout, /^editor: 109\.\d KB of 350$/m);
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
  assert.match(stdout, /^library: 5\.\d KB of 150$/m);
  assert.match(stdout, /^editor: 160\.\d KB of 350$/m);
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
test('weighs the versions, with their menu, over what the editor already holds', () => {
  const sizes = { '_shared.js': 100, 'src/editor/ActionsMenu.tsx': 10, 'src/versions/VersionsPanel.tsx': 10 };
  const { status, stdout } = weigh(sizes);
  assert.equal(status, 0);
  assert.match(stdout, /^versions: 20\.\d KB of 25$/m);
  const heavy = weigh({ ...sizes, 'src/versions/VersionsPanel.tsx': 16 });
  assert.equal(heavy.status, 1);
  assert.match(heavy.stderr, /^versions: 26\.\d KB of 25, over budget/m);
});
test('fails above the budget of the editor alone', () => {
  const { status, stderr } = weigh({ 'src/blocks/TextEditor.tsx': 351 });
  assert.equal(status, 1);
  assert.match(stderr, /editor/);
  assert.doesNotMatch(stderr, /library/);
});
test('counts the choice of a chart with the basic charts, which load on demand', () => {
  const { status, stdout, stderr } = weigh({
    'src/blocks/TextEditor.tsx': 300,
    '../core/src/charts/shapes/basic.ts': 30,
    'src/blocks/choices.ts': 30,
  });
  assert.equal(status, 1);
  assert.match(stdout, /^editor: 30\d\.\d KB of 350$/m);
  assert.match(stderr, /^editor, with the choice of a chart: 36\d\.\d KB of 350, over budget/m);
});
test('limits what the panel of a selected chart adds to the editor', () => {
  const panel = (kilobytes) =>
    weigh({
      'src/blocks/TextEditor.tsx': 300,
      'src/blocks/options.ts': kilobytes,
      'src/blocks/choices.ts': 10,
    });
  const { status, stdout } = panel(10);
  assert.equal(status, 0);
  assert.match(stdout, /^a selected chart: 2\d\.\d KB of 25$/m);
  const heavy = panel(30);
  assert.equal(heavy.status, 1);
  assert.match(heavy.stderr, /^a selected chart: 4\d\.\d KB of 25, over budget/m);
});
test('tells the weight with every form of chart, without a limit', () => {
  // Without the options, the forms alone have a limit.
  const { status, stdout } = weigh({
    'src/blocks/TextEditor.tsx': 325,
    '../core/src/charts/shapes/time.ts': 20,
    '../core/src/charts/annotate.ts': 20,
  });
  assert.equal(status, 0);
  assert.match(stdout, /^editor, with every chart: 38\d\.\d KB, no limit$/m);
});
test('tells the weight with the choice of an entity, without a limit', () => {
  const { status, stdout, stderr } = weigh({ 'src/data/EntityPicker.tsx': 400 });
  assert.match(stdout, /^editor, with the choice of an entity: 41\d\.\d KB, no limit$/m);
  assert.doesNotMatch(stderr, /editor/);
  // The creation always offers it, within its own limit.
  assert.equal(status, 1);
  assert.match(stderr, /^creation: 40\d\.\d KB of 270, over budget/m);
});
test('weighs the pictograms alone', () => {
  const { status, stdout } = weigh({ 'src/icons/data.json': 40 });
  assert.equal(status, 0);
  assert.match(stdout, /^pictograms: 40\.\d KB of 45$/m);
  assert.match(stdout, /^editor: 9\.\d KB of 350$/m);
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
  assert.match(larger.stdout, /^library: 54\.\d KB of 150$/m);
});

const withMaps = {
  '../map/src/index.ts': { imports: ['index.html', '_view.js'], dynamicImports: ['_3d.js'], sdk: true },
  '_view.js': { sdk: true },
  '_3d.js': { sdk: true },
};
test('tells the weight of the SDK of the maps, without a limit', () => {
  const { status, stdout } = weigh({ '../map/src/index.ts': 100, '_view.js': 900, '_3d.js': 5000 }, withMaps);
  assert.equal(status, 0);
  assert.match(stdout, /^maps SDK: 1000\.\d KB, no limit$/m);
  assert.match(weigh({}).stdout, /^maps SDK: not in this build$/m);
});
test('accepts the SDK behind a dynamic import', () => {
  const { status, stdout } = weigh(
    { '_view.js': 900 },
    {
      ...withMaps,
      'src/routes/Editor.tsx': {
        imports: ['index.html', '_shared.js'],
        dynamicImports: ['../map/src/index.ts'],
      },
    },
  );
  assert.equal(status, 0);
  assert.match(stdout, /^editor: 9\.\d KB of 350$/m);
});
test('refuses the SDK in what a screen loads at first, and names the path', () => {
  const imports = ['index.html', '_shared.js', 'src/Map.tsx'];
  const changes = { ...withMaps, 'src/Map.tsx': { imports: ['../map/src/index.ts'] } };
  const editor = weigh({}, { ...changes, 'src/routes/Editor.tsx': { imports } });
  assert.equal(editor.status, 1);
  assert.match(
    editor.stderr,
    /^src\/routes\/Editor\.tsx: the SDK of the maps must load on demand: src\/routes\/Editor\.tsx > src\/Map\.tsx > \.\.\/map\/src\/index\.ts$/m,
  );
  assert.doesNotMatch(editor.stderr, /Library/);
  // A screen without a budget, and one that holds the SDK itself.
  const render = weigh({}, { ...changes, 'src/routes/Render.tsx': { imports } });
  assert.equal(render.status, 1);
  assert.match(render.stderr, /^src\/routes\/Render\.tsx: the SDK/m);
  const inside = weigh({}, { ...withMaps, 'src/routes/Library.tsx': { sdk: true } });
  assert.equal(inside.status, 1);
  assert.match(inside.stderr, /^src\/routes\/Library\.tsx: the SDK/m);
});
