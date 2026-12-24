import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';

// Runs the script with a pnpm that answers with the given licences.
function check(licenses) {
  const bin = mkdtempSync(join(tmpdir(), 'licenses-'));
  try {
    writeFileSync(join(bin, 'answer.json'), JSON.stringify(licenses));
    writeFileSync(join(bin, 'pnpm'), `#!/bin/sh\ncat '${join(bin, 'answer.json')}'\n`, { mode: 0o755 });
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [join(import.meta.dirname, 'licenses.mjs')],
      {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` },
      },
    );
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
    /^a-font 5\.3\.2 OFL-1\.1\ncldr-core 49\.1\.0 Unicode-3\.0\nhyph-fr 2\.13 MIT\nkind 1\.0\.0, 2\.0\.0 MIT\n/,
  );
});
for (const license of ['AGPL-3.0-only', 'Unknown', '(MIT AND GPL-3.0-only)', 'constructor']) {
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
