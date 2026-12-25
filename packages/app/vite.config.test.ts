import { join } from 'node:path';
import { build, type Rolldown } from 'vite';
import { expect, test } from 'vitest';
import { withoutJsonSchema } from './vite.config.ts';

// Zod is a dependency of `core` alone.
const ZOD = join(import.meta.dirname, '../core/src/schema/zod.ts');
const ENTRY = '\0entry';

/** What the build makes of Zod, run as the browser would. */
async function built(): Promise<typeof import('../core/src/schema/zod.ts')> {
  const output = (await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      withoutJsonSchema,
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
  const { z } = await built();
  const schema = z.object({ size: z.number().min(2) });
  expect(schema.safeParse({ size: 3 }).success).toBe(true);
  expect(schema.safeParse({ size: 1 }).success).toBe(false);
  const refusal = 'not in this build';
  expect(() => z.toJSONSchema(schema)).toThrow(refusal);
  expect(() => schema.toJSONSchema()).toThrow(refusal);
  expect(() => schema['~standard'].jsonSchema?.input({ target: 'draft-2020-12' })).toThrow(refusal);
});
