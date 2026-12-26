import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';

/** What these modules load at once: neither types nor what import() asks for later. */
function loadedBy(modules: string[]): Set<string> {
  const found = new Set<string>();
  const visit = (module: string) => {
    if (found.has(module)) return;
    found.add(module);
    if (!/\.tsx?$/.test(module)) return;
    const source = readFileSync(module, 'utf8');
    for (const [, from = ''] of source.matchAll(/^(?:import|export) (?!type )(?:[^;']* from )?'([^']+)'/gm))
      visit(from.startsWith('.') ? resolve(module, '..', from) : from);
  };
  for (const module of modules) visit(resolve(import.meta.dirname, module));
  return found;
}

// They weigh half of its budget, and it shows no indicator.
test('the library loads neither the data client nor its cache', () => {
  const heavy = (modules: string[]) =>
    [...loadedBy(modules)].filter((module) => /^@(mapstudio\/data|tanstack|esri)/.test(module));
  expect(heavy(['data/open.ts'])).toEqual(['@mapstudio/data', '@tanstack/react-query']);
  const library = loadedBy(['main.tsx', 'routes/Library.tsx']);
  expect(library).toContain(resolve(import.meta.dirname, 'session.ts'));
  expect(heavy(['main.tsx', 'routes/Library.tsx'])).toEqual([]);
  expect(library).toContain(resolve(import.meta.dirname, 'persistence/api.ts'));
  expect(library).not.toContain(resolve(import.meta.dirname, 'persistence/sync.ts'));
});
test('the management screen loads its forms on demand, and nothing of the editor', () => {
  const heavy = (modules: string[]) =>
    [...loadedBy(modules)].filter((module) =>
      /SchemaForm|EntryForm|admin-labels|useBlockData|^@tanstack|^@mapstudio\/data/.test(module),
    );
  expect(heavy(['admin/Admin.tsx'])).toEqual([]);
  expect(heavy(['admin/forms.tsx'])).toContain(resolve(import.meta.dirname, 'admin/SchemaForm.tsx'));
  const all = [...loadedBy(['admin/Admin.tsx', 'admin/forms.tsx'])];
  expect(all.filter((module) => /\/editor\/|@tiptap/.test(module))).toEqual([]);
});
test('the editor loads the panels, the dialog and the writing of a text on demand', () => {
  const heavy = /BlockPanel|DataFields|ExportDialog|TextEditor|@tiptap/;
  expect([...loadedBy(['blocks/TextEditor.tsx'])].filter((module) => heavy.test(module))).not.toEqual([]);
  expect([...loadedBy(['routes/Editor.tsx'])].filter((module) => heavy.test(module))).toEqual([]);
});
test('the editor loads the choice between two versions on demand', () => {
  const dialog = resolve(import.meta.dirname, 'save/ChoiceDialog.tsx');
  expect(loadedBy(['save/SaveStatus.tsx'])).not.toContain(dialog);
});
test('no form of chart is loaded before a page has it', () => {
  const drawings = /charts\/shapes\/|charts\/paths/;
  expect([...loadedBy(['../../core/src/charts/shapes/basic.ts'])].filter((m) => drawings.test(m))).toContain(
    resolve(import.meta.dirname, '../../core/src/charts/paths.ts'),
  );
  expect([...loadedBy(['../../core/src/index.ts'])].filter((m) => drawings.test(m))).toEqual([]);
});
// `core/src/history/draft.ts` does its work: Immer only checks it, in the tests.
test('nothing of core loads Immer', () => {
  const core = loadedBy(['../../core/src/index.ts']);
  expect(core).toContain('zod');
  expect(core).not.toContain('immer');
});
