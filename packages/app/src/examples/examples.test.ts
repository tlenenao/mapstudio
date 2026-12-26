import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pageOf, parseDefinition, SCHEMA_VERSION, typedTableSchema } from '@mapstudio/core';
import { describe, expect, test } from 'vitest';
import { createApiClient } from '../persistence/api.ts';
import { createFakeService } from '../persistence/testing/service.ts';
import { EXAMPLES } from './index.ts';

const fresh = { token: 'first', username: 'demo', expiresAt: 0 };
const TAB = '00000000-0000-4000-8000-0000000000aa';

test('three examples with one format and one look each, then the guide', async () => {
  const parameters = await Promise.all(
    EXAMPLES.map(async ({ load }) => parseDefinition(await load()).parameters),
  );
  expect(parameters.map(({ format }) => format)).toEqual([
    'a4-portrait',
    'a4-landscape',
    'a3-portrait',
    'a4-portrait',
  ]);
  expect(new Set(parameters.map(({ theme }) => theme)).size).toBe(3);
  expect(new Set(EXAMPLES.map(({ id }) => id)).size).toBe(4);
});

// They are large: the library only holds their names.
test('the list does not load their contents', () => {
  const source = readFileSync(resolve(import.meta.dirname, 'index.ts'), 'utf8');
  expect(source).not.toMatch(/^import (?!type )/m);
  expect(source).toContain("import('./repairs.ts')");
  expect(source).toContain("import('./guide.ts')");
});

describe.each(EXAMPLES)('$name', ({ id, name, load }) => {
  test('it is accepted, in a version that the migrations know', async () => {
    const raw = await load();
    expect((raw as { schemaVersion: number }).schemaVersion).toBeLessThanOrEqual(SCHEMA_VERSION);
    const definition = parseDefinition(raw);
    expect(definition.title.text).toBe(name);
    // The two do not exist in every deployment.
    expect(definition.parameters).toMatchObject({ subject: null, entity: null });
  });

  // The guide has none.
  test.skipIf(id === 'guide')(
    'every figure comes from a typed table that says it is imaginary, with its date',
    async () => {
      const definition = parseDefinition(await load());
      const bindings = pageOf(definition).blocks.flatMap((block) => ('data' in block ? [block.data] : []));
      expect(bindings.length).toBeGreaterThan(2);
      expect(bindings.filter(({ from }) => from !== 'table')).toEqual([]);
      const used = new Set(bindings.map((data) => (data.from === 'table' ? data.table : '')));
      // None is left over.
      expect([...used].sort()).toEqual(definition.tables.map(({ id }) => id).sort());
      for (const table of definition.tables) {
        expect(typedTableSchema.parse(table).source).toBe('Données imaginaires');
        expect(table.date).toMatch(/^\d{4}-\d\d-\d\d$/);
      }
      // Nothing of a portal, a file or an address.
      const outside = ['map', 'image', 'qr'];
      expect(pageOf(definition).blocks.filter(({ type }) => outside.includes(type))).toEqual([]);
    },
  );

  test('opened twice, it gives two infographics, and the example does not change', async () => {
    const service = createFakeService();
    const auth = { freshToken: async () => fresh, refresh: async () => fresh };
    const api = createApiClient({ auth, fetch: service.fetch, tab: TAB });
    const before = JSON.stringify(await load());
    const open = async () => {
      const definition = parseDefinition(await load());
      const { id } = await api.create(definition, null);
      // What the person then does to their own copy.
      definition.title.text = 'Autre';
      pageOf(definition).blocks.length = 0;
      return id;
    };
    const [first, second] = [await open(), await open()];
    expect(first).not.toBe(second);
    expect((await api.list()).map(({ title }) => title)).toEqual([name, name]);
    expect((await api.read(second)).definition).toEqual(parseDefinition(JSON.parse(before)));
    expect(JSON.stringify(await load())).toBe(before);
  });
});
