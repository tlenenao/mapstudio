import { execFileSync } from 'node:child_process';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';

const root = resolve(import.meta.dirname, '..');
const names = ['app', 'auth', 'core', 'data', 'map', 'render', 'server', 'ui'];
const read = (file: string) => readFileSync(resolve(root, file), 'utf8');
const tracked = execFileSync('git', ['ls-files', '-z', 'package.json', 'packages', 'widget'], {
  cwd: root,
  encoding: 'utf8',
})
  .split('\0')
  .filter((file) => file && existsSync(resolve(root, file)));

const allowed: Record<string, string[]> = { arcgis: ['map'], esri: ['data', 'auth'] };
// Quoted, in a URL or path, or after "npm:". Plain prose does not match.
const esriScopes = (text: string) =>
  [...text.matchAll(/(?:["'`/:]|url\(\s*)@(arcgis|esri)\//g)].map((match) => match[1] ?? '');
const violations = (file: string, text: string) =>
  esriScopes(text).filter((scope) => !allowed[scope]?.some((name) => file.startsWith(`packages/${name}/`)));

test('every package is named after its folder and exports its source', () => {
  const files = globSync('packages/*/package.json', { cwd: root }).sort();
  expect(files).toEqual(names.map((name) => `packages/${name}/package.json`));
  // `schema`: for the Worker of the data, which cannot load the charts on demand.
  const more: Record<string, string[]> = {
    ...{ auth: ['testing'], core: ['schema', 'testing'], data: ['testing'] },
  };
  // `where`: the filters of the maps, which the page writes without the SDK that the index of this package brings.
  // `state`: the scale at which a map is whole, that the page says too.
  const alone: Record<string, Record<string, string>> = {
    map: { './state': './src/state.ts', './where': './src/where.ts' },
  };
  for (const name of names) {
    const { name: named, exports } = JSON.parse(read(`packages/${name}/package.json`));
    expect(named).toBe(`@mapstudio/${name}`);
    expect(exports, name).toEqual(
      more[name] || alone[name]
        ? {
            '.': './src/index.ts',
            ...Object.fromEntries((more[name] ?? []).map((part) => [`./${part}`, `./src/${part}/index.ts`])),
            ...alone[name],
          }
        : './src/index.ts',
    );
  }
});
// The simulated servers and the recordings read files: they must never reach the application.
// Any quoted path, whatever reads it. Not one put together from pieces: this finds slips, not bad faith.
const importsTesting = (text: string) => /['"`][^'"`\n]*\/testing(?:[/.][^'"`\n]*)?['"`]/.test(text);
test.each([
  `import { PORTAL } from '@mapstudio/auth/testing';`,
  `import '@mapstudio/data/testing';`,
  `export * from "./testing/index.ts";`,
  `await import('../testing/layer.ts')`,
  `new URL('../testing/layer.ts', import.meta.url)`,
  `import x from './testing.ts'`,
])('finds the test tools in %s', (text) => {
  expect(importsTesting(text)).toBe(true);
  expect(importsTesting(text.replace('testing', 'testing-notes'))).toBe(false);
});
test('only tests use the test tools', () => {
  const sources = tracked.filter(
    (file) => /^packages\/[^/]+\/src\/.*\.tsx?$/.test(file) && !/\.test\.tsx?$|\/testing\//.test(file),
  );
  expect(sources).toContain('packages/app/src/App.tsx');
  expect(sources.filter((file) => importsTesting(read(file)))).toEqual([]);
});
// `pageOf` gives the first page to a test that names none. In the application, it was a page forgotten.
const forgetsPage = (text: string) =>
  [...text.matchAll(/\bpageOf\(/g)].some(({ index, 0: { length } }) => {
    let depth = 1;
    for (const sign of text.slice(index + length)) {
      if ('([{'.includes(sign)) depth++;
      else if (')]}'.includes(sign)) depth--;
      else if (sign === ',' && depth === 1) return false;
      if (depth === 0) return true;
    }
    return true;
  });
test('every source names the page that it reads', () => {
  expect(forgetsPage('pageOf(edit(page, recipe).next).blocks')).toBe(true);
  expect(forgetsPage('pageOf(edit(page, recipe).next, 0).blocks')).toBe(false);
  const sources = tracked.filter(
    (file) =>
      /^packages\/[^/]+\/src\/.*\.tsx?$/.test(file) && !/\.test\.tsx?$|\/testing\/|\/testing\.ts/.test(file),
  );
  expect(sources.filter((file) => forgetsPage(read(file)))).toEqual([]);
});
test('versions are exact', () => {
  for (const file of ['package.json', ...names.map((name) => `packages/${name}/package.json`)]) {
    const manifest = JSON.parse(read(file));
    for (const kind of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
      for (const [name, version] of Object.entries(manifest[kind] ?? {})) {
        expect(version, `${name} in ${file}`).toMatch(/^(\d+\.\d+\.\d+(-[\w.]+)?|workspace:\*)$/);
      }
    }
  }
});

// The names are assembled so that this file does not match itself.
const sdk = ['@arcgis', 'core'].join('/');
const rest = ['@esri', 'arcgis-rest-request'].join('/');
test.each([
  `import(\`${sdk}\`)`,
  `import('${sdk}').Map`,
  `require("${sdk}")`,
  `// biome-ignore lint/style/noRestrictedImports: x\nimport '${sdk}';`,
  `import 'https://cdn.example/npm/${sdk}@5/Map.js'`,
  `@import url(${sdk}/main.css);`,
  `{ "dependencies": { "${sdk}": "5.2.13" } }`,
  `{ "dependencies": { "x": "npm:${sdk}@5.2.13" } }`,
])('finds the Esri library in %s', (text) => {
  expect(violations('packages/ui/src/x', text)).toEqual(['arcgis']);
  expect(violations('package.json', text)).toEqual(['arcgis']);
  expect(violations('packages/map/src/x', text)).toEqual([]);
});
test('accepts prose, and each library in its own packages only', () => {
  expect(violations('packages/ui/src/x', `// ${sdk} is only used by map`)).toEqual([]);
  expect(violations('packages/auth/src/x', `import '${rest}'`)).toEqual([]);
  expect(violations('packages/map/src/x', `import '${rest}'`)).toEqual(['esri']);
});
// Covers every file type, and the forms that Biome does not see or that a comment can silence.
test('no tracked file uses an Esri library outside its packages', () => {
  expect(tracked.length).toBeGreaterThan(names.length);
  expect(tracked.filter((file) => violations(file, read(file)).length > 0)).toEqual([]);
});
test('core does not load other types with a reference directive', () => {
  const core = tracked.filter((file) => file.startsWith('packages/core/src/'));
  expect(core).not.toEqual([]);
  expect(core.filter((file) => /\/\/\/\s*<reference/.test(read(file)))).toEqual([]);
});

test('the tests run on the very PostgreSQL that is deployed', () => {
  const image = (file: string) => /image: (postgres:\S+@sha256:\S+)/.exec(read(file))?.[1];
  expect(image('deploy/compose.yaml')).toBeDefined();
  expect(image('.github/workflows/ci.yml')).toBe(image('deploy/compose.yaml'));
});
