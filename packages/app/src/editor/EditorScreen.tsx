import { pageOf, templateOf } from '@mapstudio/core';
import { Banner } from '@mapstudio/ui';
import { type ReactNode, useCallback, useState } from 'react';
import { useStore } from 'zustand';
import { SidePanel } from '../blocks/SidePanel.tsx';
import type { MapSession } from '../map/open.ts';
import { useMaps } from '../map/useMaps.ts';
import { spaceOf } from '../page/content.ts';
import { type PageSource, useComposition } from '../page/useComposition.ts';
import type { Saving } from '../persistence/useSync.ts';
import { texts } from '../texts.ts';
import { pageThemeOf } from '../theme.ts';
import { Canvas } from './Canvas.tsx';
import styles from './editor.module.css';
import { warningsOf } from './warnings.ts';

export function EditorScreen({
  store,
  settings,
  session,
  definitionId,
  entities,
  versions,
  results,
  onRetry,
  metadata,
  saved,
  account,
  saving,
  onExportLost,
  composerRef,
  onComposed,
  measurer,
}: Omit<PageSource, 'images' | 'maps' | 'place'> & {
  // For the maps. Without it, they are only a frame.
  session?: MapSession;
  // Where it is stored: the images of someone else are read through it.
  definitionId?: string;
  // Reads again the data that failed. The forms of chart are asked for again here.
  onRetry: () => void;
  // The session, at the top of the screen.
  account?: ReactNode;
  // Without it, the page cannot be exported.
  saving?: Saving;
  // True when the screen goes with its export dialog still open, false when one is asked for. Always the same one.
  onExportLost?: (isLost: boolean) => void;
}): ReactNode {
  const [message, setMessage] = useState({ text: '', count: 0 });
  const announce = useCallback((text: string) => setMessage(({ count }) => ({ text, count: count + 1 })), []);
  const hasMap = useStore(store, ({ history }) =>
    history.definition.pages.some(({ blocks }) => blocks.some(({ type }) => type === 'map')),
  );
  const entity = useStore(store, ({ history }) => history.definition.parameters.entity);
  const { maps, shown, seen, place, ...ofMaps } = useMaps(session, hasMap, entity);
  const { host, composer, composition, failed, again } = useComposition({
    ...{ maps: maps ? seen : undefined, place },
    ...{ store, settings, entities, versions, results, metadata, saved, composerRef, onComposed, measurer },
    images: session && { auth: session.auth, definition: definitionId },
  });
  const blockSpace = useCallback(
    async (id: string) => {
      const { document } = (await composer?.settled()) ?? {};
      const content = document?.pages
        .flatMap(({ blocks }) => blocks)
        .find((block) => block.id === id)?.content;
      return content?.kind === 'drawing' ? spaceOf(content.drawing) : undefined;
    },
    [composer],
  );

  const current = useStore(store, (state) => state.page);
  // It may be older than the page added or removed.
  const page = Math.min(current, (composition?.definition.pages.length ?? 1) - 1);
  const warnings = [
    ...(ofMaps.failed ? [texts.blocks.mapsNotLoaded] : []),
    ...(failed ? [composition ? texts.editor.failed : texts.editor.notShown] : []),
    ...([...versions.values()].some((version) => version.status === 'ready' && version.isRaised)
      ? [texts.data.raisedThreshold]
      : []),
    ...(composition && pageThemeOf(composition.definition).unknown ? [texts.page.goneSkin] : []),
    ...(composition && !templateOf(composition.definition.template.ref) ? [texts.page.goneTemplate] : []),
    ...(composition
      ? warningsOf(
          composition,
          page,
          maps?.warningsOf(pageOf(composition.definition, page).blocks, shown) ?? [],
        )
      : []),
  ];
  return (
    <main className={styles.screen}>
      <header className={styles.header}>
        <h1 className={styles.title}>{texts.editor.title}</h1>
        {account}
      </header>
      {composer && composition ? (
        <Canvas
          {...{ store, composition, saving, onExportLost, maps, announce }}
          renew={session?.renew}
          settled={composer.settled}
          projection={session?.settings.projection ?? null}
        />
      ) : (
        // The other region says what failed.
        <p className={failed ? undefined : styles.waiting}>{failed ? '' : texts.loading}</p>
      )}
      <div className={styles.message}>
        <div className={message.text ? '' : styles.empty}>
          <Banner tone="info">
            {/* A new element each time: the same words twice are two announcements. */}
            <span key={message.count}>{message.text}</span>
          </Banner>
        </div>
      </div>
      <SidePanel
        store={store}
        settings={settings}
        entities={entities}
        versions={versions}
        results={results}
        problems={composition?.problems ?? []}
        session={session}
        maps={maps}
        reopenable={maps ? [...shown.values()].filter(maps.mayReopen).length : 0}
        mayRetry={ofMaps.failed}
        onRetry={() => {
          ofMaps.retry();
          onRetry();
          again();
        }}
        spaceOf={blockSpace}
        layout={composition?.layouts[page]}
        announce={announce}
      >
        {/* Always mounted, as the other region: one added with its text may not be announced. */}
        <div className={warnings.length > 0 ? '' : styles.empty}>
          <Banner tone="warning">
            {warnings.map((warning, i) => (
              <div key={i}>{warning}</div>
            ))}
          </Banner>
        </div>
      </SidePanel>
      <div ref={host} className={styles.host} aria-hidden="true" />
    </main>
  );
}
