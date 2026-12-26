import { blockSchema, parseDefinition } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { COMMANDS } from '../editor/commands.ts';
import { commandOf } from '../editor/keyboard.ts';
import icons from '../icons/ids.json' with { type: 'json' };
import { createTexts } from '../texts/create.ts';
import { exportTexts } from '../texts/export.ts';
import { libraryTexts } from '../texts/library.ts';
import { mapTexts } from '../texts/map.ts';
import { panelTexts } from '../texts/map-panel.ts';
import { pickerTexts } from '../texts/map-picker.ts';
import { pagesTexts } from '../texts/pages.ts';
import { texts } from '../texts.ts';
import { guide, PARTS } from './guide.ts';

const all = PARTS.flatMap(({ steps, aside }) => [...steps.map(([, , , how]) => how), ...aside]).join('\n');

test('four pages with five steps each and no data', () => {
  const { pages, tables } = parseDefinition(guide());
  expect(tables).toEqual([]);
  expect(pages).toHaveLength(4);
  for (const { blocks } of pages) {
    const icon = blocks.flatMap((block) => (block.type === 'pictogram' ? [block.icon] : []));
    expect(icon).toHaveLength(5);
    for (const one of icon) expect(icons).toContain(one);
    for (const block of blocks) expect(blockSchema.safeParse(block).success).toBe(true);
  }
});

test('each shortcut that it tells does what it says', () => {
  const none = { code: '', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false };
  // Its words, the keys, and what the table of the keyboard makes of them.
  const told = [
    ['Échap le désélectionne', { key: 'Escape' }, { kind: 'deselect' }],
    ['les flèches du clavier', { key: 'ArrowLeft' }, { kind: 'move' }],
    ['Avec Ctrl, les flèches changent sa taille', { key: 'ArrowLeft', ctrlKey: true }, { kind: 'resize' }],
    ['Suppr retire le bloc', { key: 'Delete' }, { kind: 'delete' }],
    ['Ctrl+Z annule', { key: 'z', ctrlKey: true }, { kind: 'undo' }],
    ['Ctrl+Maj+Z la rétablit', { key: 'Z', ctrlKey: true, shiftKey: true }, { kind: 'redo' }],
    ['Ctrl+0 montre la page entière', { key: '0', ctrlKey: true }, { kind: 'zoom', to: 'fit' }],
  ] as const;
  for (const [phrase, keys, command] of told) {
    expect(all).toContain(phrase);
    expect(commandOf({ ...none, ...keys }), phrase).toMatchObject(command);
  }
  // None is told without a line above, and each is written as in the palette.
  const cited = all.match(/Ctrl(?:\+[^\s,.]+)?|Maj\b(?!\+)|Suppr|Échap|Entrée|Tab\b|flèches/g) ?? [];
  expect(cited).toHaveLength(told.length + 1);
  const written = COMMANDS.map(({ keys }) => keys);
  for (const keys of cited.filter((one) => one !== 'flèches' && one !== 'Ctrl'))
    expect(written).toContain(keys);
});

test('each name that it cites is on the screen, letter for letter', () => {
  const { blocks, page } = texts;
  const names: string[] = [
    ...[libraryTexts.create, libraryTexts.blank, libraryTexts.share, createTexts.next, createTexts.choose],
    ...[blocks.insert, blocks.chart, blocks.body, blocks.map, blocks.fields.alt, pagesTexts.add],
    ...[page.template, page.format, page.skin, pickerTexts.blank],
    ...[mapTexts.settings.move, mapTexts.settings.done, panelTexts.layers.title, panelTexts.layers.edit],
    ...[panelTexts.field, panelTexts.suggestions.title],
    ...[exportTexts.preview, exportTexts.open, exportTexts.blocking, exportTexts.select, exportTexts.start],
  ];
  const cited = [...all.matchAll(/« (.+?) »/g)].map(([, name]) => name);
  expect(new Set(cited)).toEqual(new Set(names));
});
