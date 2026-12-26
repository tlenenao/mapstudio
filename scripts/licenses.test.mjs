import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';

// Runs the script with a pnpm that answers with the given licences.
function check(licenses, script = join(import.meta.dirname, 'licenses.mjs')) {
  const bin = mkdtempSync(join(tmpdir(), 'licenses-'));
  try {
    writeFileSync(join(bin, 'answer.json'), JSON.stringify(licenses));
    writeFileSync(join(bin, 'pnpm'), `#!/bin/sh\ncat '${join(bin, 'answer.json')}'\n`, { mode: 0o755 });
    const { status, stdout, stderr } = spawnSync(process.execPath, [script], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` },
    });
    return { status, stdout, stderr };
  } finally {
    rmSync(bin, { recursive: true });
  }
}
const mit = { name: 'kind', versions: ['1.0.0', '2.0.0'] };

test('writes the inventory of allowed licences', () => {
  const { status, stdout } = check({ MIT: [mit], 'OFL-1.1': [{ name: 'a-font', versions: ['5.3.2'] }] });
  assert.equal(status, 0);
  assert.match(
    stdout,
    /^@tiptap\/extension-\* 3\.35\.3 MIT\na-font 5\.3\.2 OFL-1\.1\ncldr-core 49\.1\.0 Unicode-3\.0\ncompact-icc-profiles bdd8466 CC0-1\.0\nd3-array 3\.2\.5 ISC\nd3-path 3\.1\.1 ISC\nd3-shape 3\.2\.1 ISC\nghostscript 10\.08\.1 AGPL-3\.0-only\nhyph-fr 2\.13 MIT\nicc-profiles-basiccolor-printing2009 1\.2\.0 Zlib\nkind 1\.0\.0, 2\.0\.0 MIT\nlucide-static 1\.96\.0 \(ISC AND MIT\)\n/,
  );
});
test('takes the version of Ghostscript that the image holds', () => {
  const dockerfile = readFileSync(join(import.meta.dirname, '../deploy/render.Dockerfile'), 'utf8');
  const [, version] = /ghostscript-([\d.]+)\.tar/.exec(dockerfile);
  assert.ok(check({ MIT: [mit] }).stdout.includes(`\nghostscript ${version} `));
});
test('takes the version of the font of the labels of maps', () => {
  const [, version] = /Noto Sans ([\d.]+),/.exec(
    readFileSync(join(import.meta.dirname, 'glyphs.mjs'), 'utf8'),
  );
  assert.ok(check({ MIT: [mit] }).stdout.includes(`\nnoto-sans ${version} OFL-1.1\n`));
});
test('takes the version of the pictograms that is installed', () => {
  const manifest = readFileSync(join(import.meta.dirname, '../package.json'), 'utf8');
  const version = JSON.parse(manifest).devDependencies['lucide-static'];
  assert.ok(check({ MIT: [mit] }).stdout.includes(`\nlucide-static ${version} (ISC AND MIT)\n`));
});
// The code written after a package keeps its notice, which must be that of the version said to be its origin.
test('gives the notices of the code that comes from packages, as those have them', () => {
  const { stdout } = check({ MIT: [mit] });
  const modules = join(import.meta.dirname, '../packages');
  const shape = realpathSync(join(modules, 'core/node_modules/d3-shape'));
  for (const [name, folder, notice] of [
    ['d3-array', join(modules, 'core/node_modules/d3-array'), 'LICENSE'],
    ['d3-shape', shape, 'LICENSE'],
    ['d3-path', join(shape, '../d3-path'), 'LICENSE'],
    ['@tiptap/extension-*', join(modules, 'app/node_modules/@tiptap/core'), 'LICENSE.md'],
  ]) {
    const { version } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
    const text = readFileSync(join(folder, notice), 'utf8').trim();
    assert.match(text, /Copyright/);
    assert.ok(stdout.includes(`\n===== ${name} ${version}\n\n${text}\n`), name);
  }
  assert.match(stdout, /\n===== hyph-fr 2\.13\n[^=]*Copyright \(C\) 1994-2002 Daniel Flipo/);
});
test('accepts several licences together when each one is allowed', () => {
  const { status, stdout } = check({ '(MIT AND Zlib)': [mit] });
  assert.equal(status, 0);
  assert.match(stdout, /^kind 1\.0\.0, 2\.0\.0 \(MIT AND Zlib\)$/m);
});
for (const license of [
  'AGPL-3.0-only',
  'Unknown',
  'constructor',
  '(MIT AND GPL-3.0-only)',
  '(GPL-3.0-only AND MIT)',
  '(MIT AND Zlib AND GPL-3.0-only)',
  '(MIT AND (Zlib OR GPL-3.0-only))',
  '(MIT OR GPL-3.0-only)',
  '(MIT AND )',
]) {
  test(`refuses ${license}`, () => {
    const { status, stderr } = check({ MIT: [mit], [license]: [{ name: 'strict', versions: ['3.0.0'] }] });
    assert.equal(status, 1);
    assert.match(stderr, /strict 3\.0\.0/);
    assert.doesNotMatch(stderr, /kind/);
  });
}
// The answer of pnpm at the root of the workspace when it does not look into the packages.
test('refuses an empty inventory', () => {
  const { status, stderr } = check({});
  assert.equal(status, 1);
  assert.match(stderr, /no dependency/i);
});

// The libraries that come with the SDK of the maps have licences of their makers, that pnpm does not know.
const manifestOfMap = JSON.parse(
  readFileSync(join(import.meta.dirname, '../packages/map/package.json'), 'utf8'),
);
const sdk = { name: '@arcgis/core', versions: [manifestOfMap.dependencies['@arcgis/core']] };

// With a folder that holds these files, as pnpm gives it.
function checkMaker(entry, files, script) {
  const folder = mkdtempSync(join(tmpdir(), 'maker-'));
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
    mkdirSync(join(folder, 'license'));
    return check({ MIT: [mit], Unknown: [{ ...entry, paths: [folder] }] }, script);
  } finally {
    rmSync(folder, { recursive: true });
  }
}
test('accepts the SDK of the maps in the version of its package, and gives its notices', () => {
  const { status, stdout } = checkMaker(sdk, {
    'LICENSE.md': 'COPYRIGHT of the maker',
    'THIRD-PARTY-NOTICES.md': 'Notices of others',
    'README.md': 'Get started',
  });
  assert.equal(status, 0);
  assert.match(stdout, /^@arcgis\/core 5\.2\.13 Esri Master License Agreement$/m);
  assert.match(stdout, /COPYRIGHT of the maker[\s\S]*Notices of others/);
  assert.doesNotMatch(stdout, /Get started/);
});
test('refuses the SDK of the maps without its notice', () => {
  const { status, stderr } = checkMaker(sdk, { 'README.md': 'Get started' });
  assert.equal(status, 1);
  assert.match(stderr, /@arcgis\/core.*notice/);
});
test('refuses another version of the SDK, alone or beside the one that is known', () => {
  for (const versions of [['5.2.14'], [...sdk.versions, '5.2.14']]) {
    const { status, stderr } = checkMaker({ ...sdk, versions }, { 'LICENSE.md': 'COPYRIGHT' });
    assert.equal(status, 1);
    assert.match(stderr, /@arcgis\/core .*5\.2\.14/);
  }
});
test('refuses a package of the same maker that is not named', () => {
  const { status, stderr } = checkMaker({ name: '@arcgis/other', versions: ['5.2.13'] }, { LICENSE: 'x' });
  assert.equal(status, 1);
  assert.match(stderr, /@arcgis\/other 5\.2\.13/);
});
test('accepts a choice between licences when each one is allowed', () => {
  assert.equal(check({ '(MIT OR CC0-1.0)': [mit] }).status, 0);
});
// As in the image without the maps, which has no package for them.
test('refuses what comes with the SDK of the maps when their package is not there', () => {
  const root = mkdtempSync(join(tmpdir(), 'no-maps-'));
  try {
    mkdirSync(join(root, 'scripts'));
    const script = join(root, 'scripts/licenses.mjs');
    copyFileSync(join(import.meta.dirname, 'licenses.mjs'), script);
    for (const [name, version] of [
      ['@amcharts/amcharts5', '5.20.8'],
      ['markerjs2', '2.32.7'],
    ]) {
      const { status, stderr } = checkMaker({ name, versions: [version] }, { LICENSE: 'x' }, script);
      assert.equal(status, 1);
      assert.ok(stderr.includes(`${name} ${version}`));
    }
  } finally {
    rmSync(root, { recursive: true });
  }
});
