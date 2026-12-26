import { pageOf } from '@mapstudio/core';
import { plain } from '@mapstudio/ui';
import { exportTexts } from '../texts/export.ts';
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
  return pageOf(history.definition, page).blocks.find(({ id }) => id === selection[0]);
};
const zoomEntry = (to: ZoomTo, keys: string): CommandEntry => ({
  ...{ id: `zoom-${to}`, label: zoom[to], keys },
  isOffered: () => true,
  run: (context) => context.zoom(to),
});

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
    isOffered: (context) => !context.store.getState().readOnly && !!chosen(context),
    run: ({ run }) => run({ kind: 'delete' }),
  },
  {
    ...{ id: 'deselect', label: commands.deselect, keys: 'Échap' },
    isOffered: (context) => !!chosen(context),
    run: ({ run }) => run({ kind: 'deselect' }),
  },
  zoomEntry('in', 'Ctrl++'),
  zoomEntry('out', 'Ctrl+−'),
  zoomEntry('actual', 'Ctrl+1'),
  zoomEntry('fit', 'Ctrl+0'),
  {
    ...{ id: 'export-block', label: exportTexts.openBlock, keys: null },
    isOffered: (context) => !!context.openExport && !!chosen(context),
    run: (context) => context.openExport?.(chosen(context)?.id),
  },
  {
    ...{ id: 'preview', label: exportTexts.preview, keys: null },
    isOffered: () => true,
    run: ({ openPreview }) => openPreview(),
  },
  {
    ...{ id: 'export', label: exportTexts.open, keys: null },
    isOffered: ({ openExport }) => !!openExport,
    run: ({ openExport }) => openExport?.(),
  },
];

/** Those that can be done now, with every word that is typed, in any order. */
export function commandsFor(typed: string, context: PaletteContext): CommandEntry[] {
  const words = plain(typed).split(/\s+/);
  return COMMANDS.filter(
    (command) => command.isOffered(context) && words.every((word) => plain(command.label).includes(word)),
  );
}
