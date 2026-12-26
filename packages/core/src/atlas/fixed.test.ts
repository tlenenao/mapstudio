import { expect, test } from 'vitest';
import { type Block, type Definition, neutralOptions, neutralRequest, newDefinition } from '../index.ts';
import { fixedTexts } from './fixed.ts';

const placement = { mode: 'grid', slot: 'main', order: 0, span: null } as const;
const words = (text: string, mode: 'auto' | 'locked' = 'locked', role: 'title' | 'body' = 'body'): Block => ({
  ...{ id: 'text', type: 'text', role, mode, alt: null, placement },
  text: [{ kind: 'body', align: 'left', runs: [{ text }] }],
});
const page = (...blocks: Block[]): Definition => ({
  ...newDefinition('page-1'),
  title: { mode: 'locked', text: 'Vélos' },
  pages: [{ id: 'page-1', blocks }],
});

test('the texts that hold a figure, or the name of the entity whatever its case and accents', () => {
  const fixed = (text: string, name: string | null = 'Émeraude') => fixedTexts(page(words(text)), name);
  expect(fixed('À Cobalt, 9 réparations')).toEqual(['À Cobalt, 9 réparations']);
  expect(fixed('Les ateliers d’EMERAUDE')).toEqual(['Les ateliers d’EMERAUDE']);
  expect(fixed('Les ateliers d’EMERAUDE', null)).toEqual([]);
  expect(fixed('Les réparations par quartier')).toEqual([]);
  // Whole words only.
  expect(fixed('Les payeurs', 'Aye')).toEqual([]);
  expect(fixed('Vu de Saint-Ay', 'Saint Ay')).toEqual(['Vu de Saint-Ay']);
});
test('the title of the file, but not the texts that the page writes by itself', () => {
  const definition = page(words('En 2024', 'auto', 'title'));
  expect(fixedTexts(definition, null)).toEqual([]);
  // Nobody writes this one again.
  expect(fixedTexts(page(words('En 2024', 'auto')), null)).toEqual(['En 2024']);
  expect(fixedTexts({ ...definition, title: { mode: 'locked', text: 'Bilan 2024' } }, null)).toEqual([
    'Bilan 2024',
  ]);
  expect(fixedTexts({ ...definition, title: { mode: 'auto', text: 'Bilan 2024' } }, null)).toEqual([]);
});
test('what is written around the figures too: titles, labels, annotations, the note, the tables', () => {
  const chart: Block = {
    ...{ id: 'chart', type: 'chart', kind: 'bar', mode: 'auto', placement },
    ...{ alt: 'Alternative 1', title: 'Titre 2' },
    data: {
      from: 'catalogue',
      request: { ...neutralRequest(), indicator: 'a@1', groupBy: { kind: 'none' }, compare: 'none' },
    },
    options: {
      ...neutralOptions(),
      target: { value: 9, label: 'Cible 3' },
      annotations: [{ kind: 'line', at: 'mean', label: 'Moyenne 4' }],
    },
  };
  const table: Block = {
    ...{ id: 'table', type: 'table', mode: 'auto', alt: null, title: null, placement },
    data: { from: 'table', table: 'typed', columns: [0] },
    decor: { bars: false, arrows: false, heat: false, sparkline: false },
  };
  const base = page(chart, table);
  const definition: Definition = {
    ...{ ...base, mentions: { ...base.mentions, note: 'Note 5' } },
    tables: ['typed', 'unused'].map((id) => ({
      ...{ id, name: `Relevé ${id}`, source: 'Atelier', date: '2026-01-15' },
      ...{ columns: [{ name: 'Vélos', kind: 'number' as const }], rows: [[6]] },
    })),
  };
  expect(fixedTexts(definition, null)).toEqual([
    ...['Note 5', 'Alternative 1', 'Titre 2', 'Cible 3', 'Moyenne 4', 'Relevé typed'],
  ]);
});
