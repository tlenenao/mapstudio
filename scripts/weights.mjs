// Checks the weight of the JavaScript that each screen loads, as sent: in Brotli. 1 KB = 1000 bytes.
// Usage: node scripts/weights.mjs <dist> [--pending <module>]...
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { brotliCompressSync } from 'node:zlib';

const pictograms = 'src/icons/data.json';
const shapes = '../core/src/charts/shapes';
const basicCharts = `${shapes}/basic.ts`;
const otherCharts = ['amounts', 'time', 'relations', 'dots', 'maps'].map(
  (family) => `${shapes}/${family}.ts`,
);
// The highlight, the annotations and the small multiples.
const tables = '../core/src/charts/table.ts';
const figures = '../core/src/charts/figures.ts';
// The questions and the forms with their thumbnails, once a chart is asked for. Its options, once it is selected.
const choices = 'src/blocks/choices.ts';
const options = 'src/blocks/options.ts';
const chartOptions = '../core/src/charts/annotate.ts';
const creation = [
  ...['index.html', 'src/create/Create.tsx', 'src/create/VariantStep.tsx', 'src/data/open.ts'],
  ...['src/data/EntityPicker.tsx', 'src/page/auto-text.ts', basicCharts],
];
const editor = [
  ...['index.html', 'src/routes/Editor.tsx', 'src/data/open.ts', 'src/blocks/BlockPanel.tsx'],
  ...['src/blocks/TextEditor.tsx', 'src/export/ExportDialog.tsx', 'src/panel/PagePanel.tsx'],
];
// The modules of each screen, with their static imports and the Workers they start. A module loaded on demand counts only if named here.
// `with`: what is there before, and is not counted.
const budgets = [
  {
    screen: 'library',
    limit: 150,
    modules: ['index.html', 'src/routes/Library.tsx', 'src/library/Notices.tsx'],
  },
  // On demand, but not free: over the library.
  {
    screen: 'the shares',
    limit: 100,
    modules: ['src/share/ShareDialog.tsx', 'src/data/open.ts'],
    with: ['index.html', 'src/routes/Library.tsx', 'src/library/Notices.tsx'],
  },
  {
    // Nearly all of it is the dialog.
    screen: 'the bin',
    limit: 20,
    modules: ['src/library/Bin.tsx'],
    with: ['index.html', 'src/routes/Library.tsx', 'src/library/Notices.tsx'],
  },
  // The pages of today beside those of before, with their export.
  {
    screen: 'refresh',
    limit: 350,
    modules: [
      ...['index.html', 'src/refresh/Refreshes.tsx', 'src/data/open.ts', 'src/export/ExportDialog.tsx'],
      basicCharts,
    ],
  },
  // Who only reads: neither the panels nor the editor of texts.
  {
    screen: 'reader',
    limit: 350,
    modules: [
      ...['index.html', 'src/routes/Editor.tsx', 'src/data/open.ts', 'src/reader/Reader.tsx'],
      ...['src/export/ExportDialog.tsx', basicCharts],
    ],
  },
  { screen: 'editor', limit: 350, modules: editor },
  // With the choice of an entity, and its last step, which draws real pages.
  {
    screen: 'creation',
    limit: 270,
    modules: creation,
  },
  // On demand, but not free: the list of the models, then the questions of one.
  {
    screen: 'creation, from a model',
    limit: 25,
    modules: ['src/models/ModelList.tsx', 'src/models/UseModel.tsx'],
    with: creation,
  },
  // On demand, but not free: every chart is chosen there. It has the basic charts too.
  { screen: 'editor, with the choice of a chart', limit: 350, modules: [...editor, basicCharts, choices] },
  // Only told: few pages ask for them.
  {
    screen: 'editor, with a basic chart and its options',
    limit: Number.POSITIVE_INFINITY,
    modules: [...editor, basicCharts, choices, options, chartOptions],
  },
  // Once a chart is selected. Only told: what a page needs is above.
  {
    screen: 'editor, with every chart',
    limit: Number.POSITIVE_INFINITY,
    modules: [...editor, basicCharts, choices, options, chartOptions, ...otherCharts],
  },
  // What the panel of a selected chart adds to the editor, beside the forms, which have their own limit.
  {
    screen: 'a selected chart',
    limit: 25,
    modules: [choices, options, chartOptions],
    with: [...editor, basicCharts],
  },
  // A page that has them all, beyond the editor.
  {
    screen: 'chart forms',
    limit: 40,
    modules: [...otherCharts, tables],
    with: [...editor, basicCharts, chartOptions],
  },
  {
    screen: 'key figures',
    limit: Number.POSITIVE_INFINITY,
    modules: [figures],
    with: [...editor, basicCharts],
  },
  // The facts and their sentences, with the first text that the page writes by itself.
  {
    screen: 'automatic texts',
    limit: 12,
    modules: ['src/page/auto-text.ts'],
    with: [...editor, basicCharts],
  },
  // Once a page or a block is about an entity. Only told, too.
  {
    screen: 'editor, with the choice of an entity',
    limit: Number.POSITIVE_INFINITY,
    modules: [...editor, basicCharts, 'src/data/EntityPicker.tsx'],
  },
  // On demand, but not free: the menu of the actions, and the panel that it opens.
  {
    screen: 'versions',
    limit: 25,
    modules: ['src/editor/ActionsMenu.tsx', 'src/versions/VersionsPanel.tsx'],
    with: editor,
  },
  // The list of the editions, then the pages of one.
  {
    screen: 'editions',
    limit: 25,
    modules: ['src/editor/ActionsMenu.tsx', 'src/editions/EditionsPanel.tsx'],
    with: editor,
  },
  // Its dialog, with that of the export.
  { screen: 'new edition', limit: 10, modules: ['src/editions/FreezeDialog.tsx'], with: editor },
  // The panel of the atlas, then the agreement. Offered only where the follow-up of the long jobs is there: see `long jobs`.
  {
    screen: 'atlas',
    limit: 25,
    modules: ['src/editor/ActionsMenu.tsx', 'src/atlas/AtlasPanel.tsx'],
    with: [...editor, 'src/jobs/Progress.tsx'],
  },
  // The same for a series; then its board, a screen of its own, and the export of what is chosen there.
  {
    screen: 'series',
    limit: 25,
    modules: ['src/editor/ActionsMenu.tsx', 'src/series/SeriesLaunch.tsx'],
    with: [...editor, 'src/jobs/Progress.tsx'],
  },
  {
    screen: 'the board of a series',
    limit: 163,
    modules: ['index.html', 'src/series/Board.tsx', 'src/jobs/Progress.tsx'],
  },
  {
    screen: 'the board of a series, with its export',
    limit: 350,
    modules: [
      ...['index.html', 'src/series/Board.tsx', 'src/jobs/Progress.tsx', 'src/series/ExportAll.tsx'],
      ...['src/data/open.ts', basicCharts],
    ],
  },
  {
    screen: 'model',
    limit: 25,
    modules: ['src/editor/ActionsMenu.tsx', 'src/models/SaveModel.tsx'],
    with: editor,
  },
  // Only for a model of the organisation.
  {
    screen: 'model, with its check',
    limit: 5,
    modules: ['src/models/Check.tsx'],
    with: [...editor, 'src/editor/ActionsMenu.tsx', 'src/models/SaveModel.tsx'],
  },
  // Read once the editor is idle.
  { screen: 'a newer model', limit: 10, modules: ['src/models/ModelBanner.tsx'], with: editor },
  { screen: 'admin', limit: 200, modules: ['index.html', 'src/admin/Admin.tsx', 'src/data/open.ts'] },
  // Asked for as soon as the list is there: on demand, but not free.
  {
    screen: 'admin, an indicator open',
    limit: 200,
    modules: [
      ...['index.html', 'src/admin/Admin.tsx', 'src/admin/forms.tsx', 'src/data/open.ts'],
      'src/admin/IndicatorCheck.tsx',
    ],
  },
  {
    screen: 'admin, the policy of a layer open',
    limit: 200,
    modules: [
      ...['index.html', 'src/admin/Admin.tsx', 'src/admin/forms.tsx', 'src/data/open.ts'],
      'src/admin/PoliciesTab.tsx',
    ],
  },
  {
    screen: 'admin, a skin open',
    limit: 200,
    modules: ['index.html', 'src/admin/Admin.tsx', 'src/admin/forms.tsx', 'src/themes/SkinForm.tsx'],
  },
  {
    // With the dialog and the text field, which the forms have too.
    screen: 'admin, the transfer and the audit',
    limit: 25,
    modules: ['src/admin/Transfer.tsx', 'src/admin/Audit.tsx'],
    with: ['index.html', 'src/admin/Admin.tsx'],
  },
  // Once the page has a map, without the SDK, which comes after it.
  {
    screen: 'maps without the SDK',
    limit: 15,
    modules: ['src/map/open.ts'],
    with: [...editor, basicCharts, choices],
  },
  // To choose a web map, in the editor and for a new page.
  {
    screen: 'the choice of a web map',
    limit: 5,
    modules: ['src/map/MapPicker.tsx'],
    with: [...editor, basicCharts, choices, 'src/map/open.ts'],
  },
  // The advanced mode: the handles of a detached block.
  {
    screen: 'advanced mode',
    limit: 5,
    modules: ['src/editor/Handles.tsx'],
    with: editor,
  },
  // Once « Avancé » is pressed, which may be without a detached block.
  {
    screen: 'panel of the advanced mode',
    limit: 16,
    modules: ['src/advanced/AdvancedPanel.tsx'],
    with: editor,
  },
  // Its tab of a chart.
  {
    screen: 'panel of the advanced mode, chart',
    limit: 5,
    modules: ['src/advanced/ChartTab.tsx'],
    with: [...editor, 'src/advanced/AdvancedPanel.tsx'],
  },
  // Its tab of the data: the filter of a block.
  {
    screen: 'panel of the advanced mode, data',
    limit: 4,
    modules: ['src/advanced/data/FilterFields.tsx'],
    with: [...editor, 'src/advanced/AdvancedPanel.tsx'],
  },
  // In the same tab: the statistic that the author writes.
  {
    screen: 'panel of the advanced mode, statistic',
    limit: 3,
    modules: ['src/advanced/data/OwnMeasure.tsx'],
    with: [...editor, 'src/advanced/AdvancedPanel.tsx', 'src/advanced/data/FilterFields.tsx'],
  },
  // Several blocks: to select, to align and to copy them.
  {
    screen: 'advanced mode, several blocks',
    limit: 12,
    modules: ['src/editor/ManyLayer.tsx', 'src/editor/ArrangeBar.tsx'],
    with: [...editor, 'src/editor/Handles.tsx', 'src/advanced/AdvancedPanel.tsx'],
  },
  // Its list of the blocks, with the marks over the page. ManyLayer draws them.
  {
    screen: 'advanced mode, list of the blocks',
    limit: 2,
    modules: ['src/editor/LayersPanel.tsx'],
    with: [
      ...[...editor, 'src/editor/Handles.tsx', 'src/advanced/AdvancedPanel.tsx'],
      'src/editor/ManyLayer.tsx',
    ],
  },
  // Once Ctrl+K is pressed.
  {
    screen: 'palette of commands',
    limit: 10,
    modules: ['src/editor/Palette.tsx', 'src/assistant/command.ts'],
    with: editor,
  },
  // Once one of them is asked for, on any screen.
  {
    screen: 'help and tour',
    limit: 6,
    modules: ['src/onboarding/Help.tsx'],
    with: ['index.html'],
  },
  // Once it is asked for.
  {
    screen: 'assistant',
    limit: 45,
    modules: ['src/assistant/Assistant.tsx'],
    with: [...editor, basicCharts],
  },
  // Once the page has maps.
  {
    screen: 'maps of the assistant',
    limit: 25,
    modules: ['src/assistant/open-maps.ts'],
    with: [...editor, basicCharts, 'src/assistant/Assistant.tsx'],
  },
  // Once the page has one of them, and once one is selected.
  {
    screen: 'pictograms, images, shapes and QR codes',
    limit: 20,
    modules: ['src/blocks/ObjectPanel.tsx'],
    with: [...editor, basicCharts],
  },
  // Comes with them: the legend, the scale bar and the north.
  {
    screen: 'what is around a map',
    limit: 12,
    modules: ['src/page/maps.ts'],
    with: [...editor, basicCharts, choices, 'src/map/open.ts'],
  },
  // Few maps have one. The filters come apart too, with the SDK, for the maps that have some.
  {
    screen: 'the locator of a map',
    limit: 2,
    modules: ['src/page/locator.ts'],
    with: [...editor, basicCharts, choices, 'src/map/open.ts', 'src/page/maps.ts'],
  },
  // The legend of the sizes, the colours and the densities: for the layers that are not drawn by classes.
  {
    screen: 'the ramps of a legend',
    limit: 3,
    modules: ['src/page/ramps.ts'],
    with: [...editor, basicCharts, choices, 'src/map/open.ts', 'src/page/maps.ts'],
  },
  // Once a map is selected.
  {
    screen: 'map panel',
    limit: 45,
    modules: ['src/map/MapSettings.tsx', 'src/map/MapPanel.tsx'],
    with: [...editor, basicCharts, choices, 'src/map/open.ts'],
  },
  // Once a table is typed or read from a file, or selected.
  {
    screen: 'tables typed on the page',
    limit: 30,
    modules: ['src/import/TablePanel.tsx', 'src/data/typed.ts'],
    with: [...editor, basicCharts, choices],
  },
  // The import of a theme, once asked for.
  {
    screen: 'import of a theme',
    limit: 15,
    modules: ['src/themes/ThemeImport.tsx'],
    with: [...editor, basicCharts],
  },
  // Once an application is chosen there.
  {
    screen: 'the reading of a theme',
    limit: 2,
    modules: ['src/themes/charter.ts'],
    with: [...editor, basicCharts, 'src/themes/ThemeImport.tsx'],
  },
  // For the layers whose time zone has a name of Windows.
  {
    screen: 'the names of the time zones',
    limit: 2,
    modules: ['../data/src/planner/windows-zones.json'],
    with: ['index.html'],
  },
  // Only where the service makes long jobs, whatever the screen.
  { screen: 'long jobs', limit: 10, modules: ['src/jobs/Progress.tsx'], with: editor },
  { screen: 'pictograms', limit: 45, modules: [pictograms] },
];
const maps = '../map/src/index.ts';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { pending: { type: 'string', multiple: true, default: [] } },
});
const dist = positionals[0];
if (!dist) throw new Error('Usage: node scripts/weights.mjs <dist> [--pending <module>]...');
const readJson = (name) => JSON.parse(readFileSync(join(dist, '.vite', name), 'utf8'));
const manifest = readJson('manifest.json');
// The files that hold a part of the SDK of the maps, written by the build.
const sdk = new Set(readJson('sdk.json'));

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

