import { pageOf } from '@mapstudio/core';
import { plain } from '@mapstudio/ui';
import { exportEntryTexts } from '../texts/export-entry.ts';
import { placementTexts } from '../texts/placement.ts';
import { selectionTexts } from '../texts/selection.ts';
import { texts } from '../texts.ts';
import type { Command, ZoomTo } from './keyboard.ts';
import type { EditorStore } from './store.ts';

export type PaletteContext = {
  store: EditorStore;
  run: (command: Exclude<Command, { kind: 'zoom' }>) => void;
  zoom: (to: ZoomTo) => void;
  /** Of a block, or of the page. Undefined: nothing can be exported from here. */
  openExport: ((block?: string) => void) | undefined;
  openPreview: () => void;
  /** Of the advanced mode. Null out of it. */
  many: typeof import('./ManyLayer.tsx') | null;
  /** Where the page is stored. */
  origin?: import('./many.ts').Origin;
  announce: (text: string) => void;
};
export type CommandEntry = {
  id: string;
  label: string;
  /** Its shortcut, as it is written for a person. */
  keys: string | null;
  isOffered(context: PaletteContext): boolean;
  run(context: PaletteContext): void;
};

const { undo, redo, zoom, commands } = texts.editor;
const chosen = ({ store }: PaletteContext) => {
  const { selection, history, page } = store.getState();
  if (selection.length > 1) return undefined;
  return pageOf(history.definition, page).blocks.find(({ id }) => id === selection[0]);
};
const countOf = ({ store }: PaletteContext) => store.getState().selection.length;
/** `least`: of the blocks chosen. `writes`: not for who only reads. */
const manyEntry = (
  id: string,
  label: string,
  keys: string,
  { least, writes }: { least: number; writes: boolean },
  run: (many: NonNullable<PaletteContext['many']>, context: PaletteContext) => void,
): CommandEntry => ({
  ...{ id, label, keys },
  isOffered: (context) =>
    !!context.many && countOf(context) >= least && !(writes && context.store.getState().readOnly),
  run: (context) => context.many && run(context.many, context),
});
const zoomEntry = (to: ZoomTo, keys: string): CommandEntry => ({
  ...{ id: `zoom-${to}`, label: zoom[to], keys },
  isOffered: () => true,
  run: (context) => context.zoom(to),
});
const freeEntry = (
  id: string,
  label: string,
  keys: string | null,
  command: Extract<Command, { kind: 'attach' | 'turn' | 'stack' }>,
): CommandEntry => ({
  ...{ id, label, keys },
  isOffered: (context) => {
    const block = chosen(context);
    const isStraight = command.kind === 'turn' && block?.type === 'map';
    return !context.store.getState().readOnly && block?.placement.mode === 'free' && !isStraight;
  },
  run: ({ run }) => run(command),
});
const many = selectionTexts;
const { stack, turnLeft, turnRight, attach } = placementTexts;

