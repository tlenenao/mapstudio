import type { AppSettings, Entity, FrozenLayout, PageLayout } from '@mapstudio/core';
import { type ChartProblem, pageOf, templateOf } from '@mapstudio/core';
import type { DataClient } from '@mapstudio/data';
import { Banner } from '@mapstudio/ui';
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useStore } from 'zustand';
import { isUncited, SidePanel } from '../blocks/SidePanel.tsx';
import { questionOf } from '../data/bindings.ts';
import type { VersionState } from '../data/useBlockData.ts';
import type { MapSession } from '../map/open.ts';
import { useMaps } from '../map/useMaps.ts';
import type { BlockData, ComposeInput, Composer, Composition } from '../page/compose.ts';
import { createComposer } from '../page/compose.ts';
import { spaceOf } from '../page/content.ts';
import type { Saving } from '../persistence/useSync.ts';
import { createMeasurer } from '../text/freeze.ts';
import { sentence, texts } from '../texts.ts';
import { pageThemeOf, ranked } from '../theme.ts';
import { blockOf, nameOf } from './announce.ts';
import { Canvas } from './Canvas.tsx';
import styles from './editor.module.css';
import { reducedOf } from './placement.ts';
import type { EditorStore } from './store.ts';

const MAX_WARNINGS = 3;

// The problems, then what the author asked for and the layout could not give.
export function warningsOf(composition: Composition, page: number, ofMaps: string[]): string[] {
  const { definition, layouts, problems } = composition;
  const { reduced, unplaced, tooLong, crowded, others, problem, missingGlyphs, missingAlt, missingSources } =
    texts.editor;
  const ofPage = (rank: number, layout: PageLayout): string[] => {
    const own = problems.filter((problem) => (problem.page ?? 1) === rank + 1);
    return [
      ...own.flatMap(({ block: id, kind, detail }) => {
        const block = blockOf(definition, id);
        const say = (text: string) => (block ? [problem(nameOf(block), text)] : []);
        switch (kind) {
          case 'error':
          case 'partial':
          case 'annotation':
            return say(detail);
          case 'no-data':
            return say(`${texts.blocks.problems['no-data']}.`);
          case 'chart':
            return say(`${texts.blocks.problems[detail as ChartProblem]}.`);
          case 'missing-glyph':
            return say(missingGlyphs(detail));
          case 'missing-alt':
            return say(missingAlt);
          default:
            return [];
        }
      }),
      ...(rank === page ? ofMaps : []),
      ...(own.some(isUncited) ? [missingSources] : []),
      ...layout.unplaced.flatMap((id) => {
        const block = blockOf(definition, id);
        return block?.placement.mode === 'grid' ? [unplaced(nameOf(block), block.placement.slot)] : [];
      }),
      ...layout.overflowing.flatMap((id) => {
        const block = blockOf(definition, id);
        return block ? [tooLong(nameOf(block))] : [];
      }),
      ...reducedOf(pageOf(definition, rank), layout).flatMap(({ id, wanted, obtained }) => {
        const block = blockOf(definition, id);
        return block ? [reduced(nameOf(block), wanted, obtained)] : [];
      }),
      ...(layout.crowded ? [crowded] : []),
    ];
  };
  // The page shown first: the others are not under the eyes.
  const all = [
    ...layouts.flatMap((layout, i) => (i === page ? ofPage(i, layout) : [])),
    ...layouts.flatMap((layout, i) =>
      i === page ? [] : ofPage(i, layout).map((warning) => texts.export.onPage(i + 1, warning)),
    ),
  ];
  const left = all.length - MAX_WARNINGS;
  return left > 0 ? [...all.slice(0, MAX_WARNINGS), others(left)] : all;
}

export function EditorScreen({
  store,
  settings,
  session,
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
  measurer = createMeasurer,
}: {
  store: EditorStore;
  settings: Pick<
    AppSettings,
    'indicators' | 'timeZone' | 'zonings' | 'subjects' | 'licences' | 'defaultLicence'
  >;
  // For the maps. Without it, they are only a frame.
  session?: MapSession;
  // Of a zoning, to choose one. The same function for the life of the screen.
  entities: DataClient['entities'];
  // By reference, the indicators of the blocks: `settings` only holds those of a new one.
  versions: ReadonlyMap<string, VersionState>;
  // By identifier of block.
  results: ReadonlyMap<string, BlockData>;
  // Reads again the data that failed. The forms of chart are asked for again here.
  onRetry: () => void;
  metadata: ComposeInput['metadata'];
  // The lines saved with the definition. Read when the screen opens, and only then.
  saved: FrozenLayout | null;
  // The session, at the top of the screen.
  account?: ReactNode;
  // Without it, the page cannot be exported.
  saving?: Saving;
  // True when the screen goes with its export dialog still open, false when one is asked for. Always the same one.
  onExportLost?: (isLost: boolean) => void;
  // For what works on the page shown: `settled` gives the last document.
  composerRef?: RefObject<Composer | null>;
  // Each page shown, once it is. The same one for the life of the screen.
  onComposed?: (composition: Composition) => void;
  // The same one for the life of the screen.
  measurer?: typeof createMeasurer;
}): ReactNode {
  const [opened] = useState(saved);
  const host = useRef<HTMLDivElement>(null);
  const [composer, setComposer] = useState<Composer | null>(null);
  const [composition, setComposition] = useState<Composition | null>(null);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState({ text: '', count: 0 });
  const announce = useCallback((text: string) => setMessage(({ count }) => ({ text, count: count + 1 })), []);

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
        about: { ...settings, versions, entityName, isBehind: questionOf(definition) !== question },
      });
      composer.settled().catch(() => setFailed(true));
    };
    ask();
    // Not through a render: whoever changes the page can wait for `settled` in the next line.
    return store.subscribe((state, before) => {
      if (state.history !== before.history) ask();
    });
  }, [composer, composerRef, store, results, metadata, settings, versions, tries, entityName, question]);

  const hasMap = useStore(store, ({ history }) =>
    history.definition.pages.some(({ blocks }) => blocks.some(({ type }) => type === 'map')),
  );
  const { maps, shown, ...ofMaps } = useMaps(session, hasMap);
  const current = useStore(store, (state) => state.page);
  // It may be older than the page added or removed.
  const page = Math.min(current, (composition?.definition.pages.length ?? 1) - 1);
  const warnings = [
    ...(ofMaps.failed ? [texts.blocks.mapsNotLoaded] : []),
    ...(failed ? [composition ? texts.editor.failed : texts.editor.notShown] : []),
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
          settled={composer.settled}
        />
      ) : (
        // The other region says what failed.
        <p>{failed ? '' : texts.loading}</p>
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
          if (ofMaps.failed) ofMaps.retry();
          onRetry();
          setTries(tries + 1);
        }}
        spaceOf={blockSpace}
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
