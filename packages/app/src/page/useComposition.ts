import type { Auth } from '@mapstudio/auth';
import type { AppSettings, Entity, FrozenLayout } from '@mapstudio/core';
import type { DataClient } from '@mapstudio/data';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useStore } from 'zustand';
import { questionOf } from '../data/bindings.ts';
import { todayIn } from '../data/today.ts';
import type { VersionState } from '../data/useBlockData.ts';
import type { EditorStore } from '../editor/store.ts';
import { createMeasurer } from '../text/freeze.ts';
import { sentence } from '../texts.ts';
import { pageThemeOf, ranked } from '../theme.ts';
import type { BlockData, ComposeInput, Composer, Composition } from './compose.ts';
import { createComposer } from './compose.ts';

export type PageSource = {
  store: EditorStore;
  settings: Pick<
    AppSettings,
    'indicators' | 'timeZone' | 'zonings' | 'subjects' | 'licences' | 'defaultLicence'
  >;
  // Of a zoning. The same function for the life of the screen.
  entities: DataClient['entities'];
  // By reference, the indicators of the blocks: `settings` only holds those of a new one.
  versions: ReadonlyMap<string, VersionState>;
  // By identifier of block.
  results: ReadonlyMap<string, BlockData>;
  metadata: ComposeInput['metadata'];
  // What the open maps say, and where the entity of the page is. Without them, a map is only a frame.
  maps?: ComposeInput['maps'];
  place?: ComposeInput['place'];
  // Whose images, and the definition that opens those of someone else. Read when the screen opens, and only then.
  images?: { auth: Auth; definition?: string | undefined } | undefined;
  // The lines saved with the definition. Read when the screen opens, and only then.
  saved: FrozenLayout | null;
  // For what works on the page shown: `settled` gives the last document.
  composerRef?: RefObject<Composer | null> | undefined;
  // Each page shown, once it is. The same one for the life of the screen.
  onComposed?: ((composition: Composition) => void) | undefined;
  // The same one for the life of the screen.
  measurer?: typeof createMeasurer | undefined;
};

/** The images of a page, for whoever composes it: another value each time that one came, or failed. */
export function useObjects(images: PageSource['images'], tries = 0): ComposeInput['objects'] {
  const [arrived, setArrived] = useState(0);
  const [source] = useState(
    () =>
      images && {
        key: images.auth,
        read: async (id: string) =>
          (await import('./assets.ts')).assetsOf(images.auth).read(id, images.definition),
        again: () => setArrived((count) => count + 1),
      },
  );
  return useMemo(() => source && { ...source, tries }, [source, tries, arrived]);
}

/** The page of a store, composed again at each change, to write in or to read. `host`: a hidden place to measure in. */
export function useComposition({
  store,
  settings,
  entities,
  versions,
  results,
  metadata,
  maps,
  place = null,
  images,
  saved,
  composerRef,
  onComposed,
  measurer = createMeasurer,
}: PageSource) {
  const [opened] = useState(saved);
  const host = useRef<HTMLDivElement>(null);
  const [composer, setComposer] = useState<Composer | null>(null);
  const [composition, setComposition] = useState<Composition | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let mounted = true;
    const publish = (next: Composition) => {
      // At once: `settled` promises that the page shows the last change.
      if (!mounted) return;
      flushSync(() => {
        setComposition(next);
        setFailed(false);
      });
      onComposed?.(next);
    };
    measurer(host.current as HTMLDivElement, opened).then(
      (measurer) => mounted && setComposer(createComposer(measurer, publish)),
      () => mounted && setFailed(true),
    );
    return () => {
      mounted = false;
    };
  }, [measurer, opened, onComposed]);

  const question = useStore(store, ({ history }) => questionOf(history.definition));
  const entity = useStore(store, ({ history }) => history.definition.parameters.entity);
  const [named, setNamed] = useState<{ entity: Entity; name: string } | null>(null);
  const entityName = named?.entity === entity ? named?.name : undefined;
  const { zonings } = settings;
  useEffect(() => {
    if (!entity) return;
    let isLast = true;
    const zoning = zonings.find(({ id }) => id === entity.level);
    // Read once for the session: the data of an entity need the same list. Without it, its code names it.
    const rows = zoning ? entities(zoning, new AbortController().signal) : Promise.resolve([]);
    rows
      .catch(() => [])
      .then((rows) => {
        const name =
          rows.find(({ code }) => code === entity.code)?.name ??
          sentence(`${zoning?.singular ?? ''} ${entity.code}`.trim());
        if (isLast) setNamed((old) => (old?.entity === entity && old.name === name ? old : { entity, name }));
      });
    return () => {
      isLast = false;
    };
    // With new results, a list that failed may be there.
  }, [entity, entities, zonings, results]);

  // Another try composes the page again, which asks again for the forms that did not load.
  const [tries, setTries] = useState(0);
  const objects = useObjects(images, tries);
  useEffect(() => {
    if (!composer) return;
    if (composerRef) composerRef.current = composer;
    const ask = () => {
      const { definition } = store.getState().history;
      const { theme } = pageThemeOf(definition);
      composer.request({
        definition,
        theme,
        results: ranked(definition, results),
        metadata,
        timeZone: settings.timeZone,
        today: todayIn(settings.timeZone).toString(),
        objects,
        maps,
        place,
        about: { ...settings, versions, entityName, isBehind: questionOf(definition) !== question },
      });
      composer.settled().catch(() => setFailed(true));
    };
    ask();
    // Not through a render: whoever changes the page can wait for `settled` in the next line.
    return store.subscribe((state, before) => {
      if (state.history !== before.history) ask();
    });
  }, [
    ...[composer, composerRef, store, results, metadata, settings, versions, tries, objects],
    ...[entityName, question, maps, place],
  ]);
  const again = useCallback(() => setTries((count) => count + 1), []);
  return { host, composer, composition, failed, again, entityName };
}
