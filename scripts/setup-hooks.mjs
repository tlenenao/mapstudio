import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';

const VERSION = '8.30.1';
const SHA256 = '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb';
const url = `https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/gitleaks_${VERSION}_linux_x64.tar.gz`;

process.chdir(execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim());
execFileSync('git', ['config', 'core.hooksPath', '.githooks']);

if (!existsSync('.tools/gitleaks')) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`gitleaks download failed: HTTP ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(archive).digest('hex') !== SHA256) {
    throw new Error('gitleaks archive: checksum mismatch');
  }
  mkdirSync('.tools', { recursive: true });
  execFileSync('tar', ['-xzf', '-', '-C', '.tools', 'gitleaks'], { input: archive });
}
