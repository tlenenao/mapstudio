// Writes the inventory of everything third-party that is distributed, and refuses a licence that is not allowed.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Licences that allow redistribution without conditions on the code of the project.
const allowed = new Set([
  '0BSD',
  'Apache-2.0',
  'BSD-3-Clause',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'ISC',
  'MIT',
  'OFL-1.1',
  'Unicode-3.0',
  'Unlicense',
  'Zlib',
]);
// Every part of "(A AND B)" or "(A OR B)" must be allowed. Any other expression is refused.
const isAllowed = (license) =>
  license
    .replace(/^\((.*)\)$/, '$1')
    .split(/ AND | OR /)
    .every((part) => allowed.has(part));
// The images without the maps are built without their package.
const hasMaps = existsSync(new URL('../packages/map/package.json', import.meta.url));
// What is distributed without being an npm dependency: { name, version, license, notice }. The fonts are dependencies.
// `notice`: a file of `packages`, that follows the inventory.
const embedded = [
  // windowsZones, in packages/data/src/planner/windows-zones.json, with its notice beside it.
  { name: 'cldr-core', version: '49.1.0', license: 'Unicode-3.0' },
  // sRGB profile of the accessible PDF, with its notice beside it: packages/render/assets. Its project has no versions.
  { name: 'compact-icc-profiles', version: 'bdd8466', license: 'CC0-1.0' },
  // French patterns inside the npm package `hyphen`, without their notice.
  { name: 'hyph-fr', version: '2.13', license: 'MIT', notice: 'core/src/text/hyph-fr.LICENSE.txt' },
  // The steps of the axes and the paths of the charts: packages/core/src/charts/steps.ts and paths.ts.
  { name: 'd3-array', version: '3.2.5', license: 'ISC', notice: 'core/src/charts/d3-array.LICENSE.txt' },
  { name: 'd3-path', version: '3.1.1', license: 'ISC', notice: 'core/src/charts/d3-path.LICENSE.txt' },
  { name: 'd3-shape', version: '3.2.1', license: 'ISC', notice: 'core/src/charts/d3-shape.LICENSE.txt' },
  // What a text holds in its editor: packages/app/src/blocks/text-extensions.ts. All these packages have one notice.
  {
    name: '@tiptap/extension-*',
    version: '3.35.3',
    license: 'MIT',
    notice: 'app/src/blocks/tiptap.LICENSE.txt',
  },
  // Default CMYK profile of the printer exports, with its notice beside it: packages/render/assets.
  { name: 'icc-profiles-basiccolor-printing2009', version: '1.2.0', license: 'Zlib' },
  // Drawings of the pictograms, with both notices in the same file: packages/app/src/icons/data.json. Some come from
  // Feather, under the MIT licence.
  { name: 'lucide-static', version: '1.96.0', license: '(ISC AND MIT)' },
  // Characters of the labels of maps, made by scripts/glyphs.mjs, with its notice beside them: /glyphs/LICENSE.
  ...(hasMaps ? [{ name: 'noto-sans', version: '2.015', license: 'OFL-1.1' }] : []),
];
// A program of its own, unmodified, that the renderer starts as a separate process: its licence does not reach the
// code of the project. Its text and the address of its source are beside it in the image (deploy/render.Dockerfile).
const separate = [{ name: 'ghostscript', version: '10.08.1', license: 'AGPL-3.0-only' }];
// The SDK of the maps, and what it brings under a licence of its maker: each package by its name and exact version,
// for each one was read. Only in an image built with MAP_RESOURCES=included, never published as long as ADR-74 does
// not allow it. Their notices follow the inventory. The other images have no package of the maps, and refuse them.
const mapSdk = !hasMaps
  ? {}
  : {
      '@amcharts/amcharts5 5.20.8': 'Free amCharts license (linkware)',
      '@arcgis/core 5.2.13': 'Esri Master License Agreement',
      '@arcgis/lumina 5.2.13': 'Esri Master License Agreement',
      '@arcgis/toolkit 5.2.13': 'Esri Master License Agreement',
      '@esri/calcite-components 5.2.2': 'Esri Master License Agreement',
      '@esri/calcite-design-tokens 4.2.0': 'Esri Master License Agreement',
      '@esri/calcite-ui-icons 4.6.0': 'Esri Master License Agreement',
      'markerjs2 2.32.7': 'marker.js 2 Linkware License',
    };

// Recursive: the root of the workspace has no production dependency.
const answer = execFileSync('pnpm', ['licenses', 'list', '--recursive', '--prod', '--json'], {
  encoding: 'utf8',
});
const dependencies = Object.entries(JSON.parse(answer)).flatMap(([license, packages]) =>
  packages.map(({ name, versions, paths }) => {
    const version = versions.join(', ');
    // Two versions make another key: refused.
    const known = Object.hasOwn(mapSdk, `${name} ${version}`) ? mapSdk[`${name} ${version}`] : null;
    return { name, version, license: known ?? license, folder: known && paths[0] };
  }),
);
if (dependencies.length === 0) throw new Error('pnpm lists no dependency: is everything installed?');

const inventory = [...dependencies, ...embedded, ...separate].sort((a, b) => (a.name < b.name ? -1 : 1));
for (const { name, version, license } of inventory) console.log(`${name} ${version} ${license}`);
const refused = [...dependencies, ...embedded].filter(
  ({ license, folder }) => !folder && !isAllowed(license),
);
for (const { name, version, license } of refused) {
  console.error(`Licence not allowed: ${name} ${version} (${license})`);
}
if (refused.length > 0) process.exitCode = 1;

for (const { name, version, notice } of embedded.filter(({ notice }) => notice)) {
  const text = readFileSync(new URL(`../packages/${notice}`, import.meta.url), 'utf8');
  console.log(`\n===== ${name} ${version}\n\n${text.trim()}`);
}

for (const { name, version, folder } of dependencies.filter(({ folder }) => folder)) {
  const notices = readdirSync(folder, { withFileTypes: true }).filter(
    (entry) => entry.isFile() && /^(licen[cs]e|notice|third-party)/i.test(entry.name),
  );
  if (notices.length === 0) {
    console.error(`${name} ${version} has no notice`);
    process.exitCode = 1;
  }
  for (const { name: file } of notices) {
    console.log(`\n===== ${name} ${version}, ${file}\n\n${readFileSync(join(folder, file), 'utf8').trim()}`);
  }
}
