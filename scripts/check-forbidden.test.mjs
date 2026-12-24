import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { findForbidden } from './check-forbidden.mjs';

const script = resolve(import.meta.dirname, 'check-forbidden.mjs');

function repo(files) {
  const cwd = mkdtempSync(join(tmpdir(), 'forbidden-'));
  spawnSync('git', ['init', '-q'], { cwd });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(cwd, name), text);
  spawnSync('git', ['add', '-A'], { cwd });
  return cwd;
}
function run(cwd, env = {}, args = []) {
  const { FORBIDDEN_TERMS: _a, FORBIDDEN_TERMS_FILE: _b, ...base } = process.env;
  return spawnSync('node', [script, ...args], { cwd, env: { ...base, ...env }, encoding: 'utf8' });
}

test('ignores case and accents, reports line numbers', () => {
  assert.deepEqual(findForbidden('ok\nVILLE-ÉTOILE\n', ['ville-etoile']), [2]);
});
test('matches whole words only', () => {
  assert.deepEqual(findForbidden('metropolis', ['metro']), []);
  assert.deepEqual(findForbidden('https://sig.metro.example', ['metro']), [1]);
});
test('treats terms as literal text, not patterns', () => {
  assert.deepEqual(findForbidden('axb', ['a.b']), []);
});
test('fails without printing the term', () => {
  const r = run(repo({ 'a.txt': 'fine\nsecretville\n' }), { FORBIDDEN_TERMS: 'secretville' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /a\.txt:2/);
  assert.doesNotMatch(r.stdout + r.stderr, /secretville/);
});
test('checks file names, without printing them', () => {
  const r = run(repo({ 'secretville.txt': 'x' }), { FORBIDDEN_TERMS: 'secretville' });
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stdout + r.stderr, /secretville/);
});
test('--staged reads the index, not the working tree', () => {
  const cwd = repo({ 'a.txt': 'secretville' });
  writeFileSync(join(cwd, 'a.txt'), 'clean');
  assert.equal(run(cwd, { FORBIDDEN_TERMS: 'secretville' }, ['--staged']).status, 1);
});
test('fails closed when the list is missing or empty', () => {
  const cwd = repo({ 'a.txt': 'x' });
  assert.equal(run(cwd).status, 2);
  assert.equal(run(cwd, { FORBIDDEN_TERMS: ' \n' }).status, 2);
});
test('fails closed when the list file does not exist', () => {
  assert.equal(run(repo({ 'a.txt': 'x' }), { FORBIDDEN_TERMS_FILE: '/nonexistent/terms' }).status, 2);
});
test('still checks when invoked through a symlinked path', () => {
  const cwd = repo({ 'a.txt': 'secretville' });
  const link = join(cwd, 'link.mjs');
  symlinkSync(script, link);
  const env = { ...process.env, FORBIDDEN_TERMS: 'secretville' };
  assert.equal(spawnSync('node', [link], { cwd, env }).status, 1);
});
test('--staged handles binary files and symlinks', () => {
  const cwd = repo({ 'a.bin': Buffer.from([0, 255, 254, 10, 0, 200]) });
  symlinkSync('/nonexistent/target', join(cwd, 'dangling'));
  symlinkSync('.', join(cwd, 'dir'));
  spawnSync('git', ['add', '-A'], { cwd });
  const clean = run(cwd, { FORBIDDEN_TERMS: 'secretville' }, ['--staged']);
  assert.equal(clean.status, 0, clean.stderr);
  symlinkSync('/srv/secretville', join(cwd, 'leak'));
  spawnSync('git', ['add', '-A'], { cwd });
  const r = run(cwd, { FORBIDDEN_TERMS: 'secretville' }, ['--staged']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /leak:1/);
});
// An index entry whose object does not exist: gitlink (160000) or unreadable file (100644).
function addMissing(cwd, mode, name) {
  const entry = `${mode},${'1'.repeat(40)},${name}`;
  assert.equal(spawnSync('git', ['update-index', '--add', '--cacheinfo', entry], { cwd }).status, 0);
}
for (const args of [[], ['--staged']]) {
  test(`checks the name of a gitlink but not its content ${args}`, () => {
    const cwd = repo({ 'a.txt': 'x' });
    addMissing(cwd, '160000', 'module');
    const clean = run(cwd, { FORBIDDEN_TERMS: 'secretville' }, args);
    assert.equal(clean.status, 0, clean.stderr);
    addMissing(cwd, '160000', 'secretville');
    const r = run(cwd, { FORBIDDEN_TERMS: 'secretville' }, args);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /name of file #3/);
    assert.doesNotMatch(r.stdout + r.stderr, /secretville/);
  });
  test(`reports an unreadable file without printing its path ${args}`, () => {
    const cwd = repo({ 'z.txt': 'secretville' });
    addMissing(cwd, '100644', 'secretville');
    const r = run(cwd, { FORBIDDEN_TERMS: 'secretville' }, args);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^Cannot read file #1$/m);
    assert.match(r.stderr, /z\.txt:1/);
    assert.doesNotMatch(r.stdout + r.stderr, /secretville/);
  });
}
test('still checks on a Node version without import.meta.main', () => {
  const cwd = repo({ 'a.txt': 'secretville' });
  const old = join(mkdtempSync(join(tmpdir(), 'old-')), 'check.mjs');
  writeFileSync(old, readFileSync(script, 'utf8').replaceAll('import.meta.main', 'undefined'));
  const env = { ...process.env, FORBIDDEN_TERMS: 'secretville' };
  assert.equal(spawnSync('node', [old], { cwd, env }).status, 1);
});
test('finds accented terms in Latin-1 content', () => {
  const cwd = repo({ 'a.txt': Buffer.from('ok\nVille-Étoile\n', 'latin1') });
  const r = run(cwd, { FORBIDDEN_TERMS: 'ville-étoile' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /a\.txt:2/);
});
// Fixed bytes standing for a binary file: the invented short term is there by chance.
const noise = Buffer.from([0x89, 0x01, 0x20, ...Buffer.from('zyx'), 0x00, 0xff, 0x0a]);

test('ignores short terms on lines with control characters', () => {
  assert.deepEqual(findForbidden('\0 zyx \0\nzyx\n', ['zyx'], true), [2]);
  assert.equal(run(repo({ 'a.bin': noise }), { FORBIDDEN_TERMS: 'zyx' }).status, 0);
});
test('still finds other terms on lines with control characters', () => {
  assert.deepEqual(findForbidden('\0 secretville zyx \0', ['zyx', 'secretville'], true), [1]);
});
test('tab, form feed and carriage return do not make a line binary', () => {
  assert.deepEqual(findForbidden('\tzyx\r\n\fzyx\n', ['zyx'], true), [1, 2]);
});
test('reads as Latin-1 only the lines that are not valid UTF-8', () => {
  // Valid UTF-8 for U+0144 z y x: as Latin-1, its last byte would look like a word boundary.
  const valid = Buffer.from('\u0144zyx\n');
  assert.equal(run(repo({ 'a.txt': valid }), { FORBIDDEN_TERMS: 'zyx' }).status, 0);
  const mixed = Buffer.concat([valid, Buffer.from('Z\xffx\n', 'latin1')]);
  const r = run(repo({ 'a.txt': mixed }), { FORBIDDEN_TERMS: 'z\xffx' });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'Forbidden term: a.txt:2\n');
});
test('finds short terms next to control characters in messages and file names', () => {
  const cwd = repo({ '\x01zyx': 'x', message: '\x01 zyx' });
  assert.match(run(cwd, { FORBIDDEN_TERMS: 'zyx' }).stderr, /name of file #1/);
  assert.equal(run(cwd, { FORBIDDEN_TERMS: 'zyx' }, ['--message', 'message']).status, 1);
});
test('ignores ANSI sequences around and inside terms', () => {
  const text = '\x1b[31msecretville\x1b[0m\nsecret\x1b[1;4mville\n\x1b[31mzyx\n';
  assert.deepEqual(findForbidden(text, ['secretville', 'zyx'], true), [1, 2, 3]);
});
test('still finds a term that starts like the end of an ANSI sequence', () => {
  assert.deepEqual(findForbidden('\x1b[secretville', ['secretville'], true), [1]);
});
