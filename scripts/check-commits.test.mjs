import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const script = resolve(import.meta.dirname, 'check-forbidden.mjs');
const ZERO = '0'.repeat(40);

function git(cwd, ...args) {
  const id = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=/dev/null'];
  return execFileSync('git', [...id, ...args], { cwd, encoding: 'utf8' }).trim();
}
// Each step is one commit: files to write (null deletes), and its message. Returns the hashes.
function history(...steps) {
  const cwd = mkdtempSync(join(tmpdir(), 'commits-'));
  git(cwd, 'init', '-q');
  const shas = steps.map(([files, message]) => {
    for (const [name, text] of Object.entries(files)) {
      if (text === null) rmSync(join(cwd, name));
      else writeFileSync(join(cwd, name), text);
    }
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '-qm', message);
    return git(cwd, 'rev-parse', 'HEAD');
  });
  return { cwd, shas };
}
function check(cwd, event, terms = 'secretville') {
  const { FORBIDDEN_TERMS: _a, FORBIDDEN_TERMS_FILE: _b, GITHUB_EVENT_PATH: _c, ...env } = process.env;
  if (terms) env.FORBIDDEN_TERMS = terms;
  if (event) {
    env.GITHUB_EVENT_PATH = join(mkdtempSync(join(tmpdir(), 'event-')), 'event.json');
    writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify(event));
  }
  const r = spawnSync('node', [script, '--commits'], { cwd, env, encoding: 'utf8' });
  assert.doesNotMatch(r.stdout + r.stderr, /secretville/);
  return r;
}
const pr = (base, head, title = 'ok', body = null, ref = 'topic') => ({
  pull_request: { base: { sha: base }, head: { sha: head, ref }, title, body },
});
const clean = [{ 'a.txt': 'a' }, 'base'];

test('finds a term in a commit message', () => {
  const { cwd, shas } = history(clean, [{ 'b.txt': 'b' }, 'subject\n\nsecretville']);
  const r = check(cwd, pr(shas[0], shas[1]));
  assert.equal(r.status, 1);
  assert.match(r.stderr, new RegExp(`${shas[1].slice(0, 10)} message:3`));
});
test('finds content and file names added then removed within the range', () => {
  const content = history(clean, [{ 'b.txt': 'secretville' }, 'x'], [{ 'b.txt': null }, 'y']);
  const r = check(content.cwd, pr(content.shas[0], content.shas[2]));
  assert.equal(r.status, 1);
  assert.match(r.stderr, new RegExp(`${content.shas[1].slice(0, 10)} patch:\\d+`));
  assert.doesNotMatch(r.stderr, new RegExp(content.shas[2].slice(0, 10)));
  const name = history(clean, [{ secretville: 'x' }, 'x'], [{ secretville: null }, 'y']);
  assert.equal(check(name.cwd, pr(name.shas[0], name.shas[2])).status, 1);
});
test('ignores commits outside the range and removed lines', () => {
  const { cwd, shas } = history([{ 'a.txt': 'secretville' }, 'x'], [{ 'a.txt': 'ok' }, 'y']);
  assert.equal(check(cwd, pr(shas[0], shas[1])).status, 0);
  assert.equal(check(cwd, { before: shas[0], after: shas[1] }).status, 0);
});
test('scans all history when the base is zero, missing or unknown', () => {
  const { cwd, shas } = history([{ 'a.txt': 'secretville' }, 'x'], [{ 'a.txt': 'ok' }, 'y']);
  for (const before of [ZERO, undefined, '1'.repeat(40), '--all']) {
    assert.equal(check(cwd, { before, after: shas[1] }).status, 1);
  }
  assert.equal(check(cwd).status, 1);
});
test('fails when the head is unknown', () => {
  const { cwd, shas } = history(clean);
  assert.equal(check(cwd, pr(shas[0], '1'.repeat(40))).status, 1);
});
test('finds a line that only exists in a merge commit', () => {
  const { cwd, shas } = history(clean);
  git(cwd, 'checkout', '-qb', 'side');
  git(cwd, 'commit', '-q', '--allow-empty', '-m', 'side');
  git(cwd, 'checkout', '-q', '-');
  git(cwd, 'merge', '-q', '--no-ff', '--no-commit', 'side');
  writeFileSync(join(cwd, 'a.txt'), 'secretville');
  git(cwd, 'commit', '-qam', 'merge');
  assert.equal(check(cwd, pr(shas[0], git(cwd, 'rev-parse', 'HEAD'))).status, 1);
});
test('checks the pull request title and body', () => {
  const { cwd, shas } = history(clean);
  const title = check(cwd, pr(shas[0], shas[0], 'about secretville'));
  assert.equal(title.status, 1);
  assert.match(title.stderr, /pull request title:1/);
  const body = check(cwd, pr(shas[0], shas[0], 'ok', 'fine\r\nsecretville'));
  assert.equal(body.status, 1);
  assert.match(body.stderr, /pull request body:2/);
  assert.equal(check(cwd, pr(shas[0], shas[0])).status, 0);
});
test('checks the pull request branch name', () => {
  const { cwd, shas } = history(clean);
  const r = check(cwd, pr(shas[0], shas[0], 'ok', null, 'fix/secretville'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /pull request branch:1/);
});
test('finds short terms next to control characters in messages and pull request text', () => {
  const clear = history(clean);
  const [sha] = clear.shas;
  const texts = [
    ['\x01 zyx', null],
    ['ok', '\x01 zyx'],
    ['ok', null, '\x01zyx'],
  ];
  for (const text of texts) assert.equal(check(clear.cwd, pr(sha, sha, ...text), 'zyx').status, 1);
  const { cwd, shas } = history(clean, [{ 'b.bin': '\x01 zyx' }, 'ok'], [{ 'b.txt': 'b' }, 'x\n\n\x01 zyx']);
  assert.equal(check(cwd, pr(shas[0], shas[1]), 'zyx').status, 0);
  assert.match(check(cwd, pr(shas[1], shas[2]), 'zyx').stderr, /message:3/);
});
test('fails closed without the list of terms', () => {
  assert.equal(check(history(clean).cwd, null, null).status, 2);
});