/** All that the palette can do, in the order to show it. */
export const COMMANDS: readonly CommandEntry[] = [
  {
    ...{ id: 'undo', label: undo, keys: 'Ctrl+Z' },
    isOffered: ({ store }) => !store.getState().readOnly && store.getState().history.past.length > 0,
    run: ({ run }) => run({ kind: 'undo' }),
  },
  {
    ...{ id: 'redo', label: redo, keys: 'Ctrl+Maj+Z' },
    isOffered: ({ store }) => !store.getState().readOnly && store.getState().history.future.length > 0,
    run: ({ run }) => run({ kind: 'redo' }),
  },
  {
    ...{ id: 'delete', label: commands.remove, keys: 'Suppr' },
    isOffered: (context) => !context.store.getState().readOnly && countOf(context) > 0,
    run: ({ run }) => run({ kind: 'delete' }),
  },
  {
    ...{ id: 'deselect', label: commands.deselect, keys: 'Échap' },
    isOffered: (context) => countOf(context) > 0,
    run: ({ run }) => run({ kind: 'deselect' }),
  },
  manyEntry('select-all', many.selectAll, 'Ctrl+A', { least: 0, writes: false }, (tools, context) =>
    tools.selectAll(context),
  ),
  manyEntry('duplicate', many.duplicate, 'Ctrl+D', { least: 1, writes: true }, (tools, context) =>
    tools.duplicate(context),
  ),
  manyEntry('copy', many.copy, 'Ctrl+C', { least: 1, writes: false }, (_, { announce }) => {
    // The browser gives the clipboard to who asks for it by a press, as with the keys.
    if (!document.execCommand('copy')) announce(many.announce.notReachable);
  }),
  manyEntry('paste', many.paste, 'Ctrl+V', { least: 0, writes: true }, (tools, context) =>
    tools.pasteKept(context, context.origin),
  ),
  {
    ...manyEntry('group', many.group, 'Ctrl+G', { least: 2, writes: true }, (tools, context) =>
      tools.groupMany(context),
    ),
    isOffered: (context) => !!context.many?.mayGroup(context) && !context.store.getState().readOnly,
  },
  {
    ...manyEntry('ungroup', many.ungroup, 'Ctrl+Maj+G', { least: 1, writes: true }, (tools, context) =>
      tools.ungroupMany(context),
    ),
    isOffered: (context) => !!context.many?.mayUngroup(context) && !context.store.getState().readOnly,
  },
  manyEntry('copy-style', many.copyStyle, 'Ctrl+Alt+C', { least: 1, writes: false }, (tools, context) =>
    tools.copyStyle(context),
  ),
  {
    ...manyEntry('apply-style', many.applyStyle, 'Ctrl+Alt+V', { least: 1, writes: true }, (tools, context) =>
      tools.putStyle(context),
    ),
    isOffered: (context) =>
      !!context.many?.hasStyle() && countOf(context) > 0 && !context.store.getState().readOnly,
  },
  freeEntry('front', stack.front, 'Ctrl+Maj+]', { kind: 'stack', to: 'front' }),
  freeEntry('forward', stack.forward, 'Ctrl+]', { kind: 'stack', to: 'forward' }),
  freeEntry('backward', stack.backward, 'Ctrl+[', { kind: 'stack', to: 'backward' }),
  freeEntry('back', stack.back, 'Ctrl+Maj+[', { kind: 'stack', to: 'back' }),
  freeEntry('turn-right', turnRight, 'Ctrl+Alt+Maj+→', { kind: 'turn', by: 15 }),
  freeEntry('turn-left', turnLeft, 'Ctrl+Alt+Maj+←', { kind: 'turn', by: -15 }),
  freeEntry('attach', attach, null, { kind: 'attach' }),
  zoomEntry('in', 'Ctrl++'),
  zoomEntry('out', 'Ctrl+−'),
  zoomEntry('actual', 'Ctrl+1'),
  zoomEntry('fit', 'Ctrl+0'),
  {
    ...{ id: 'export-block', label: exportEntryTexts.openBlock, keys: null },
    isOffered: (context) => !!context.openExport && !!chosen(context),
    run: (context) => context.openExport?.(chosen(context)?.id),
  },
  {
    ...{ id: 'preview', label: exportEntryTexts.preview, keys: null },
    isOffered: () => true,
    run: ({ openPreview }) => openPreview(),
  },
  {
    ...{ id: 'export', label: exportEntryTexts.open, keys: null },
    isOffered: ({ openExport }) => !!openExport,
    run: ({ openExport }) => openExport?.(),
  },
];

/**
 * The other buttons of the editor, as they are now: each part of it that is marked gives its own, or is one. The value of
 * the mark goes before their names. Not what an open menu or dialog holds: it closes, or waits, under the palette.
 */
export const buttonsIn = (page: ParentNode): CommandEntry[] =>
  [
    ...page.querySelectorAll<HTMLElement>(
      ':is([data-commands] button, button[data-commands]):enabled:not(:is(dialog, [role="dialog"], [role="menu"]) *)',
    ),
  ].map((button, i) => {
    const part = button.closest<HTMLElement>('[data-commands]')?.dataset.commands;
    const name = button.getAttribute('aria-label') ?? button.textContent;
    return {
      ...{ id: `button-${i}`, label: part ? `${part} : ${name}` : name, keys: null },
      isOffered: () => button.checkVisibility(),
      run: () => button.click(),
    };
  });

/** Those that can be done now, with every word that is typed, in any order. */
export function commandsFor(
  typed: string,
  context: PaletteContext,
  others: readonly CommandEntry[] = [],
): CommandEntry[] {
  const words = plain(typed).split(/\s+/);
  return [...COMMANDS, ...others].filter(
    (command) => command.isOffered(context) && words.every((word) => plain(command.label).includes(word)),
  );
}
