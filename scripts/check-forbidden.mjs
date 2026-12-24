import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Below this length, a term can appear by chance in the random bytes of a binary file.
const MIN_BINARY_LENGTH = 5;
// Bytes 0x80 to 0x9F are left out: they are punctuation in Windows-1252 text.
// biome-ignore lint/suspicious/noControlCharactersInRegex: detecting them is the purpose
const CONTROL = /[\0-\x08\x0B\x0E-\x1F\x7F]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the final letter of a colour code hides a term
const ANSI = /\x1B\[[0-?]*[ -/]*[@-~]/g;

function matcher(words) {
  if (words.length === 0) return /(?!)/; // matches nothing
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}])`, 'u');
}

// Content of files and patches can be binary; messages, titles and names cannot.
export function findForbidden(text, terms, content = false) {
  const words = terms.map(fold);
  const all = matcher(words);
  const long = matcher(words.filter((w) => [...w].length >= MIN_BINARY_LENGTH));
  return text.split('\n').flatMap((line, i) => {
    const plain = line.replace(ANSI, '');
    const re = content && CONTROL.test(plain) ? long : all;
    return re.test(fold(plain)) || re.test(fold(line)) ? [i + 1] : [];
  });
}

function scan(buffer, terms, content) {
  const text = buffer.toString();
  const lines = findForbidden(text, terms, content);
  if (!text.includes('\uFFFD')) return lines;
  // Both decodings keep the same line breaks. Other lines are blanked to keep the numbers.
  const valid = text.split('\n').map((line) => !line.includes('\uFFFD'));
  const latin1 = buffer
    .toString('latin1')
    .split('\n')
    .map((line, i) => (valid[i] ? '' : line));
  return [...new Set([...lines, ...findForbidden(latin1.join('\n'), terms, content)])];
}

function loadTerms() {
  const { FORBIDDEN_TERMS, FORBIDDEN_TERMS_FILE } = process.env;
  const raw =
    FORBIDDEN_TERMS ??
    (existsSync(FORBIDDEN_TERMS_FILE ?? '') ? readFileSync(FORBIDDEN_TERMS_FILE, 'utf8') : '');
  return raw
    .split('\n')
    .map((t) => t.trim())
    .filter(Boolean);
}

// Git's own messages may contain a path, hence a term: never show them.
const git = (...args) =>
  execFileSync('git', args, { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
const list = (...args) =>
  git(...args, '-z')
    .toString()
    .split('\0')
    .filter(Boolean);

// Checks tracked files, or only the staged ones, as they are in the index.
function checkFiles(terms, staged) {
  process.chdir(git('rev-parse', '--show-toplevel').toString().replace(/\n$/, ''));
  let entries = list('ls-files', '-s').map((entry) => {
    const tab = entry.indexOf('\t');
    const [mode, sha] = entry.slice(0, tab).split(' ');
    return { mode, sha, file: entry.slice(tab + 1) };
  });
  if (staged) {
    const changed = new Set(list('diff', '--cached', '--name-only', '--no-renames', '--diff-filter=d'));
    entries = entries.filter(({ file }) => changed.has(file));
  }
  let failed = false;
  for (const [i, { mode, sha, file }] of entries.entries()) {
    const badName = findForbidden(file, terms).length > 0;
    if (badName) console.error(`Forbidden term in the name of file #${i + 1} of the list`);
    failed ||= badName;
    if (mode === '160000') continue; // submodule: no content in this repository
    try {
      const label = badName ? `file #${i + 1}` : file;
      failed = report(label, git('cat-file', 'blob', sha), terms, true) || failed;
    } catch {
      console.error(`Cannot read file #${i + 1}`);
      failed = true;
    }
  }
  return failed;
}

function report(label, buffer, terms, content = false) {
  const lines = scan(buffer, terms, content);
  for (const n of lines) console.error(`Forbidden term: ${label}:${n}`);
  return lines.length > 0;
}

// Checks the messages and added lines of the commits of a GitHub event, and the pull request text
// and branch name.
// The event is read from its file because Actions prints step variables in the public log.
function checkCommits(terms) {
  const path = process.env.GITHUB_EVENT_PATH;
  const { pull_request: pr, before, after } = path ? JSON.parse(readFileSync(path, 'utf8')) : {};
  const base = pr ? pr.base.sha : before;
  const head = pr ? pr.head.sha : (after ?? 'HEAD');
  let range = [head];
  try {
    git('cat-file', '-e', `${base}^{commit}`);
    range = [head, `^${base}`];
  } catch {} // new branch or rewritten history: scan everything
  let failed = false;
  for (const sha of git('rev-list', ...range, '--')
    .toString()
    .split('\n')
    .filter(Boolean)) {
    const label = sha.slice(0, 10);
    failed = report(`${label} message`, git('show', '-s', '--format=%B', sha), terms) || failed;
    failed = report(`${label} patch`, addedLines(sha), terms, true) || failed;
  }
  failed = report('pull request branch', Buffer.from(pr?.head.ref ?? ''), terms) || failed;
  failed = report('pull request title', Buffer.from(pr?.title ?? ''), terms) || failed;
  return report('pull request body', Buffer.from(pr?.body ?? ''), terms) || failed;
}

// Blanks other lines, so line numbers stay those of the patch. "+++" headers keep file names.
function addedLines(sha) {
  const patch = git(
    ...['-c', 'core.quotePath=false', 'diff-tree', '--root', '-p', '-U0', '--text', '--no-renames'],
    ...['--no-ext-diff', '--no-textconv', '--diff-merges=first-parent', '--no-commit-id', sha],
  );
  const lines = patch.toString('latin1').split('\n');
  return Buffer.from(lines.map((l) => (l[0] === '+' ? l.slice(1) : '')).join('\n'), 'latin1');
}

function main([mode, file]) {
  const terms = loadTerms();
  if (terms.length === 0) {
    console.error('Forbidden terms list missing: set FORBIDDEN_TERMS or FORBIDDEN_TERMS_FILE.');
    return 2;
  }
  try {
    if (mode === '--commits') return checkCommits(terms) ? 1 : 0;
    if (mode === '--message') return report('message', readFileSync(file), terms) ? 1 : 0;
    return checkFiles(terms, mode === '--staged') ? 1 : 0;
  } catch {
    console.error('Forbidden terms check failed to run.'); // details could contain a term
    return 1;
  }
}

// Undefined on older Node versions: run the check rather than skip it.
if (import.meta.main !== false) process.exitCode = main(process.argv.slice(2));
