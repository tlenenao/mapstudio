import { globSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { expect, test } from 'vitest';

const packages = resolve(import.meta.dirname);
const names = ['app', 'auth', 'core', 'data', 'map', 'render', 'server', 'ui'];
const manifests = ['..', ...names].map((folder) => `${folder}/package.json`);
const esri: Record<string, string[]> = { '@arcgis/': ['map'], '@esri/': ['data', 'auth'] };

const read = (file: string) => JSON.parse(readFileSync(resolve(packages, file), 'utf8'));
const dependencies = (manifest: Record<string, Record<string, string>>) =>
  ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].flatMap((kind) =>
    Object.entries(manifest[kind] ?? {}),
  );

test('every package is named after its folder and exports its source', () => {
  const files = globSync('*/package.json', { cwd: packages }).sort();
  expect(files.map((file) => basename(dirname(file)))).toEqual(names);
  for (const name of names) {
    expect(read(`${name}/package.json`)).toMatchObject({
      name: `@mapstudio/${name}`,
      exports: './src/index.ts',
    });
  }
});
test('versions are exact', () => {
  for (const file of manifests) {
    for (const [name, version] of dependencies(read(file))) {
      expect(version, `${name} in ${file}`).toMatch(/^(\d+\.\d+\.\d+(-[\w.]+)?|workspace:\*)$/);
    }
  }
});
// pnpm only lets a package import what it or the root declares: this also covers forms that Biome does not see.
test('only the allowed packages declare Esri libraries', () => {
  for (const file of manifests) {
    for (const [name] of dependencies(read(file))) {
      for (const [scope, allowed] of Object.entries(esri)) {
        if (name.startsWith(scope)) expect(allowed, `${name} in ${file}`).toContain(dirname(file));
      }
    }
  }
});
