import { type CatalogueKind, CHARTER_SKIN, DEFAULT_CHARTER, type Right } from '@mapstudio/core';
import { Banner, Button } from '@mapstudio/ui';
import {
  type KeyboardEvent,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { Link, useLocation } from 'wouter';
import { OnDemand } from '../OnDemand.tsx';
import { createRequest } from '../persistence/api.ts';
import { signInAgain } from '../persistence/leave.ts';
import { useAnswer } from '../SignedIn.tsx';
import { SignOut } from '../SignOut.tsx';
import type { Session } from '../session.ts';
import { texts } from '../texts/admin.ts';
import { texts as common } from '../texts.ts';
import styles from './admin.module.css';
import { createCatalogue, type Entry } from './api.ts';
import { createKeeper, type Edited, type Keeper } from './draft.ts';
import { EntryList } from './EntryList.tsx';
import type { Draft } from './fields.ts';
import { type Message, reloading } from './Notice.tsx';

// On demand: the lists are shown first.
const loadForms = () => import('./forms.tsx');
const loadOperations = () => import('./operations/Operations.tsx');
type Forms = Awaited<ReturnType<typeof loadForms>>;

const failed = () => ({ default: () => <Banner tone="error">{texts.noScreen}</Banner> });
// On demand too: beside the catalogue.
const SCREENS = {
  transfer: lazy(() => import('./Transfer.tsx').catch(failed)),
  audit: lazy(() => import('./Audit.tsx').catch(failed)),
};
type Sort = CatalogueKind & keyof typeof texts.sorts;
type Tab = Sort | keyof typeof SCREENS | 'operations';
const isScreen = (kind: Tab): kind is keyof typeof SCREENS => Object.hasOwn(SCREENS, kind);
const isListed = (kind: Tab): kind is Sort => Object.hasOwn(texts.sorts, kind);
const nameOf = (kind: Tab) =>
  isListed(kind) ? texts.sorts[kind].tab : isScreen(kind) ? texts.screens[kind] : texts.operations.tab;

/** Each part of the catalogue that a person can manage, then the other screens, and the right that each asks for. */
export const TABS: readonly { kind: Tab; right: Right }[] = [
  { kind: 'subject', right: 'indicators' },
  { kind: 'indicator', right: 'indicators' },
  { kind: 'skin', right: 'settings' },
  { kind: 'layer-policy', right: 'settings' },
  { kind: 'transfer', right: 'settings' },
  { kind: 'audit', right: 'settings' },
  { kind: 'operations', right: 'settings' },
];

const UNTOUCHED = { aside: [], isTyped: false, isDirty: false, unsure: null };
const NEW_SKIN: Draft = { base: 'institutional', charter: DEFAULT_CHARTER };
// One for all the tabs of the browser: there is one form.
const QUOTA = 'operations:quota';
const HOME = '/';
const PANEL = 'admin-panel';
const tabId = (kind: string) => `admin-tab-${kind}`;

// Always the same one, or each render would take the focus back.
const takeFocus = (element: HTMLElement | null) => {
  if (document.activeElement === document.body) element?.focus();
};

function LostSession({ auth, keeper }: Pick<Session, 'auth'> & { keeper: Keeper }): ReactNode {
  const { status } = useSyncExternalStore(auth.subscribe, auth.getState);
  const isKept = useSyncExternalStore(keeper.subscribe, keeper.isKept);
  const [failed, setFailed] = useState(false);
  const { session } = common;
  const signIn = () => {
    setFailed(false);
    signInAgain(auth, location.pathname).catch(() => setFailed(true));
  };
  return (
    status === 'lost' && (
      <Banner
        tone="error"
        action={
          <Button variant="primary" onPress={signIn}>
            {session.signInAgain}
          </Button>
        }
      >
        {session.lost} {isKept ? session.kept : session.notKept}
        {failed && ` ${session.failures.unavailable}`}
      </Banner>
    )
  );
}

function Manager({
  session,
  tabs,
  keeper,
  restored,
}: {
  session: Session;
  tabs: typeof TABS;
  keeper: Keeper;
  restored: Edited | null;
}): ReactNode {
  const { auth } = session;
  const [, navigate] = useLocation();
  const [api] = useState(() => createCatalogue(createRequest({ auth, fetch, tab: crypto.randomUUID() })));
  const [edited, setEdited] = useState(restored);
  const [isRestored, setIsRestored] = useState(restored !== null);
  const [isSending, setIsSending] = useState(false);
  const [rank, setRank] = useState(() =>
    Math.max(
      0,
      tabs.findIndex(({ kind }) => kind === restored?.kind),
    ),
  );
  // Never empty: without a right, this screen is not shown.
  const current = tabs[rank] as { kind: Tab };
  // Neither a list nor a form of the catalogue.
  const isOperations = tabs[rank]?.kind === 'operations';
  const [message, setMessage] = useState<Message | null>(null);
  // After a form, its button is gone: the keyboard goes on from the title of the list.
  const [isBack, setIsBack] = useState(false);
  // What the person asked for, while they are asked whether they lose their work.
  const [leaving, setLeaving] = useState<{ go: () => void } | null>(null);

  // Asked for once the list is there: ready before the first press on a button. A failure is told then.
  const [forms, setForms] = useState<Forms | 'failed' | null>(null);
  const load = useCallback(
    () =>
      void loadForms().then(
        (loaded) => setForms(loaded),
        () => setForms('failed'),
      ),
    [],
  );
  useEffect(load, []);
  const isLoaded = forms !== null && forms !== 'failed';
  const isWaiting = edited !== null && !isOperations && forms === null;

  const open = (next: Edited, isKept = false) => {
    if (forms === 'failed') {
      setForms(null);
      load();
    }
    setIsRestored(isKept);
    setEdited(next);
  };
  const close = (told: Message | null) => {
    // Only what this tab wrote or read: nothing, if the form was not touched.
    if (edited) keeper.forget(edited.key);
    setEdited(null);
    setMessage(told);
    setIsBack(true);
  };
  const leave = (go: () => void) => {
    // What is on its way would be published anyway.
    if (isSending) return;
    if (!edited?.isDirty) go();
    else if (isLoaded) setLeaving({ go });
    // Taken back, but its form did not load.
    else if (confirm(texts.leave.text)) go();
  };
  const choose = (next: number) => {
    if (next === rank) {
      // From a form, or from what says that it did not load, its own tab leads back to the list.
      if (edited && !isOperations) leave(() => close(null));
      return;
    }
    leave(() => {
      close(null);
      setIsBack(false);
      setRank(next);
      // Two frames: after the dialog has given the focus back.
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus(),
        ),
      );
    });
  };
  const move = (event: KeyboardEvent) => {
    const last = tabs.length - 1;
    const to: Record<string, number> = {
      ArrowRight: rank === last ? 0 : rank + 1,
      ArrowLeft: rank === 0 ? last : rank - 1,
      Home: 0,
      End: last,
    };
    const next = Object.hasOwn(to, event.key) ? to[event.key] : undefined;
    if (next === undefined) return;
    event.preventDefault();
    if (next === rank) return;
    choose(next);
  };
  const edit = async ({ kind, id, version, content }: Entry) => {
    const key = `${kind}:${id}`;
    // Typed in another tab, or before this one was closed.
    const kept = await keeper.read(key);
    if (kept) return open(kept, true);
    // One that the service cannot read: everything is to be written again, under the same identifier.
    const draft = (content as Draft | null) ?? { id };
    open({ key, kind, base: { id, version }, draft, ...UNTOUCHED });
  };
  const create = (kind: Sort) => {
    const key = `${kind}:new:${crypto.randomUUID()}`;
    // Colours to change, rather than twenty to write.
    const draft = kind === 'skin' ? NEW_SKIN : {};
    open({ key, kind, base: null, draft, ...UNTOUCHED });
  };
  const createCharter = async () => {
    const key = `skin:${CHARTER_SKIN}`;
    const kept = await keeper.read(key);
    if (kept) return open(kept, true);
    const draft = { ...NEW_SKIN, id: CHARTER_SKIN, name: texts.charter.name };
    open({ key, kind: 'skin', base: null, draft, ...UNTOUCHED });
  };
  const keepQuota = (draft: Draft | null) => {
    if (!draft) {
      keeper.forget(QUOTA);
      return setEdited(null);
    }
    const next: Edited = { ...UNTOUCHED, key: QUOTA, kind: 'operations', base: null, draft, isDirty: true };
    keeper.keep(next);
    setEdited(next);
  };
  const { kind } = current;
  const Screen = isScreen(kind) ? SCREENS[kind] : null;
  const Form = isLoaded && isListed(kind) ? forms.FORMS[kind] : undefined;
  return (
    <>
      <header className={styles.actions}>
        <Link
          href={HOME}
          aria-disabled={isSending}
          onClick={(event) => {
            if (!edited?.isDirty && !isSending) return;
            event.preventDefault();
            leave(() => {
              if (edited) keeper.forget(edited.key);
              navigate(HOME);
            });
          }}
        >
          {texts.home}
        </Link>
        <SignOut auth={auth} />
      </header>
      <main className={styles.screen}>
        <h1>{texts.title}</h1>
        <LostSession auth={auth} keeper={keeper} />
        {session.lacksProjection && <Banner tone="info">{texts.noProjection}</Banner>}
        <div role="tablist" aria-label={texts.tabs} className={styles.tabs}>
          {tabs.map((tab, i) => (
            <button
              key={tab.kind}
              type="button"
              role="tab"
              id={tabId(tab.kind)}
              aria-selected={tab.kind === current.kind}
              aria-controls={PANEL}
              aria-disabled={isSending && tab.kind !== current.kind}
              tabIndex={tab.kind === current.kind ? 0 : -1}
              onClick={() => choose(i)}
              onKeyDown={move}
            >
              {nameOf(tab.kind)}
            </button>
          ))}
        </div>
        <div role="tabpanel" id={PANEL} aria-labelledby={tabId(current.kind)} className={styles.panel}>
          {edited && !isOperations && forms === 'failed' && (
            // The button that asked for the form is gone.
            <div ref={takeFocus} tabIndex={-1}>
              <Banner tone="error" action={reloading}>
                {texts.form.notLoaded}
              </Banner>
            </div>
          )}
          {/* Always there: a region added with its text may not be announced. */}
          <p role="status" className={isWaiting ? '' : styles.hidden}>
            {isWaiting && common.loading}
          </p>
          {edited && edited.kind !== 'operations' && Form && (
            <Form
              session={session}
              api={api}
              edited={edited}
              isRestored={isRestored}
              onEdit={(next) => {
                keeper.keep(next);
                setEdited(next);
              }}
              isSending={isSending}
              onSending={setIsSending}
              onPublished={close}
              onClose={() => leave(() => close(null))}
            />
          )}
          {Screen && (
            <Suspense fallback={<p>{common.loading}</p>}>
              <Screen auth={auth} />
            </Suspense>
          )}
          {isOperations && (
            <OnDemand load={loadOperations} notLoaded={texts.operations.notLoaded}>
              {({ Operations }) => (
                <Operations
                  session={session}
                  draft={edited?.draft ?? null}
                  onDraft={keepQuota}
                  onSending={setIsSending}
                />
              )}
            </OnDemand>
          )}
          {!edited && isListed(kind) && (
            <EntryList
              key={kind}
              kind={kind}
              api={api}
              message={message}
              takesFocus={isBack}
              onCreate={() => create(kind)}
              onCreateCharter={() => void createCharter()}
              onEdit={(entry) => void edit(entry)}
            />
          )}
        </div>
      </main>
      {isLoaded && (
        <forms.LeaveDialog
          isOpen={leaving !== null}
          onStay={() => setLeaving(null)}
          onLeave={() => {
            setLeaving(null);
            leaving?.go();
          }}
        />
      )}
    </>
  );
}

function Opening({ session, tabs }: { session: Session; tabs: typeof TABS }): ReactNode {
  const [keeper] = useState(() => {
    const state = session.auth.getState();
    return createKeeper(state.status === 'signed-out' ? '' : state.username);
  });
  const kept = useAnswer(keeper.latest);
  if (kept === 'waiting') return <p role="status">{common.loading}</p>;
  const value = kept.failed ? null : kept.value;
  const restored = tabs.some(({ kind }) => kind === value?.kind) ? value : null;
  return <Manager session={session} tabs={tabs} keeper={keeper} restored={restored} />;
}

export default function Admin({ session }: { session: Session }): ReactNode {
  const tabs = TABS.filter(({ right }) => session.rights.includes(right));
  if (tabs.length > 0) return <Opening session={session} tabs={tabs} />;
  return (
    <main className={styles.screen}>
      <h1>{texts.noAccess.title}</h1>
      <p>{texts.noAccess.text}</p>
      <Link href={HOME}>{texts.home}</Link>
    </main>
  );
}
