import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function findForbidden(text, terms) {
  const words = terms.map((t) => escape(fold(t))).join('|');
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'u');
  return text.split('\n').flatMap((line, i) => (re.test(fold(line)) ? [i + 1] : []));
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
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  const staged = process.argv.includes('--staged');
  const files = (staged
    ? git('diff', '--cached', '--name-only', '--diff-filter=d', '-z')
    : git('ls-files', '-z')
  ).split('\0').filter(Boolean);
  let failed = false;
  for (const [i, file] of files.entries()) {
    const badName = findForbidden(file, terms).length > 0;
    if (badName) console.error(`Forbidden term in the name of file #${i + 1} of the list`);
    const lines = findForbidden(git('show', `:${file}`), terms);
    for (const n of lines) console.error(`Forbidden term: ${badName ? `file #${i + 1}` : file}:${n}`);
    failed ||= badName || lines.length > 0;
  }
  return failed ? 1 : 0;
}

if (import.meta.main) process.exitCode = main();
