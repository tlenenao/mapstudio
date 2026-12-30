import { frozenLayoutOf, prepareBlocks } from '@mapstudio/core';
import {
  lazy,
  memo,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { useLocation, useParams } from 'wouter';
import { useStore } from 'zustand';
import { mayWork } from '../blocks/SidePanel.tsx';
import type { DataSession } from '../data/open.ts';
import { retryFailed, useBlockData, useVersions } from '../data/useBlockData.ts';
import { Account } from '../editor/Account.tsx';
import { ActionsButton } from '../editor/ActionsButton.tsx';
import type { Freeze } from '../editor/Canvas.tsx';
import { EditorScreen } from '../editor/EditorScreen.tsx';
import styles from '../editor/editor.module.css';
import { createEditorStore } from '../editor/store.ts';
import { arrive } from '../focus.ts';
import { whenIdle } from '../idle.ts';
import { noteOpen } from '../measures.ts';
import type { Composition } from '../page/compose.ts';
import { type SaveView, type Saving, useSync } from '../persistence/useSync.ts';
import { Unavailable, useAnswer } from '../SignedIn.tsx';
import { isGone } from '../save/cause.tsx';
import { SaveStatus } from '../save/SaveStatus.tsx';
import { isKept } from '../save/status.ts';
import type { Session } from '../session.ts';
import { exportEntryTexts } from '../texts/export-entry.ts';
import { texts } from '../texts.ts';
import { learnSkins } from '../theme.ts';
import { useSkin } from '../useSkin.tsx';

// Only for who may not write.
const Reader = lazy(() => import('../reader/Reader.tsx'));
// It only tells that there is something newer: without it, the page is whole.
const ModelBanner = lazy(() => import('../models/ModelBanner.tsx').catch(() => ({ default: () => null })));

const BrowserNotice = lazy(() => import('../shell/BrowserNotice.tsx').catch(() => ({ default: () => null })));
// No list of versions to keep: what is not made from Chromium was never tried.
function isKnown(): boolean {
  const { userAgentData } = navigator as { userAgentData?: { brands?: readonly { brand: string }[] } };
  return userAgentData?.brands?.some(({ brand }) => brand === 'Chromium') ?? false;
}

/** One definition, from its opening to the next one, which takes a new `key`. Not rendered at each step of a save. */
const Page = memo(function Page({
  id,
  saving,
  content,
  readOnly,
  username,
  data,
  account,
  onExportLost,
  freeze,
}: {
  id: string;
  saving: Saving;
  content: NonNullable<SaveView['content']>;
  readOnly: boolean;
  username: string;
  data: DataSession;
  account: ReactNode;
  onExportLost: (isLost: boolean) => void;
  freeze: Freeze;
}) {
  const [store] = useState(() => {
    const created = createEditorStore(content.definition, {
      now: () => new Date().toISOString(),
      newId: () => crypto.randomUUID(),
      author: { kind: 'person', name: username },
      onChange: (change) => void saving.add(change, created.getState().history.definition),
    });
    created.getState().setReadOnly(readOnly);
    saving.beforeLeaving(created.getState().release);
    // Meanwhile come the data and the fonts: the first page does not wait for its drawings after them.
    prepareBlocks(content.definition.pages.flatMap(({ blocks }) => blocks)).catch(() => {});
    return created;
  });
  useLayoutEffect(() => store.getState().setReadOnly(readOnly), [store, readOnly]);
  const [metadata] = useState(() => ({ author: username, date: new Date().toISOString(), revision: 1 }));
  const definition = useStore(store, ({ history }) => history.definition);
  // As it is: another Map composes the page again.
  const results = useBlockData(data, definition);
  const versions = useVersions(data, definition);
  const [onComposed] = useState(() => (composition: Composition) => {
    noteOpen();
    // The page of an older definition, or without the lines of its data yet: what is saved is better.
    const isPartial = composition.problems.some((problem) => problem.kind === 'loading' || mayWork(problem));
    if (isPartial || composition.definition !== store.getState().history.definition) return;
    saving.composed(frozenLayoutOf(composition.document, composition.definition));
  });
  const [isIdle, setIdle] = useState(false);
  useEffect(() => whenIdle(() => setIdle(true)), []);
  return (
    <>
      {isIdle && !readOnly && (
        <Suspense>
          <ModelBanner id={id} auth={data.auth} saving={saving} editor={store} />
        </Suspense>
      )}
      <EditorScreen
        definitionId={id}
        store={store}
        settings={data.settings}
        session={data}
        entities={data.data.entities}
        versions={versions}
        results={results}
        onRetry={() => void retryFailed(data)}
        metadata={metadata}
        saved={content.layout}
        account={account}
        saving={saving}
        onExportLost={onExportLost}
        freeze={freeze}
        onComposed={onComposed}
      />
    </>
  );
});

/** `data`: null until the thresholds are read. The definition is read meanwhile. */
function Opened({ id, session, data }: { id: string; session: Session; data: DataSession | null }) {
  const { auth } = session;
  const [, navigate] = useLocation();
  const { saving, view } = useSync(id, auth);
  // Before the first page, and before asking for one of them. Learning them again changes nothing.
  useMemo(() => data && learnSkins([...data.settings.skins, ...data.settings.ownSkins]), [data]);
  const skin = useSkin(data ? view?.content?.definition.parameters.theme : undefined, auth);
  const state = auth.getState();
  const kept = !view || isKept(view.state);
  const account = useMemo(() => <Account auth={auth} isKept={kept} />, [auth, kept]);
  // Said here: this outlives the page, and the dialog that went with it.
  const [isExportLost, setExportLost] = useState(false);
  const [isAsked, setIsAsked] = useState(false);
  const freeze = useMemo(() => ({ isAsked, onOpened: () => setIsAsked(false) }), [isAsked]);
  // The service says the same of an infographic to read only, for who asks to write, and of one that does not exist.
  const [unread, setUnread] = useState<string | null>(null);
  const isRefused = view?.phase === 'failed' ? view.failure === 'not-found' : !!view && isGone(view);
  if (view && isRefused && view.state.pending === 0 && unread !== id)
    return (
      <Suspense fallback={<p role="status">{texts.loading}</p>}>
        {data ? (
          <Reader key={id} id={id} data={data} account={account} onGone={() => setUnread(id)} />
        ) : (
          <p role="status">{texts.loading}</p>
        )}
      </Suspense>
    );
  return (
    <div className={styles.editor}>
      {!isKnown() && (
        <Suspense>
          <BrowserNotice />
        </Suspense>
      )}
      <div className={styles.top}>
        <SaveStatus
          saving={saving}
          view={view}
          onCopied={(copy) => navigate(`/e/${copy}`)}
          message={isExportLost ? exportEntryTexts.lost : ''}
          onMessageClosed={() => setExportLost(false)}
        />
        {/* Not in the page: a restoration opens it again, and its panel must stay to undo it. */}
        {saving && view?.content && (
          <ActionsButton key={id} {...{ id, session, saving }} onFreeze={() => setIsAsked(true)} />
        )}
      </div>
      {saving && view?.content && data && skin.isReady ? (
        <Page
          key={view.content.key}
          id={id}
          saving={saving}
          content={view.content}
          readOnly={view.state.readOnly}
          username={state.status === 'signed-out' ? '' : state.username}
          data={data}
          account={account}
          onExportLost={setExportLost}
          freeze={freeze}
        />
      ) : (
        <main className={styles.screen}>
          <header className={styles.header}>
            <h1 ref={arrive} className={styles.title} tabIndex={-1}>
              {texts.editor.title}
            </h1>
            {account}
          </header>
          {/* The state of the save says what failed. */}
          {view?.phase !== 'failed' && (skin.unread || <p>{texts.loading}</p>)}
        </main>
      )}
    </div>
  );
}

export default function Editor({ session }: { session: Session }) {
  const { id = '' } = useParams<{ id: string }>();
  // At each infographic: a threshold may have been published since the one before.
  const open = useCallback(async () => ({ id, data: await session.openData() }), [id, session]);
  const answer = useAnswer(open);
  const last = answer === 'waiting' ? null : answer;
  if (last?.failed) return <Unavailable error={last.error} />;
  return <Opened id={id} session={session} data={last?.value.id === id ? last.value.data : null} />;
}
