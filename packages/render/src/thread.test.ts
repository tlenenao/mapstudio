import { spawnSync } from 'node:child_process';
import { getEventListeners } from 'node:events';
import { expect, test, vi } from 'vitest';
import { failure } from './failure.ts';
import { nextChild } from './testing/child.ts';
import { runThread } from './thread.ts';

const MODULE = new URL('./testing/misbehaves.ts', import.meta.url).href;
const NEVER = new AbortController().signal;
const refuse = (code: string | undefined) =>
  code === 'ERR_WORKER_OUT_OF_MEMORY' ? failure(422, 'Too heavy') : undefined;
const run = (task: string, value?: unknown, signal = NEVER, transfer: ArrayBuffer[] = []) =>
  runThread(MODULE, { task, value }, signal, { label: 'the test', refuse, transfer });

test('gives back what it was given, files of any size included', async () => {
  const large = new Uint8Array(5_000_000).map((_, i) => i % 251);
  const value = { text: 'été 🔧', none: null, missing: undefined, files: [large, new Uint8Array(), large] };
  const small = Buffer.from('shared with others');
  expect(await run('echo', value)).toEqual(value);
  expect(await run('echo', small)).toEqual(new Uint8Array(small));
  expect(await run('echo')).toBeUndefined();
});

test('empties the buffers to transfer, once sent', async () => {
  const file = new Uint8Array(300_000).fill(7);
  expect(await run('echo', file, NEVER, [file.buffer])).toEqual(new Uint8Array(300_000).fill(7));
  expect(file).toHaveLength(0);
});

test('a process that aborts, or whose memory is full: refused, and this one lives', async () => {
  for (const task of ['abort', 'full'])
    await expect(run(task)).rejects.toMatchObject({ statusCode: 422, message: 'Too heavy' });
  // Before it has read what it is given.
  const child = nextChild();
  const running = run('echo', new Uint8Array(50_000_000));
  running.catch(() => {});
  (await child).kill('SIGKILL');
  await expect(running).rejects.toMatchObject({ statusCode: 422 });
  expect(await run('echo', 1)).toBe(1);
});

test('nothing that it says reaches the log', async () => {
  const script = `
    import { runThread } from ${JSON.stringify(new URL('./thread.ts', import.meta.url).href)};
    for (const task of ['abort', 'refuse'])
      await runThread(${JSON.stringify(MODULE)}, { task }, new AbortController().signal, {
        label: 'the test', refuse: () => undefined,
      }).catch(({ message }) => console.log(message));`;
  const { stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
  });
  expect([stdout, stderr]).toEqual(['The process of the test stopped\nMap 4f: damaged\n', '']);
});

test('its own refusals keep their status and their block, and an end without a word is said', async () => {
  await expect(run('refuse')).rejects.toMatchObject({
    ...{ message: 'Map 4f: damaged', statusCode: 422, block: '4f' },
  });
  await expect(run('exit')).rejects.toThrow('The process of the test stopped');
});

test('refuses to send what is neither plain nor a file', async () => {
  await expect(run('echo', new Float64Array(2))).rejects.toThrow('cut short');
});

test('one that says much more than its answer does not hold its place for ever', async () => {
  await expect(run('flood', undefined, AbortSignal.timeout(3_000))).rejects.toThrow();
});

test('has no variable of ours', async () => {
  vi.stubEnv('DATABASE_PASSWORD', 'secret');
  expect(await run('environment')).toEqual({});
  vi.unstubAllEnvs();
});

test('is killed at the signal, and has ended when the answer comes', async () => {
  const stop = new AbortController();
  const late = failure(504, 'too long');
  const child = nextChild();
  const running = expect(run('forever', undefined, stop.signal)).rejects.toBe(late);
  const { pid } = await child;
  stop.abort(late);
  await running;
  expect(() => process.kill(pid as number, 0)).toThrow('ESRCH');
  expect(getEventListeners(stop.signal, 'abort')).toHaveLength(0);
  // Already stopped, it starts nothing.
  await expect(run('echo', 1, stop.signal)).rejects.toBe(late);
});

test('a process that the system cannot start is an error, and this one lives', async () => {
  const script = `
    import { closeSync, openSync } from 'node:fs';
    import { runThread } from ${JSON.stringify(new URL('./thread.ts', import.meta.url).href)};
    const open = [];
    try { for (;;) open.push(openSync('/dev/null')); } catch {}
    const error = await runThread('', 1, new AbortController().signal, {
      label: 'the test', refuse: () => undefined,
    }).catch((error) => error);
    await new Promise((resolve) => setTimeout(resolve, 100));
    open.forEach((file) => closeSync(file));
    console.log(error.code);`;
  const limited = 'ulimit -n 100; exec "$0" --input-type=module -e "$1"';
  const { stdout } = spawnSync('sh', ['-c', limited, process.execPath, script], { encoding: 'utf8' });
  expect(stdout).toBe('EMFILE\n');
});
