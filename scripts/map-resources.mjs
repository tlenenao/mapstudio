// Checks that an image says what it holds of the SDK of the maps: publish-images.mjs trusts its label.
// Usage: node scripts/map-resources.mjs <image> <absent|included>
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

export const LABEL = 'mapstudio.map-resources';
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();

export const labelOf = (image, run = docker) =>
  run('inspect', '--format', `{{index .Config.Labels "${LABEL}"}}`, image);

// By name in the whole image, by content in what the project puts there. Both must find it in an image that has it.
// The folders are checked first: a search that fails must not mean `absent`. The lock file names what is not installed.
export function searches(root = '') {
  const folders = `${root}/app ${root}/usr/share/doc/mapstudio`;
  const names = ['*@arcgis*', '*@amcharts*', '*/dist/sdk/*', '*/dist/glyphs/*'];
  const text = 'COPYRIGHT Esri|js\\.arcgis\\.com|esri/(core|layers|views)/|amcharts';
  return [
    `find ${root}/ -xdev \\( ${names.map((name) => `-path '${name}'`).join(' -o ')} \\) 2>/dev/null`,
    `grep -rlE --exclude='*lock.yaml' '${text}' ${folders}`,
  ].map((search) => `for folder in ${folders}; do test -d "$folder" || exit 1; done; ${search} | head -n 5`);
}

export function checkImage(image) {
  const label = labelOf(image);
  assert.ok(['absent', 'included'].includes(label), `${image}: ${LABEL}=${label}`);
  for (const search of searches()) {
    const found = docker('run', '--rm', '--network', 'none', '--entrypoint', 'sh', image, '-c', search);
    assert.equal(found !== '', label === 'included', `${image} is labelled ${label}, and holds: ${found}`);
  }
  return label;
}

if (import.meta.main) {
  const [image, expected] = process.argv.slice(2);
  assert.equal(checkImage(image), expected);
  console.log(`${image}: ${expected}`);
}
