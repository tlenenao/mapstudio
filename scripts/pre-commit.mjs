import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const root = git('rev-parse', '--show-toplevel');
const env = { ...process.env };
if (env.FORBIDDEN_TERMS === undefined && env.FORBIDDEN_TERMS_FILE === undefined) {
  // The common Git directory belongs to the main checkout, even from a worktree.
  const main = dirname(resolve(git('rev-parse', '--git-common-dir')));
  env.FORBIDDEN_TERMS_FILE = join(main, '../forbidden-terms.txt');
}

function run(command, args) {
  const { status, error } = spawnSync(command, args, { cwd: root, env, stdio: 'inherit' });
  if (error) console.error(`${command}: ${error.code}. Run: node scripts/setup-hooks.mjs`);
  return status === 0;
}

const check = (...args) => run(process.execPath, [join(import.meta.dirname, 'check-forbidden.mjs'), ...args]);
const messageFile = process.argv[2]; // given by the commit-msg hook only
const results = messageFile
  ? [check('--message', messageFile)]
  : [
      check('--staged'),
      run(join(root, '.tools/gitleaks'), ['git', '--staged', '--redact', '--no-banner', '.']),
    ];
process.exitCode = results.every(Boolean) ? 0 : 1;
