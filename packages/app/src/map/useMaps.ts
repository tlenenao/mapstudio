import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { Shown } from './live.ts';
import type { MapSession } from './open.ts';

// On demand: a page without a map never asks for it.
export const loadMaps = () => import('./open.ts');
const open = async (session: MapSession) => {
  const kit = await loadMaps();
  return () => ({ ...kit, ...kit.openPageMaps(session) });
};
export type PageMaps = ReturnType<Awaited<ReturnType<typeof open>>>;
const NONE: ReadonlyMap<string, Shown> = new Map();

/** The maps of the page shown, once their code is there. `shown`: by block, what each one shows. */
export function useMaps(session: MapSession | undefined, isWanted: boolean) {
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
  const live = maps?.live;
  const subscribe = useCallback((listener: () => void) => live?.subscribe(listener) ?? (() => {}), [live]);
  const shown = useSyncExternalStore(subscribe, () => live?.all() ?? NONE);
  return { maps, shown, failed, retry: () => setTries((count) => count + 1) };
}
