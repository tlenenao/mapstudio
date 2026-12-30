import { expect, test } from 'vitest';
import {
  type Block,
  type Definition,
  neutralLayer,
  neutralOptions,
  neutralRequest,
  neutralSpec,
  newDefinition,
  newMapBlock,
} from '../index.ts';
import { blocksNaming, fixedTexts } from './fixed.ts';

const placement = { mode: 'grid', slot: 'main', order: 0, span: null } as const;
const words = (text: string, mode: 'auto' | 'locked' = 'locked', role: 'title' | 'body' = 'body'): Block => ({
  ...{ id: 'text', type: 'text', role, mode, alt: null, group: null, placement },
  text: [{ kind: 'body', align: 'left', runs: [{ text }] }],
});
const page = (...blocks: Block[]): Definition => ({
  ...newDefinition('page-1'),
  title: { mode: 'locked', text: 'Vélos' },
  pages: [{ id: 'page-1', grid: null, blocks }],
});

test('the texts that hold a figure, or the name of the entity whatever its case and accents', () => {
  const fixed = (text: string, ...names: string[]) => fixedTexts(page(words(text)), names);
  expect(fixed('À Cobalt, 9 réparations')).toEqual(['À Cobalt, 9 réparations']);
  expect(fixed('Les ateliers d’EMERAUDE', 'Émeraude')).toEqual(['Les ateliers d’EMERAUDE']);
  expect(fixed('Les ateliers d’EMERAUDE')).toEqual([]);
  expect(fixed('Les réparations par quartier', 'Émeraude')).toEqual([]);
  // Of any entity of the atlas.
  expect(fixed('Amber fait mieux que tous', 'Cobalt', 'Amber')).toEqual(['Amber fait mieux que tous']);
  for (const text of ['Vu de Sacré-Coeur', 'Vu du SACRÉ CŒUR', 'Vu de Sacré\u00ad-Cœur', 'Vu du sacrecoeur'])
    expect(fixed(text, 'Sacré-Cœur')).toEqual([text]);
  // Short names: whole words only.
  expect(fixed('Les payeurs', 'Aye')).toEqual([]);
  expect(fixed('Vu de Saint-Ay', 'Saint Ay')).toEqual(['Vu de Saint-Ay']);
});
test('a unit or a gas is no figure', () => {
  const fixed = (text: string) => fixedTexts(page(words(text)), []).length;
  for (const text of ['Émissions de CO2', 'Surface en m²', 'Des km2 de toits', 'Des PM2,5 et du NO₂'])
    expect([text, fixed(text)]).toEqual([text, 0]);
  for (const text of ['9 m²', '12 t de CO2', 'En CO24', 'CO2 : 3 t', 'Zone Z05'])
    expect([text, fixed(text)]).toEqual([text, 1]);
});
test('the title of a legend and the address of a code', () => {
  const layer = neutralLayer('zones', 'https://layers.example/arcgis/rest/services/zones/FeatureServer/0');
  const spec = { ...neutralSpec('single'), title: 'Vélos de Cobalt' };
  const map = newMapBlock('map', placement, null);
  const url = 'https://workshop.example/zones/%C3%A9meraude';
  const definition = page(
    {
      ...map,
      layers: [{ ...layer, style: { spec, renderer: { type: 'simple', symbol: null }, edited: false } }],
    } as never,
    { ...{ id: 'qr', type: 'qr', mode: 'locked', alt: null, group: null, placement }, url },
  );
  expect(fixedTexts(definition, ['Cobalt', 'Émeraude'])).toEqual(['Vélos de Cobalt', url]);
  // The figures of its writing are none.
  expect(fixedTexts(definition, ['Amber'])).toEqual([]);
});
test('the title of the file, but not the texts that the page writes by itself', () => {
  const definition = page(words('En 2024', 'auto', 'title'));
  expect(fixedTexts(definition, [])).toEqual([]);
  // Nobody writes this one again.
  expect(fixedTexts(page(words('En 2024', 'auto')), [])).toEqual(['En 2024']);
  expect(fixedTexts({ ...definition, title: { mode: 'locked', text: 'Bilan 2024' } }, [])).toEqual([
    'Bilan 2024',
  ]);
  expect(fixedTexts({ ...definition, title: { mode: 'auto', text: 'Bilan 2024' } }, [])).toEqual([]);
});
test('what is written around the figures too: titles, labels, annotations, the note, the tables', () => {
  const chart: Block = {
    ...{ id: 'chart', type: 'chart', kind: 'bar', mode: 'auto', group: null, placement },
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
    ...{ id: 'table', type: 'table', mode: 'auto', alt: null, group: null, title: null, placement },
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
  expect(fixedTexts(definition, [])).toEqual([
    ...['Note 5', 'Alternative 1', 'Titre 2', 'Cible 3', 'Moyenne 4', 'Relevé typed'],
  ]);
});

test('the blocks that name the entity of the page, even beside a figure', () => {
  const at = (id: string, text: string, mode?: 'auto') => ({ ...words(text, mode, 'title'), id });
  const definition = page(
    at('named', 'À Émeraude, 9 réparations'),
    at('other', 'À Cobalt, 9 réparations'),
    // Written again for each entity.
    at('auto', 'Émeraude', 'auto'),
  );
  expect(blocksNaming(definition, 'Émeraude')).toEqual(['named']);
  definition.title.text = 'Vélos d’Émeraude';
  expect(blocksNaming(definition, 'Émeraude')).toEqual(['', 'named']);
});
test('a block that stays on its own entity may name it', () => {
  const entity = { level: 'zone', code: 'Z1' };
  const request = {
    ...{ indicator: 'repairs@1', groupBy: { kind: 'none' as const }, compare: 'none' as const },
    ...neutralRequest(),
  };
  const kpi = (id: string, own: typeof entity | null): Block => ({
    ...{ id, type: 'kpi', kind: 'figure', mode: 'auto', alt: null, group: null, placement, target: null },
    ...{ label: 'Zone Émeraude', data: { from: 'catalogue', request: { ...request, entity: own } } },
  });
  const definition = page(kpi('kept', entity), kpi('moved', null));
  definition.parameters.entity = entity;
  expect(blocksNaming(definition, 'Émeraude')).toEqual(['moved']);
});
