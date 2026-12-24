import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';

const root = resolve(import.meta.dirname, '..');
const cases = [
  ['@arcgis/core/Map.js', ['map'], ['core', 'data', 'auth', 'ui', 'app', 'server', 'render']],
  ['@esri/arcgis-rest-request', ['data', 'auth'], ['core', 'map', 'ui', 'app', 'server', 'render']],
];
const forms = {
  import: (m) => `import x from '${m}';\nexport { x };\n`,
  'type import': (m) => `import type { X } from '${m}';\nexport type { X };\n`,
  're-export': (m) => `export * from '${m}';\n`,
  'dynamic import': (m) => `export const x = () => import('${m}');\n`,
  'relative re-export': (m) => `export { default } from '../../map/node_modules/${m}';\n`,
  'relative dynamic import': (m) => `export const x = () => import('../../map/node_modules/${m}');\n`,
};
const probes = cases.flatMap(([module, allowed, denied], i) =>
  Object.entries(forms).flatMap(([form, code]) =>
    [...allowed, ...denied].map((p) => ({
      file: `packages/${p}/src/${form.replaceAll(' ', '-')}-${i}.ts`,
      code: code(module),
      refused: denied.includes(p),
      name: `${p}: ${form} of ${module}`,
    })),
  ),
);

// Biome prints no diagnostics for standard input, so it runs once on real files, outside the repository.
const dir = mkdtempSync(join(tmpdir(), 'boundary-'));
after(() => rmSync(dir, { recursive: true }));
for (const name of ['biome.json', '.gitignore']) copyFileSync(join(root, name), join(dir, name));
for (const { file, code } of probes) {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), code);
}
const args = ['lint', '--reporter=github', '--max-diagnostics=none', '.'];
const { status, stdout } = spawnSync(join(root, 'node_modules/.bin/biome'), args, {
  cwd: dir,
  encoding: 'utf8',
});
const errors = stdout.split('\n').filter((l) => l.startsWith('::error') && l.includes('noRestrictedImports'));

test('Biome fails when an import is refused', () => assert.equal(status, 1));
for (const { file, refused, name } of probes) {
  test(`${name} is ${refused ? 'refused' : 'accepted'}`, () => {
    assert.equal(errors.filter((l) => l.includes(`/${file},`)).length, refused ? 1 : 0);
  });
}
