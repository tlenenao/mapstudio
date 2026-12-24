import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const hook = resolve(import.meta.dirname, 'pre-commit.mjs');
const setup = resolve(import.meta.dirname, 'setup-hooks.mjs');
const { FORBIDDEN_TERMS: _a, FORBIDDEN_TERMS_FILE: _b, ...env } = process.env;

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd,
    encoding: 'utf8',
  });
}
// A repo in its own parent folder, with a stub gitleaks exiting with the given code.
function repo({ text = 'clean', gitleaks = 0, terms = 'secretville' } = {}) {
  const parent = mkdtempSync(join(tmpdir(), 'hook-'));
  const cwd = join(parent, 'repo');
  mkdirSync(cwd);
  git(cwd, 'init', '-q');
  if (terms !== null) writeFileSync(join(parent, 'forbidden-terms.txt'), terms);
  if (gitleaks !== null) stubGitleaks(cwd, gitleaks);
  writeFileSync(join(cwd, '.gitignore'), '.tools/\n');
  writeFileSync(join(cwd, 'a.txt'), text);
  git(cwd, 'add', '-A');
  return cwd;
}
function stubGitleaks(cwd, code) {
  mkdirSync(join(cwd, '.tools'));
  const args = 'git --staged --redact --no-banner .';
  const stub = `#!/bin/sh\n[ $# -eq 5 ] && [ "$*" = "${args}" ] || exit 9\nexit ${code}\n`;
  writeFileSync(join(cwd, '.tools/gitleaks'), stub, { mode: 0o755 });
}
const status = (cwd) => spawnSync('node', [hook], { cwd, env }).status;

test('uses ../forbidden-terms.txt by default', () => {
  assert.equal(status(repo()), 0);
  assert.equal(status(repo({ text: 'secretville' })), 1);
});
test('fails closed without the list, without gitleaks, or when gitleaks fails', () => {
  assert.notEqual(status(repo({ terms: null })), 0);
  assert.notEqual(status(repo({ gitleaks: null })), 0);
  assert.notEqual(status(repo({ gitleaks: 1 })), 0);
});
test('finds the list from a worktree located elsewhere', () => {
  const cwd = repo();
  git(cwd, 'commit', '-qm', 'x');
  const tree = join(mkdtempSync(join(tmpdir(), 'tree-')), 'wt');
  git(cwd, 'worktree', 'add', '-q', tree);
  stubGitleaks(tree, 0);
  assert.equal(status(tree), 0);
  writeFileSync(join(tree, 'b.txt'), 'secretville');
  git(tree, 'add', '-A');
  assert.equal(status(tree), 1);
});

// A real commit through the real .githooks folder; Git ignores a hook that is not executable.
function commit(cwd, message) {
  symlinkSync(import.meta.dirname, join(cwd, 'scripts'));
  const hooks = resolve(import.meta.dirname, '../.githooks');
  const id = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];
  const args = [...id, '-c', `core.hooksPath=${hooks}`, 'commit', '-qm', message];
  return spawnSync('git', args, { cwd, env, encoding: 'utf8' });
}
test('Git runs the pre-commit hook', () => {
  assert.equal(commit(repo(), 'clean').status, 0);
  assert.notEqual(commit(repo({ text: 'secretville' }), 'clean').status, 0);
});

function runSetup(cwd) {
  // Replaces the network with a tampered archive.
  const stub = 'data:text/javascript,globalThis.fetch=async()=>new Response("tampered")';
  return spawnSync('node', ['--import', stub, setup], { cwd, env, encoding: 'utf8' });
}
test('setup enables the hooks and keeps an existing gitleaks', () => {
  const cwd = repo();
  assert.equal(runSetup(cwd).status, 0);
  assert.equal(git(cwd, 'config', 'core.hooksPath').trim(), '.githooks');
});
test('setup rejects an archive with a wrong checksum', () => {
  const cwd = repo({ gitleaks: null });
  const r = runSetup(cwd);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /checksum/i);
  assert.equal(existsSync(join(cwd, '.tools/gitleaks')), false);
});
test('Git runs the commit-msg hook', () => {
  const cwd = repo();
  const r = commit(cwd, 'subject\n\nabout secretville');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /message:3/);
  assert.doesNotMatch(r.stdout + r.stderr, /secretville/);
});
