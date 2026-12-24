import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { FontFamily } from '@mapstudio/core';

// Lives in memory in the container: nothing may stay in it.
export async function withTempFolder<T>(use: (folder: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), 'mapstudio-'));
  try {
    return await use(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

const run = promisify(execFile);
// Without a shell. Ghostscript also exits with 0 after an error, a lost text or an ignored option: any message is
// a failure. Never give it a value of a document. What it says stays in `cause`, for the log of the service only.
export async function runGhostscript(args: readonly string[], signal: AbortSignal): Promise<void> {
  // Its own temporary files stay behind when it is killed.
  await withTempFolder(async (folder) => {
    signal.throwIfAborted();
    const running = run('gs', ['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', ...args], {
      killSignal: 'SIGKILL',
      env: { PATH: process.env.PATH, TMPDIR: folder },
    });
    // The `signal` option of Node would only ask politely, and would not wait for the end of the process.
    const stop = () => running.child.kill('SIGKILL');
    signal.addEventListener('abort', stop);
    const { stdout, stderr, error } = await running.then(
      (output) => ({ ...output, error: undefined }),
      (error) => ({ stdout: '', stderr: '', ...error, error }),
    );
    signal.removeEventListener('abort', stop);
    signal.throwIfAborted();
    const log = `${stdout}${stderr}`.trim();
    if (error || log !== '')
      throw new Error('Ghostscript failed', { cause: new Error((log || error.message).slice(0, 2000)) });
  });
}

export type FontFiles = readonly { family: FontFamily; weight: 400 | 700; italic: boolean; base64: string }[];

const PACKAGES: Record<FontFamily, string> = {
  'Source Sans 3': 'source-sans-3',
  'Source Serif 4': 'source-serif-4',
};
// The files of the editor, as WOFF2. Two for each style: as in its style sheet, the last one is looked up first.
export async function readFonts(): Promise<FontFiles> {
  const { resolve } = createRequire(import.meta.url);
  const files = Object.entries(PACKAGES).flatMap(([family, name]) =>
    ([400, 700] as const).flatMap((weight) =>
      [false, true].flatMap((italic) =>
        ['latin-ext', 'latin'].map((part) => ({
          family: family as FontFamily,
          weight,
          italic,
          path: `@fontsource/${name}/files/${name}-${part}-${weight}-${italic ? 'italic' : 'normal'}.woff2`,
        })),
      ),
    ),
  );
  return Promise.all(
    files.map(async ({ path, ...font }) => ({ ...font, base64: await readFile(resolve(path), 'base64') })),
  );
}
