// Writes the inventory of everything third-party that is distributed, and refuses a licence that is not allowed.
import { execFileSync } from 'node:child_process';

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
// Every part of "(A AND B)" must be allowed. Any other expression is refused.
const isAllowed = (license) =>
  license
    .replace(/^\((.*)\)$/, '$1')
    .split(' AND ')
    .every((part) => allowed.has(part));
// What is distributed without being an npm dependency: { name, version, license }. The fonts are dependencies.
const embedded = [
  // windowsZones, in packages/data/src/planner/windows-zones.json, with its notice beside it.
  { name: 'cldr-core', version: '49.1.0', license: 'Unicode-3.0' },
  // sRGB profile of the accessible PDF, with its notice beside it: packages/render/assets. Its project has no versions.
  { name: 'compact-icc-profiles', version: 'bdd8466', license: 'CC0-1.0' },
  // French patterns inside the npm package `hyphen`, without their notice: packages/core/src/text/hyph-fr.LICENSE.txt.
  { name: 'hyph-fr', version: '2.13', license: 'MIT' },
  // Default CMYK profile of the printer exports, with its notice beside it: packages/render/assets.
  { name: 'icc-profiles-basiccolor-printing2009', version: '1.2.0', license: 'Zlib' },
  // Drawings of the pictograms, with both notices in the same file: packages/app/src/icons/data.json. Some come from
  // Feather, under the MIT licence.
  { name: 'lucide-static', version: '1.96.0', license: '(ISC AND MIT)' },
];
// A program of its own, unmodified, that the renderer starts as a separate process: its licence does not reach the
// code of the project. Its text and the address of its source are beside it in the image (deploy/render.Dockerfile).
const separate = [{ name: 'ghostscript', version: '10.08.1', license: 'AGPL-3.0-only' }];

// Recursive: the root of the workspace has no production dependency.
const answer = execFileSync('pnpm', ['licenses', 'list', '--recursive', '--prod', '--json'], {
  encoding: 'utf8',
});
const dependencies = Object.entries(JSON.parse(answer)).flatMap(([license, packages]) =>
  packages.map(({ name, versions }) => ({ name, version: versions.join(', '), license })),
);
if (dependencies.length === 0) throw new Error('pnpm lists no dependency: is everything installed?');

const inventory = [...dependencies, ...embedded, ...separate].sort((a, b) => (a.name < b.name ? -1 : 1));
for (const { name, version, license } of inventory) console.log(`${name} ${version} ${license}`);
const refused = [...dependencies, ...embedded].filter(({ license }) => !isAllowed(license));
for (const { name, version, license } of refused) {
  console.error(`Licence not allowed: ${name} ${version} (${license})`);
}
if (refused.length > 0) process.exitCode = 1;
