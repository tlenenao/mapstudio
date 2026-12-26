import { convert, type DefinitionRecord, type ExportRequest, FORMATS, prepareBlocks } from '@mapstudio/core';
import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import type { DataSession } from '../data/open.ts';
import { retryFailed, useBlockData, useVersions } from '../data/useBlockData.ts';
import { blockOf } from '../editor/announce.ts';
import { createEditorStore } from '../editor/store.ts';
import type ExportDialogComponent from '../export/ExportDialog.tsx';
import { useMaps } from '../map/useMaps.ts';
import { followed } from '../page/compose.ts';
import { PageView } from '../page/PageView.tsx';
import { useComposition } from '../page/useComposition.ts';
import { type ApiClient, codeOf, createApiClient } from '../persistence/api.ts';
import type { SaveView } from '../persistence/useSync.ts';
import { causeOf } from '../save/cause.tsx';
import { copyFailure, makeOnce } from '../save/making.ts';
import { exportTexts } from '../texts/export.ts';
import { pagesTexts } from '../texts/pages.ts';
import { readerTexts as say } from '../texts/reader.ts';
import { texts } from '../texts.ts';
import { skinTheme } from '../theme.ts';
import { useSkin } from '../useSkin.tsx';
import styles from './reader.module.css';

const PX_PER_MM = convert(1, 'mm', 'px');
// Larger, a page of a phone would not be in view.
const MAX_ZOOM = 1.5;
const never = () => () => {};

type ReaderProps = { data: DataSession; account: ReactNode; api: ApiClient; record: DefinitionRecord };

/** All the pages, one under the other, with the figures that this person may read, computed again with their own rights. */
function Page({ data, account, api, record }: ReaderProps): ReactNode {
  const { id, definition, layout, owner, revision } = record;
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
  const { maps, shown, seen, place, ...ofMaps } = useMaps(data, hasMap, definition.parameters.entity);
  const { host, composer, composition, failed, again } = useComposition({
    ...{ maps: maps ? seen : undefined, place },
    ...{ store, settings: data.settings, entities: data.data.entities },
    ...{ versions, results, metadata, saved: layout, images: { auth: data.auth, definition: id } },
  });

  const canvas = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const { width, height } = FORMATS[definition.parameters.format];
  useLayoutEffect(() => {
    const element = canvas.current as HTMLDivElement;
    const fit = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(element);
      const room = element.clientWidth - Number.parseFloat(paddingLeft) - Number.parseFloat(paddingRight);
      setZoom(Math.min(MAX_ZOOM, Math.max(room, 1) / (width * PX_PER_MM)));
    };
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [width]);

  const [message, setMessage] = useState({ text: '', isError: false, count: 0 });
  const tell = (text: string, isError = false) =>
    setMessage(({ count }) => ({ text, isError, count: count + 1 }));
  const [, navigate] = useLocation();
  const busy = useRef(false);
  const copy = () =>
    makeOnce(
      busy,
      () => {
        tell(say.copying);
        return api.copy(id);
      },
      (made) => navigate(`/e/${made}`),
      (error) => tell(copyFailure(error), true),
    );

  const opener = useRef<HTMLButtonElement>(null);
  const [ExportDialog, setExportDialog] = useState<typeof ExportDialogComponent | null>(null);
  const openExport = () => {
    if (ExportDialog) return document.querySelector('dialog')?.focus();
    import('../export/ExportDialog.tsx').then(
      (loaded) => setExportDialog(() => loaded.default),
      () => tell(exportTexts.notLoaded, true),
    );
  };
  // Nothing is ever saved from here: the page is the one of the service.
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
  const select = useCallback((block: string) => {
    const element = canvas.current?.querySelector<HTMLElement>(`[data-block="${block}"]`);
    if (!element) return;
    element.tabIndex = -1;
    element.focus();
    element.scrollIntoView({ block: 'nearest' });
  }, []);

  const problems = composition?.problems ?? [];
  const isRefused = problems.some(
    ({ kind, detail }) => kind === 'error' && detail === texts.data.errors.denied,
  );
  const mayRetry =
    failed || ofMaps.failed || problems.some(({ kind, isLasting }) => kind === 'error' && !isLasting);
  const warnings = [
    ...(skinTheme(definition.parameters.theme) ? [] : [texts.page.goneSkin]),
    ...(isRefused ? [say.someRefused] : []),
    ...(failed ? [texts.editor.notShown] : []),
    ...(ofMaps.failed ? [texts.blocks.mapsNotLoaded] : []),
    ...([...versions.values()].some((version) => version.status === 'ready' && version.isRaised)
      ? [texts.data.raisedThreshold]
      : []),
    ...(maps?.warningsOf(blocks, shown) ?? []),
  ];
  const pages = composition?.document.pages ?? [];
  return (
    <main className={styles.reader} data-tour="reader">
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>{definition.title.text.trim() || say.untitled}</h1>
          <p className={styles.mode}>{say.mode(owner)}</p>
        </div>
        {account}
      </header>
      <div className={styles.tools}>
        <Link href="/">{say.home}</Link>
        <Button ref={opener} onPress={openExport}>
          {exportTexts.open}
        </Button>
        <Button onPress={() => void copy()}>{say.copy}</Button>
        <p role="status" className={styles.mode}>
          {!message.isError && message.text}
        </p>
        {message.isError && (
          <Banner key={message.count} tone="error">
            {message.text}
          </Banner>
        )}
        {/* Always there: a region added with its text may not be announced. */}
        <Banner
          tone="warning"
          action={
            mayRetry && (
              <Button
                onPress={() => {
                  ofMaps.retry();
                  void retryFailed(data);
                  again();
                }}
              >
                {say.retry}
              </Button>
            )
          }
        >
          {warnings.map((warning) => (
            <div key={warning}>{warning}</div>
          ))}
        </Banner>
      </div>
      <div className={styles.desk}>
        {ExportDialog && composer && composition && (
          <ExportDialog
            {...{ composition, saving, opener }}
            settled={composer.settled}
            renew={data.renew}
            prints={maps?.prints}
            onSelect={select}
            onClose={() => setExportDialog(null)}
          />
        )}
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, and the keyboard must reach it. */}
        <section ref={canvas} className={styles.canvas} aria-label={say.page} tabIndex={0}>
          {!composition && !failed && <p>{texts.loading}</p>}
          {composition &&
            pages.map((page, i) => (
              <div
                key={definition.pages[i]?.id}
                {...(pages.length > 1 && {
                  role: 'group',
                  'aria-label': pagesTexts.place(i + 1, pages.length),
                })}
                className={styles.sheet}
                style={{ width: width * PX_PER_MM * zoom, height: height * PX_PER_MM * zoom }}
              >
                <div className={styles.scaled} style={{ transform: `scale(${zoom})` }}>
                  <PageView
                    page={page}
                    document={composition.document}
                    edges="trim"
                    renderMap={({ id, rect, alt }) => {
                      const block = blockOf(definition, id);
                      if (!maps || block?.type !== 'map') return null;
                      return (
                        <maps.LiveMap
                          {...{ live: maps.live, rect, alt, zoom }}
                          block={followed(block, definition.pages[i]?.blocks ?? [])}
                          extent={composition.extents.get(id)}
                          where={composition.wheres.get(id) ?? {}}
                          local={data.settings.projection}
                          background={composition.document.theme.colors.background}
                          onDone={() => select(id)}
                        />
                      );
                    }}
                  />
                </div>
              </div>
            ))}
        </section>
      </div>
      <div ref={host} className={styles.host} aria-hidden="true" />
    </main>
  );
}

