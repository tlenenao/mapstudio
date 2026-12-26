import { GRID_TEMPLATE, layoutPage, pageOf } from '@mapstudio/core';
import { describe, expect, it } from 'vitest';
import { blockOf, placeOf } from './announce.ts';
import { type CommandContext, commandOf, runCommand } from './keyboard.ts';
import { createEditorStore } from './store.ts';
import { definitionOf, freeBlock, textBlock } from './testing.ts';

const press = (key: string, options: Partial<KeyboardEvent> = {}) =>
  commandOf({
    key,
    code: '',
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    repeat: false,
    ...options,
  });
const ctrl = { ctrlKey: true };

describe('commandOf', () => {
  it.each([
    ['ArrowRight', {}, { kind: 'move', dx: 1, dy: 0, far: false }],
    ['ArrowUp', { shiftKey: true }, { kind: 'move', dx: 0, dy: -1, far: true }],
    ['ArrowDown', ctrl, { kind: 'resize', dx: 0, dy: 1 }],
    ['Delete', {}, { kind: 'delete' }],
    ['Escape', {}, { kind: 'deselect' }],
    ['z', ctrl, { kind: 'undo' }],
    ['z', { metaKey: true }, { kind: 'undo' }],
    ['Z', { ctrlKey: true, shiftKey: true }, { kind: 'redo' }],
    ['y', ctrl, { kind: 'redo' }],
    // Caps lock.
    ['Z', ctrl, { kind: 'undo' }],
    ['0', ctrl, { kind: 'zoom', to: 'fit' }],
    ['1', ctrl, { kind: 'zoom', to: 'actual' }],
    ['+', ctrl, { kind: 'zoom', to: 'in' }],
    ['=', ctrl, { kind: 'zoom', to: 'in' }],
    ['-', ctrl, { kind: 'zoom', to: 'out' }],
    // The digits of a French keyboard need Shift: without it, these keys write « à » and « & ».
    ['à', { ...ctrl, code: 'Digit0' }, { kind: 'zoom', to: 'fit' }],
    ['&', { ...ctrl, code: 'Digit1' }, { kind: 'zoom', to: 'actual' }],
    ['0', { ...ctrl, code: 'Numpad0' }, { kind: 'zoom', to: 'fit' }],
    // On that keyboard, the minus sign is on the key 6.
    ['-', { ...ctrl, code: 'Digit6' }, { kind: 'zoom', to: 'out' }],
    ['ArrowRight', { altKey: true, shiftKey: true }, { kind: 'turn', by: 1 }],
    ['ArrowLeft', { ...ctrl, altKey: true, shiftKey: true }, { kind: 'turn', by: -15 }],
    [']', ctrl, { kind: 'stack', to: 'forward' }],
    ['[', ctrl, { kind: 'stack', to: 'backward' }],
    ['}', { ...ctrl, shiftKey: true, code: 'BracketRight' }, { kind: 'stack', to: 'front' }],
    ['{', { ...ctrl, shiftKey: true, code: 'BracketLeft' }, { kind: 'stack', to: 'back' }],
    // With AltGr, or by its place, on a French keyboard.
    [']', { ...ctrl, altKey: true, code: 'Minus' }, { kind: 'stack', to: 'forward' }],
    ['$', { ...ctrl, code: 'BracketRight' }, { kind: 'stack', to: 'forward' }],
  ])('%s with %o gives %o', (key, options, expected) => {
    expect(press(key, options)).toEqual(expected);
  });
  it.each([
    ['a', {}],
    ['z', {}],
    ['0', { code: 'Digit0' }],
    ['Delete', ctrl],
    // AltGr is Ctrl and Alt on Windows; Alt and an arrow go back in the history of the browser.
    ['à', { ...ctrl, altKey: true, code: 'Digit0' }],
    ['ArrowLeft', { altKey: true }],
    ['ArrowUp', { altKey: true, shiftKey: true }],
    [']', {}],
    // Held down, it would empty the page.
    ['Delete', { repeat: true }],
    ['constructor', ctrl],
  ])('leaves %s with %o to the browser', (key, options) => {
    expect(press(key, options)).toBeNull();
  });
});

