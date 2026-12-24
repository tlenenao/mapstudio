import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readFonts, runGhostscript, withTempFolder } from './files.ts';

// A real process in place of Ghostscript, first in PATH, and a temporary folder that only this test uses.
let folder: string;
const temporary = () => join(folder, 'tmp');
async function ghostscript(script: string) {
  const file = join(folder, 'bin', 'gs');
  await writeFile(file, `#!/bin/sh\n${script}\n`);
  await chmod(file, 0o755);
}
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'render-test-'));
  await mkdir(join(folder, 'bin'));
  await mkdir(temporary());
  vi.stubEnv('PATH', `${join(folder, 'bin')}:${process.env.PATH}`);
  vi.stubEnv('TMPDIR', temporary());
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(folder, { recursive: true });
});

test('the temporary folder is removed after a success and after a failure', async () => {
  const names: string[] = [];
  const fill = async (name: string) => {
    names.push(name);
    await writeFile(join(name, 'page.pdf'), 'x');
    return 'done';
  };
  expect(await withTempFolder(fill)).toBe('done');
  const failing = withTempFolder(async (name) => {
    await fill(name);
    throw new Error('failed');
  });
  await expect(failing).rejects.toThrow('failed');
  expect(new Set(names).size).toBe(2);
  expect(await readdir(temporary())).toEqual([]);
});

test('Ghostscript gets its arguments as they are, after the safe mode', async () => {
  await ghostscript(`for arg; do echo "$arg"; done > ${folder}/args`);
  expect(await runGhostscript(['-sDEVICE=png16m', '$(touch x); "a b"'], 5000)).toEqual({ log: '' });
  expect((await readFile(join(folder, 'args'), 'utf8')).trim().split('\n')).toEqual([
    '-q',
    '-dSAFER',
    '-dBATCH',
    '-dNOPAUSE',
    '-sDEVICE=png16m',
    '$(touch x); "a b"',
  ]);
});
test.each([
  ['a message on its output', 'echo "**** Error: lost text"', 'lost text'],
  ['a message on its error output', 'echo "warning: no font" >&2', 'no font'],
  ['a bad exit code', 'echo "undefined in x"; exit 1', 'undefined in x'],
  ['a bad exit code without a message', 'exit 3', 'gs'],
])('Ghostscript fails with %s', async (_label, script, message) => {
  await ghostscript(script);
  await expect(runGhostscript([], 5000)).rejects.toThrow(message);
});
test('Ghostscript is killed after its delay, with its temporary files', async () => {
  // The shell becomes the process that hangs, as Ghostscript would.
  await ghostscript('echo x > "$TMPDIR/gs_half"; exec sleep 30');
  const start = performance.now();
  await expect(runGhostscript([], 200)).rejects.toMatchObject({ statusCode: 504 });
  expect(performance.now() - start).toBeLessThan(5000);
  expect(await readdir(temporary())).toEqual([]);
});
test('the environment of the service does not reach Ghostscript', async () => {
  vi.stubEnv('GS_OPTIONS', '-dNOSAFER');
  await ghostscript('[ -z "$GS_OPTIONS" ] || echo "$GS_OPTIONS"');
  await expect(runGhostscript([], 5000)).resolves.toEqual({ log: '' });
});

test('gives both fonts in regular, bold and italic, as WOFF2', async () => {
  const fonts = await readFonts();
  expect(new Set(fonts.map(({ family, weight, italic }) => `${family} ${weight} ${italic}`)).size).toBe(8);
  for (const { base64 } of fonts)
    expect(Buffer.from(base64, 'base64').subarray(0, 4).toString('latin1')).toBe('wOF2');
});
