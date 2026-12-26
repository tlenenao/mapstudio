import { type Definition, type DefinitionRecord, type ExportRequest, prepareBlocks } from '@mapstudio/core';
import { useState } from 'react';
import type { DataSession } from '../data/open.ts';
import { retryFailed, useBlockData, useVersions } from '../data/useBlockData.ts';
import { createEditorStore } from '../editor/store.ts';
import { useMaps } from '../map/useMaps.ts';
import { useComposition } from '../page/useComposition.ts';
import type { ApiClient } from '../persistence/api.ts';
import type { SaveView } from '../persistence/useSync.ts';
import { readerTexts } from '../texts/reader.ts';
import { texts } from '../texts.ts';
import { skinTheme } from '../theme.ts';

/** The pages of a record that nothing changes here, with the figures of today and the rights of this person. */
export function useReading(data: DataSession, { id, definition, layout, revision }: DefinitionRecord) {
  const [store] = useState(() => {
    const created = createEditorStore(definition, {
      now: () => new Date().toISOString(),
      newId: () => crypto.randomUUID(),
      author: { kind: 'person', name: '' },
      onChange: () => {},
    });
    created.getState().setReadOnly(true);
    prepareBlocks(definition.pages.flatMap(({ blocks }) => blocks)).catch(() => {});
    return created;
  });
  // A file tells who made it, with whose rights: this person, not the owner.
  const [metadata] = useState(() => {
    const state = data.auth.getState();
    const author = state.status === 'signed-out' ? '' : state.username;
    return { author, date: new Date().toISOString(), revision };
  });
  const results = useBlockData(data, definition);
  const versions = useVersions(data, definition);
  const blocks = definition.pages.flatMap(({ blocks }) => blocks);
  const hasMap = blocks.some(({ type }) => type === 'map');
  const ofMaps = useMaps(data, hasMap, definition.parameters.entity);
  const composed = useComposition({
    ...{ maps: ofMaps.maps ? ofMaps.seen : undefined, place: ofMaps.place },
    ...{ store, settings: data.settings, entities: data.data.entities },
    ...{ versions, results, metadata, saved: layout, images: { auth: data.auth, definition: id } },
  });
  return { ...composed, blocks, results, versions, ofMaps };
}
export type Reading = ReturnType<typeof useReading>;

/** What the page does not show, or shows in another way than its author saw. */
export function warningsOf(
  { blocks, versions, composition, failed, ofMaps: { maps, shown, ...ofMaps } }: Reading,
  { parameters }: Definition,
): string[] {
  const isRefused = composition?.problems.some(
    ({ kind, detail }) => kind === 'error' && detail === texts.data.errors.denied,
  );
  return [
    ...(skinTheme(parameters.theme) ? [] : [texts.page.goneSkin]),
    ...(isRefused ? [readerTexts.someRefused] : []),
    ...(failed ? [texts.editor.notShown] : []),
    ...(ofMaps.failed ? [texts.blocks.mapsNotLoaded] : []),
    ...([...versions.values()].some((version) => version.status === 'ready' && version.isRaised)
      ? [texts.data.raisedThreshold]
      : []),
    ...(maps?.warningsOf(blocks, shown) ?? []),
  ];
}
export const mayRetry = ({ composition, failed, ofMaps }: Reading): boolean =>
  failed ||
  ofMaps.failed ||
  !!composition?.problems.some(({ kind, isLasting }) => kind === 'error' && !isLasting);
export function retryAll(data: DataSession, { ofMaps, again }: Reading): void {
  ofMaps.retry();
  void retryFailed(data);
  again();
}

const never = () => () => {};
/** For the export dialog. Nothing is ever saved from here: the page is the one of the service. */
export function useStill(api: ApiClient, { id, revision }: DefinitionRecord) {
  const [saving] = useState(() => {
    const view: SaveView = {
      ...{ phase: 'open', failure: null, content: null },
      state: {
        ...{ status: 'saved', failure: null, savedAt: null, revision },
        ...{ pending: 0, unwritten: 0, readOnly: true, warnings: [] },
      },
    };
    return {
      getView: () => view,
      subscribe: never,
      flush: async () => {},
      exportFile: (request: ExportRequest, signal: AbortSignal) => api.exportFile(id, request, signal),
    };
  });
  return saving;
}
