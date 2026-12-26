import type { Entity } from '@mapstudio/core';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { EntityPlace, SeenMap } from '../page/maps.ts';
import type { MapSession } from './open.ts';

// On demand: a page without a map never asks for it.
export const loadMaps = () => import('./open.ts');
const open = async (session: MapSession) => {
  // The first page with a map is composed with the second one, which says by itself that it did not come.
  const [kit] = await Promise.all([loadMaps(), import('../page/maps.ts').catch(() => {})]);
  return () => ({ ...kit, ...kit.openPageMaps(session) });
};
export type PageMaps = ReturnType<Awaited<ReturnType<typeof open>>>;
const NONE: ReadonlyMap<string, never> = new Map<string, never>();

/** Where an entity is, once the code of the maps is there. Null: not known yet. */
export function usePlace(maps: PageMaps | null, session: MapSession | undefined, entity: Entity | null) {
  const [place, setPlace] = useState<EntityPlace | null>(null);
  const [asks, setAsks] = useState(0);
  useEffect(() => {
    if (!maps || !session || !entity) return;
    const stop = new AbortController();
    void maps.placeOf(session, entity, stop.signal).then((found) => {
      if (!stop.signal.aborted) setPlace(found);
    });
    return () => stop.abort();
  }, [maps, session, entity, asks]);
  return { place, again: () => setAsks((count) => count + 1) };
}

/**
 * The maps of the page shown, once their code is there. `shown`: by block, what each one shows. `seen`: what each one
 * says of itself. `place`: where the entity of the page is.
 */
export function useMaps(session: MapSession | undefined, isWanted: boolean, entity: Entity | null) {
  const [maps, setMaps] = useState<PageMaps | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!session || !isWanted) return;
    let close: (() => void) | null = () => {};
    open(session).then(
      (start) => {
        // Gone meanwhile.
        if (!close) return;
        const opened = start();
        close = opened.close;
        setMaps(opened);
      },
      () => close && setFailed(true),
    );
    return () => {
      close?.();
      close = null;
      setMaps(null);
      setFailed(false);
    };
  }, [session, isWanted, tries]);
  const { place, again } = usePlace(maps, session, entity);
  const live = maps?.live;
  const subscribe = useCallback((listener: () => void) => live?.subscribe(listener) ?? (() => {}), [live]);
  const shown = useSyncExternalStore(subscribe, () => live?.all() ?? NONE);
  const seen: ReadonlyMap<string, SeenMap> = useSyncExternalStore(subscribe, () => live?.seen() ?? NONE);
  const retry = () => {
    if (failed) setTries((count) => count + 1);
    else if (place?.status === 'failed') again();
  };
  return { maps, shown, seen, place, failed, retry };
}
