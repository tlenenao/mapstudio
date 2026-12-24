import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function findForbidden(text, terms) {
  const words = terms.map((t) => escape(fold(t))).join('|');
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'u');
  return text.split('\n').flatMap((line, i) => (re.test(fold(line)) ? [i + 1] : []));
}

function scan(buffer, terms) {
  const text = buffer.toString();
  const lines = findForbidden(text, terms);
  if (!text.includes('\uFFFD')) return lines;
  return [...new Set([...lines, ...findForbidden(buffer.toString('latin1'), terms)])];
}

function loadTerms() {
  const { FORBIDDEN_TERMS, FORBIDDEN_TERMS_FILE } = process.env;
  const raw = FORBIDDEN_TERMS ?? (existsSync(FORBIDDEN_TERMS_FILE ?? '') ? readFileSync(FORBIDDEN_TERMS_FILE, 'utf8') : '');
  return raw.split('\n').map((t) => t.trim()).filter(Boolean);
}

function main() {
  const terms = loadTerms();
  if (terms.length === 0) {
    console.error('Forbidden terms list missing: set FORBIDDEN_TERMS or FORBIDDEN_TERMS_FILE.');
    return 2;
  }
  // Git's own messages may contain a path, hence a term: never show them.
  const git = (...args) =>
    execFileSync('git', args, { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  const list = (...args) => git(...args, '-z').toString().split('\0').filter(Boolean);
  process.chdir(git('rev-parse', '--show-toplevel').toString().replace(/\n$/, ''));
  let entries = list('ls-files', '-s').map((entry) => {
    const tab = entry.indexOf('\t');
    const [mode, sha] = entry.slice(0, tab).split(' ');
    return { mode, sha, file: entry.slice(tab + 1) };
  });
  if (process.argv.includes('--staged')) {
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
      for (const n of scan(git('cat-file', 'blob', sha), terms)) {
        console.error(`Forbidden term: ${badName ? `file #${i + 1}` : file}:${n}`);
        failed = true;
      }
    } catch {
      console.error(`Cannot read file #${i + 1}`);
      failed = true;
    }
  }
  return failed ? 1 : 0;
}

// Undefined on older Node versions: run the check rather than skip it.
if (import.meta.main !== false) process.exitCode = main();
