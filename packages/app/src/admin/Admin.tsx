import { type CatalogueKind, catalogueContentSchemas, type Right } from '@mapstudio/core';
import { Banner, Button, Dialog } from '@mapstudio/ui';
import {
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
  useState,
  useSyncExternalStore,
} from 'react';
import { Link, useLocation } from 'wouter';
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
import { EntryForm, type FormProps } from './EntryForm.tsx';
import { EntryList } from './EntryList.tsx';
import type { Draft } from './fields.ts';
import { IndicatorForm } from './IndicatorCheck.tsx';
import { type Message, reloading } from './Notice.tsx';

const SubjectForm = (props: FormProps) => (
  <EntryForm {...props} schema={catalogueContentSchemas.subject} labels={texts.labels.subject} />
);
/** The data client is only for the trial and the fields of the layers. */
function IndicatorPanel(props: FormProps): ReactNode {
  const data = useAnswer(props.session.openData);
  if (data === 'waiting') return <p role="status">{common.loading}</p>;
  if (!data.failed) return <IndicatorForm {...props} data={data.value} />;
  return (
    <Banner tone="error" action={reloading}>
      {common.session.unavailable}
    </Banner>
  );
}

/** Each part of the catalogue that a person can manage: the right it asks for, and its form. */
export const TABS: readonly {
  kind: CatalogueKind & keyof typeof texts.sorts;
  right: Right;
  Form: ComponentType<FormProps>;
}[] = [
  { kind: 'subject', right: 'indicators', Form: SubjectForm },
  { kind: 'indicator', right: 'indicators', Form: IndicatorPanel },
];

const UNTOUCHED = { aside: [], isTyped: false, isDirty: false, unsure: null };
const HOME = '/';
const PANEL = 'admin-panel';
const tabId = (kind: string) => `admin-tab-${kind}`;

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
  const current = tabs[rank] as (typeof TABS)[number];
  const [message, setMessage] = useState<Message | null>(null);
  // After a form, its button is gone: the keyboard goes on from the title of the list.
  const [isBack, setIsBack] = useState(false);
  // What the person asked for, while they are asked whether they lose their work.
  const [leaving, setLeaving] = useState<{ go: () => void } | null>(null);

  const open = (next: Edited, isKept = false) => {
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
    if (edited?.isDirty) setLeaving({ go });
    else go();
  };
  const choose = (next: number) => {
    if (next === rank) return;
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
  const create = () => {
    const key = `${current.kind}:new:${crypto.randomUUID()}`;
    open({ key, kind: current.kind, base: null, draft: {}, ...UNTOUCHED });
  };
  const { Form } = current;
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
              {texts.sorts[tab.kind].tab}
            </button>
          ))}
        </div>
        <div role="tabpanel" id={PANEL} aria-labelledby={tabId(current.kind)} className={styles.panel}>
          {edited ? (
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
          ) : (
            <EntryList
              key={current.kind}
              kind={current.kind}
              api={api}
              message={message}
              takesFocus={isBack}
              onCreate={create}
              onEdit={(entry) => void edit(entry)}
            />
          )}
        </div>
      </main>
      <Dialog
        title={texts.leave.title}
        isOpen={leaving !== null}
        onClose={() => setLeaving(null)}
        actions={
          <>
            <Button onPress={() => setLeaving(null)}>{texts.leave.stay}</Button>
            <Button
              variant="danger"
              onPress={() => {
                setLeaving(null);
                leaving?.go();
              }}
            >
              {texts.leave.leave}
            </Button>
          </>
        }
      >
        {texts.leave.text}
      </Dialog>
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
