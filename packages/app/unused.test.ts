import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build, type Rolldown } from 'vite';
import { expect, test } from 'vitest';
import { UNUSED, withoutUnused } from './unused.ts';

// Zod is a dependency of `core` alone.
const ZOD = join(import.meta.dirname, '../core/src/schema/zod.ts');
const ENTRY = '\0entry';

/** What the build makes of Zod, run as the browser would. */
async function built(unused = UNUSED): Promise<typeof import('../core/src/schema/zod.ts')> {
  const output = (await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      withoutUnused(unused),
      {
        name: 'entry',
        resolveId: (id) => (id === ENTRY ? id : null),
        load: (id) => (id === ENTRY ? `export { z } from ${JSON.stringify(ZOD)};` : null),
      },
    ],
    build: {
      write: false,
      rolldownOptions: { input: ENTRY, preserveEntrySignatures: 'strict', output: { format: 'es' } },
    },
  })) as Rolldown.RolldownOutput;
  const { code } = output.output[0];
  return import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(code)}`);
}

test('the build still validates, and throws at once when a JSON Schema is asked for', async () => {
  // As in a browser: the tests share the messages of the whole Zod.
  Reflect.deleteProperty(globalThis, '__zod_globalConfig');
  const { z } = await built(UNUSED.filter(([file]) => file.source.includes('zod')));
  const schema = z.object({ size: z.number().min(2) });
  expect(schema.safeParse({ size: 3 }).success).toBe(true);
  const { error } = schema.safeParse({ size: 1 });
  expect(error?.issues).toMatchObject([{ code: 'too_small', path: ['size'], message: 'too_small' }]);
  // Two levels of a schema that holds itself.
  const tree: import('../core/src/schema/zod.ts').z.ZodType = z.strictObject({
    in: z.lazy(() => tree).optional(),
  });
  expect(tree.safeParse({ in: { in: {} } }).success).toBe(true);
  expect(tree.safeParse({ in: { in: { out: 1 } } }).success).toBe(false);
  // Our own messages stay.
  expect(z.string().max(2, 'ours').safeParse('abc').error?.issues[0]?.message).toBe('ours');
  const refusal = 'not in this build';
  expect(() => z.toJSONSchema(schema)).toThrow(refusal);
  expect(() => schema.toJSONSchema()).toThrow(refusal);
  expect(() => schema['~standard'].jsonSchema?.input({ target: 'draft-2020-12' })).toThrow(refusal);
});

test('a part to leave out that is in no file stops the build', async () => {
  await expect(built()).rejects.toThrow(/In no file of this build: .*prosemirror-history.*@tiptap/s);
});

test.each([
  'zod/v4/classic/schemas.js',
  'zod/v4/locales/en.js',
  'zod/v4/core/errors.js',
  'prosemirror-history/dist/index.js',
  '@tanstack/query-core/build/modern/mutationCache.js',
  '@tanstack/query-core/build/modern/infiniteQueryBehavior.js',
  '@tiptap/core/dist/index.js',
  'prosemirror-view/dist/index.js',
  'prosemirror-transform/dist/index.js',
  'arcgis-rest-request/dist/esm/utils/warn-deprecated-request-options.js',
  'arcgis-rest-request/dist/esm/utils/normalize-deprecated-request-options.js',
  'arcgis-rest-request/dist/esm/utils/sendNoCorsRequest.js',
  'react-aria-components/dist/private/ListBox.mjs',
  'react-aria/dist/private/interactions/useLongPress.mjs',
  'react-aria/dist/private/interactions/useContextMenu.mjs',
])('a version of %s without the part to leave out stops the build', (path) => {
  const dir = mkdtempSync(join(tmpdir(), 'unused-'));
  const file = join(dir, path);
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'export const other = 1;');
    const load = withoutUnused().load as (id: string) => string | null;
    expect(() => load(file)).toThrow(`${file}: Not once in this version`);
    expect(load(join(dir, 'other.js'))).toBeNull();
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('the messages for a developer are left out, and only those', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'unused-'));
  const file = join(dir, 'node_modules/prosemirror-model/index.js');
  const source = `export const refuse = (at) => { throw new RangeError("Position " + at + " (out)"); };
class StepError extends Error {}
export const step = () => { throw new StepError('read'); };
export const compared = () => { throw new Error("[tiptap error]: Invalid JSON content"); };
export const again = (error) => { throw new Error('a', { cause: error }); };
export const read = (text) => (text ? text : console.warn("Nothing (", String(text)));`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, source);
    const output = (await build({
      configFile: false,
      logLevel: 'silent',
      plugins: [withoutUnused([])],
      build: { write: false, lib: { entry: file, formats: ['es'] }, minify: false },
    })) as Rolldown.RolldownOutput[];
    const code = output[0]?.output[0].code ?? '';
    const { refuse, step, compared, again, read } = await import(
      /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(code)}`
    );
    expect(() => refuse(3)).toThrow(new RangeError());
    expect(() => step()).toThrow('read');
    expect(() => compared()).toThrow('Invalid JSON content');
    expect(() => again()).toThrow('a');
    expect(read('kept')).toBe('kept');
    expect(read('')).toBeUndefined();
    expect(code).not.toMatch(/Position|Nothing/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('the tests of the application do without them too', async () => {
  const { z } = await import('../core/src/schema/zod.ts');
  expect(z.string()).toHaveProperty('regex');
  expect(z.string()).not.toHaveProperty('email');
  const { extensions } = await import('@tiptap/core');
  const commands = extensions.Commands.config.addCommands?.call({} as never);
  expect(commands).toHaveProperty('toggleMark');
  expect(commands).not.toHaveProperty('wrapIn');
});