/** Of an infographic that this person may only read. It loads no panel, and saves nothing. */
export default function Reader({
  id,
  data,
  account,
  onGone,
}: {
  id: string;
  data: DataSession;
  account: ReactNode;
  /** Not to be read either. */
  onGone: () => void;
}): ReactNode {
  const [api] = useState(() => createApiClient({ auth: data.auth, fetch, tab: crypto.randomUUID() }));
  const [record, setRecord] = useState<DefinitionRecord | null>(null);
  const [failure, setFailure] = useState('');
  const [tries, setTries] = useState(0);
  // That of its author, or of the person who chose it.
  const skin = useSkin(record?.definition.parameters.theme, data.auth);
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    let isLast = true;
    api.read(id).then(
      (read) => isLast && setRecord(read),
      (error) => {
        if (!isLast) return;
        const code = codeOf(error);
        if (code === 'not-found') gone.current();
        else setFailure(say.notRead(causeOf(code)));
      },
    );
    return () => {
      isLast = false;
    };
  }, [api, id, tries]);
  if (record && skin.isReady) return <Page {...{ data, account, api, record }} />;
  return (
    <main className={styles.reader}>
      <header className={styles.header}>
        <h1 className={styles.title}>{texts.editor.title}</h1>
        {account}
      </header>
      {failure ? (
        <Banner
          tone="error"
          action={
            <Button
              onPress={() => {
                setFailure('');
                setTries(tries + 1);
              }}
            >
              {say.retry}
            </Button>
          }
        >
          {failure}
        </Banner>
      ) : (
        skin.unread || <p role="status">{texts.loading}</p>
      )}
    </main>
  );
}