describe('runCommand', () => {
  function setup(selected: string) {
    const definition = definitionOf(
      textBlock('a', 'main', 0),
      textBlock('b', 'main', 1),
      textBlock('s', 'side', 0),
      freeBlock('f', 10, 10),
    );
    let count = 0;
    const store = createEditorStore(definition, {
      now: () => '2026-01-15T09:00:00.000Z',
      newId: () => `change-${++count}`,
      author: { kind: 'person', name: '' },
      onChange: () => {},
    });
    store.getState().select([selected]);
    const said: string[] = [];
    const focused: (string | null)[] = [];
    const run = (key: string, options: Partial<KeyboardEvent> = {}, shown?: CommandContext['shown']) => {
      const command = press(key, options);
      if (!command || command.kind === 'zoom') throw new Error('not a command on a block');
      runCommand(command, {
        store,
        shown: shown ?? {
          definition,
          layout: layoutPage(pageOf(definition), GRID_TEMPLATE, 'a4-portrait', 'standard', () => 0),
        },
        announce: (text) => said.push(text),
        focus: (id) => focused.push(id),
      });
    };
    const placement = () => blockOf(store.getState().history.definition, selected)?.placement;
    return { store, said, focused, run, placement };
  }

  it('moves in the slot, then to the next one', () => {
    const { run, said } = setup('a');
    run('ArrowDown');
    run('ArrowRight');
    expect(said).toEqual([
      'Bloc Texte a, emplacement principal, 2 sur 2',
      'Bloc Texte a, emplacement latéral, 1 sur 2',
    ]);
  });
  it('moves a free block by 1 or 10 mm, in one step while the key is held', () => {
    const { run, store, placement } = setup('f');
    run('ArrowRight');
    run('ArrowRight');
    run('ArrowDown', { shiftKey: true });
    expect(placement()).toMatchObject({ rect: { x: 12, y: 20 } });
    expect(store.getState().history.past).toHaveLength(1);
  });
  it('moves a block placed on a larger page from where it is seen', () => {
    const { run, store, placement, said } = setup('f');
    store.getState().change('x', (draft) => {
      const block = blockOf(draft, 'f');
      if (block?.placement.mode === 'free') block.placement.rect.x = 340;
    });
    run('ArrowLeft');
    expect(placement()).toMatchObject({ rect: { x: 189, y: 10 } });
    store.getState().undo();
    expect(placeOf(store.getState().history.definition, 'f')).toContain('190');
    expect(said).toHaveLength(1);
  });
  it('resizes from the size on the page, or from the size asked for when the page is late', () => {
    const { run, said, placement } = setup('a');
    run('ArrowLeft', ctrl);
    run('ArrowUp', ctrl);
    expect(placement()).toMatchObject({ span: { cols: 7, rows: 4 } });
    expect(said).toEqual([
      'Bloc Texte a, 7 colonnes sur 5 rangées',
      'Bloc Texte a, 7 colonnes sur 4 rangées',
    ]);
  });
  it('resizes a reduced block from what it obtained', () => {
    const { run, store, placement } = setup('s');
    const shown = () => {
      const { definition } = store.getState().history;
      const layout = layoutPage(pageOf(definition), GRID_TEMPLATE, 'a4-portrait', 'standard', () => 0);
      return { definition, layout };
    };
    store.getState().change('agrandir', (draft) => {
      const block = pageOf(draft).blocks.find(({ id }) => id === 's');
      if (block?.placement.mode === 'grid') block.placement.span = { cols: 8, rows: 2 };
    });
    // At its largest: nothing to write.
    run('ArrowRight', ctrl, shown());
    expect(placement()).toMatchObject({ span: { cols: 8 } });
    run('ArrowLeft', ctrl, shown());
    expect(placement()).toMatchObject({ span: { cols: 3, rows: 2 } });
  });
  it('resizes no free block', () => {
    const { run, store, said } = setup('f');
    run('ArrowLeft', ctrl);
    expect([store.getState().history.past, said]).toEqual([[], []]);
  });
  it('removes the block and goes to the next one, or the last', () => {
    const { run, store, said, focused } = setup('b');
    run('Delete');
    expect(store.getState().selection).toEqual(['s']);
    run('Delete');
    run('Delete');
    run('Delete');
    expect(focused).toEqual(['s', 'f', 'a', null]);
    expect(said).toEqual([
      'Bloc Texte b supprimé. Bloc Texte s, emplacement latéral, 1 sur 1',
      'Bloc Texte s supprimé. Bloc forme, à 10 mm du bord gauche et 10 mm du haut',
      'Bloc forme supprimé. Bloc Texte a, emplacement principal, 1 sur 1',
      'Bloc Texte a supprimé',
    ]);
    // Nothing is selected any more.
    run('Delete');
    run('ArrowUp');
    expect(said).toHaveLength(4);
  });
  it('undoes and redoes, and says what', () => {
    const { run, said } = setup('a');
    run('z', ctrl);
    run('ArrowDown');
    run('z', ctrl);
    run('y', ctrl);
    run('y', ctrl);
    expect(said).toEqual([
      'Rien à annuler',
      'Bloc Texte a, emplacement principal, 2 sur 2',
      'Annulé : déplacer un bloc',
      'Rétabli : déplacer un bloc',
      'Rien à rétablir',
    ]);
  });
  it('goes on from the next block when an undo removes the selected one', () => {
    const { run, store, said, focused } = setup('a');
    store.getState().change('ajouter', (draft) => {
      pageOf(draft).blocks.push(textBlock('new', 'side', 1));
    });
    store.getState().select(['new']);
    run('z', ctrl);
    expect(store.getState().selection).toEqual(['f']);
    expect(focused).toEqual(['f']);
    expect(said).toEqual(['Annulé : ajouter. Bloc forme, à 10 mm du bord gauche et 10 mm du haut']);
    run('z', ctrl);
    expect(said.at(-1)).toBe('Rien à annuler');
  });
  it('deselects once', () => {
    const { run, store, said } = setup('a');
    run('Escape');
    run('Escape');
    expect(store.getState().selection).toEqual([]);
    expect(said).toEqual(['Aucun bloc sélectionné']);
  });
  it('says that the page is read-only', () => {
    const { run, store, said } = setup('a');
    store.getState().setReadOnly(true);
    for (const key of ['ArrowDown', 'Delete']) run(key);
    run('z', ctrl);
    expect(new Set(said)).toEqual(new Set(['Lecture seule : la page ne peut pas être modifiée']));
    expect(said).toHaveLength(3);
    expect(store.getState().history.past).toEqual([]);
  });
});
