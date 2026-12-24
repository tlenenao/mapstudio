// Checks that an image says what it holds of the SDK of the maps: publish-images.mjs trusts its label.
// Usage: node scripts/map-resources.mjs <image> <absent|included>
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

export const LABEL = 'mapstudio.map-resources';
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();

export const labelOf = (image, run = docker) =>
  run('inspect', '--format', `{{index .Config.Labels "${LABEL}"}}`, image);

// By name in the whole image, by content in what the project puts there. Both must find it in an image that has it.
const BY_NAME = `find / -xdev \\( -path '*@arcgis*' -o -path '*/dist/sdk/*' \\) 2>/dev/null | head -n 5`;
const BY_CONTENT = `grep -rlE 'COPYRIGHT Esri|js\\.arcgis\\.com|esri/(core|layers|views)/' /app /usr/share/doc/mapstudio | head -n 5`;

export function checkImage(image) {
  const label = labelOf(image);
  assert.ok(['absent', 'included'].includes(label), `${image}: ${LABEL}=${label}`);
  for (const search of [BY_NAME, BY_CONTENT]) {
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
