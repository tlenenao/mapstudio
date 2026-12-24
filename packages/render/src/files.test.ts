import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readFonts, runGhostscript, withTempFolder } from './files.ts';

// A real process in place of Ghostscript, first in PATH, and a temporary folder that only this test uses.
let folder: string;
const { signal } = new AbortController();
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
  expect(await runGhostscript(['-sDEVICE=png16m', '$(touch x); "a b"'], signal)).toBeUndefined();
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
  ['more messages than it may send', `trap '' TERM; yes warning | head -c 3000000; exec sleep 30`, 'warning'],
  ['the end of its process', 'kill -9 $$', 'gs'],
])('Ghostscript fails with %s, told to the log of the service only', async (_label, script, message) => {
  await ghostscript(script);
  const error = await runGhostscript([], signal).catch((error) => error);
  expect(error.message).toBe('Ghostscript failed');
  expect(error.statusCode).toBeUndefined();
  expect(error.cause.message).toContain(message);
  expect(error.cause.message.length).toBeLessThanOrEqual(2000);
});
test('Ghostscript is killed with its temporary files when the export is given up', async () => {
  // The shell becomes the process that hangs, as Ghostscript would. It ignores a polite request.
  await ghostscript(`trap '' TERM; echo $$ > ${folder}/pid; echo x > "$TMPDIR/gs_half"; exec sleep 30`);
  const cancel = new AbortController();
  const reason = new Error('given up');
  const failed = expect(runGhostscript([], cancel.signal)).rejects.toBe(reason);
  const pid = await vi.waitFor(async () => {
    expect(await readdir(temporary(), { recursive: true })).toHaveLength(2);
    return Number(await readFile(join(folder, 'pid'), 'utf8'));
  });
  cancel.abort(reason);
  await failed;
  expect(() => process.kill(pid, 0)).toThrow('ESRCH');
  expect(await readdir(temporary())).toEqual([]);
});
test('Ghostscript does not start for an export already given up', async () => {
  await ghostscript(`touch ${folder}/started`);
  const reason = new Error('given up');
  await expect(runGhostscript([], AbortSignal.abort(reason))).rejects.toBe(reason);
  expect(await readdir(folder)).not.toContain('started');
});
test('a Ghostscript that is missing fails', async () => {
  vi.stubEnv('PATH', join(folder, 'nothing'));
  await expect(runGhostscript([], signal)).rejects.toThrow('Ghostscript failed');
});
test('the environment of the service does not reach Ghostscript', async () => {
  vi.stubEnv('GS_OPTIONS', '-dNOSAFER');
  await ghostscript('[ -z "$GS_OPTIONS" ] || echo "$GS_OPTIONS"');
  await runGhostscript([], signal);
});

test('gives both fonts in regular, bold and italic, as WOFF2', async () => {
  const fonts = await readFonts();
  expect(new Set(fonts.map(({ family, weight, italic }) => `${family} ${weight} ${italic}`)).size).toBe(8);
  for (const { base64 } of fonts)
    expect(Buffer.from(base64, 'base64').subarray(0, 4).toString('latin1')).toBe('wOF2');
});