// The static imports from a module to the SDK, or null.
function pathToSdk(module, seen = new Set()) {
  seen.add(module);
  if (sdk.has(manifest[module].file)) return [module];
  for (const imported of manifest[module].imports ?? []) {
    const path = seen.has(imported) ? null : pathToSdk(imported, seen);
    if (path) return [module, ...path];
  }
  return null;
}

const screens = Object.keys(manifest).filter(
  (name) => name === 'index.html' || name.startsWith('src/routes/'),
);
for (const module of new Set([...screens, ...budgets.flatMap(({ modules }) => modules)])) {
  const path = Object.hasOwn(manifest, module) && pathToSdk(module);
  if (!path) continue;
  console.error(`${module}: the SDK of the maps must load on demand: ${path.join(' > ')}`);
  process.exitCode = 1;
}
if (Object.hasOwn(manifest, maps)) {
  // Over the first page, and without what the SDK loads by itself when it draws.
  const first = new Map();
  addFiles('index.html', first);
  const files = new Map(first);
  addFiles(maps, files);
  const total = [...files.keys()]
    .filter((file) => !first.has(file))
    .reduce((sum, file) => sum + kilobytes(file), 0);
  console.log(`maps SDK: ${total.toFixed(1)} KB, no limit`);
} else console.log('maps SDK: not in this build');

for (const { screen, limit, modules, with: before = [] } of budgets) {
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
  const there = new Map();
  for (const module of before) if (Object.hasOwn(manifest, module)) addFiles(module, there);
  for (const file of there.keys()) files.delete(file);
  const weights = [...files].map(([file, module]) => ({ module, weight: kilobytes(file) }));
  const total = weights.reduce((sum, { weight }) => sum + weight, 0);
  const allowed = Number.isFinite(limit) ? ` of ${limit}` : ', no limit';
  const summary = `${screen}: ${total.toFixed(1)} KB${allowed}`;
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
