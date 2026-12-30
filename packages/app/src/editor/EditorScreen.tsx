import { pageOf, templateOf } from '@mapstudio/core';
import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useCallback, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { SidePanel } from '../blocks/SidePanel.tsx';
import type { DataSession } from '../data/open.ts';
import { arrive } from '../focus.ts';
import { useMaps } from '../map/useMaps.ts';
import { OnDemand } from '../OnDemand.tsx';
import { spaceOf } from '../page/content.ts';
import { type PageSource, useComposition } from '../page/useComposition.ts';
import type { Saving } from '../persistence/useSync.ts';
import { texts } from '../texts.ts';
import { pageThemeOf } from '../theme.ts';
import { Canvas, type Freeze } from './Canvas.tsx';
import styles from './editor.module.css';
import { warningsOf } from './warnings.ts';

const MAX_WARNINGS = 3;
const loadAssistant = () => import('../assistant/Assistant.tsx');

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
  freeze,
  composerRef,
  onComposed,
  measurer,
}: Omit<PageSource, 'images' | 'maps' | 'place'> & {
  // For the maps and the assistant. Without it, the maps are only a frame.
  session?: DataSession;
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
  freeze?: Freeze;
}): ReactNode {
  const [message, setMessage] = useState({ text: '', count: 0 });
  const announce = useCallback((text: string) => setMessage(({ count }) => ({ text, count: count + 1 })), []);
  const hasMap = useStore(store, ({ history }) =>
    history.definition.pages.some(({ blocks }) => blocks.some(({ type }) => type === 'map')),
  );
  const entity = useStore(store, ({ history }) => history.definition.parameters.entity);
  const { maps, shown, seen, place, ...ofMaps } = useMaps(session, hasMap, entity);
  const { host, composer, composition, failed, again, entityName } = useComposition({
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
  // The request to start with, often empty: another object each time that one is made. Null: closed.
  const [asked, setAsked] = useState<{ text: string } | null>(null);
  const openAssistant = useCallback((text: string) => setAsked({ text }), []);
  const isHeld = useStore(store, (state) => state.isHeld);
  const opener = useRef<HTMLButtonElement>(null);
  const ofPage = composition
    ? warningsOf(
        composition,
        page,
        maps?.warningsOf(pageOf(composition.definition, page).blocks, shown) ?? [],
      )
    : [];
  const left = ofPage.length - MAX_WARNINGS;
  const warnings = [
    ...(ofMaps.failed ? [texts.blocks.mapsNotLoaded] : []),
    ...(failed ? [composition ? texts.editor.failed : texts.editor.notShown] : []),
    ...([...versions.values()].some((version) => version.status === 'ready' && version.isRaised)
      ? [texts.data.raisedThreshold]
      : []),
    ...(composition && pageThemeOf(composition.definition).unknown ? [texts.page.goneSkin] : []),
    ...(composition && !templateOf(composition.definition.template.ref) ? [texts.page.goneTemplate] : []),
    ...ofPage.slice(0, MAX_WARNINGS),
    ...(left > 0 ? [texts.editor.others(left)] : []),
  ];
  const notices = (
    <Banner tone="warning">
      {warnings.map((warning, i) => (
        <div key={i}>{warning}</div>
      ))}
    </Banner>
  );
  return (
    <main className={styles.screen}>
      <header className={styles.header} data-commands="">
        <h1 ref={arrive} className={styles.title} tabIndex={-1}>
          {texts.editor.title}
        </h1>
        {session?.settings.assistant && (
          <Button
            ref={opener}
            aria-expanded={asked !== null}
            onPress={() => (asked ? setAsked(null) : openAssistant(''))}
          >
            {texts.editor.assistant}
          </Button>
        )}
        {account}
      </header>
      {/* A proposal is shown over the page, which waits below. */}
      <div className={styles.under} inert={isHeld}>
        {composer && composition ? (
          <Canvas
            {...{ store, composition, saving, onExportLost, maps, announce }}
            renew={session?.renew}
            freezing={
              session && definitionId && freeze
                ? { ...freeze, id: definitionId, auth: session.auth, timeZone: session.settings.timeZone }
                : undefined
            }
            settled={composer.settled}
            projection={session?.settings.projection ?? null}
            onAsk={session?.settings.assistant ? openAssistant : undefined}
          />
        ) : (
          // The other region says what failed.
          <p className={failed ? undefined : styles.waiting}>{failed ? '' : texts.loading}</p>
        )}
      </div>
      <div className={styles.message}>
        <div className={message.text ? '' : styles.empty}>
          <Banner tone="info">
            {/* A new element each time: the same words twice are two announcements. */}
            <span key={message.count}>{message.text}</span>
          </Banner>
        </div>
      </div>
      {session && asked !== null ? (
        <OnDemand load={loadAssistant} notLoaded={texts.editor.assistantNotLoaded}>
          {({ Assistant }) => (
            <Assistant
              {...{
                session,
                store,
                results,
                versions,
                definitionId,
                metadata,
                entityName,
                maps,
                seen,
                place,
              }}
              request={asked}
              onClose={() => {
                setAsked(null);
                opener.current?.focus();
              }}
            >
              {/* Their number is always seen. */}
              {warnings.length > 0 && (
                <details>
                  <summary>{texts.editor.warnings(warnings.length + Math.max(left - 1, 0))}</summary>
                  {notices}
                </details>
              )}
            </Assistant>
          )}
        </OnDemand>
      ) : (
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
          <div className={warnings.length > 0 ? '' : styles.empty}>{notices}</div>
        </SidePanel>
      )}
      <div ref={host} className={styles.host} aria-hidden="true" />
    </main>
  );
}
