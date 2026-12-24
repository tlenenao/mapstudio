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
import { type Edited, forgetDraft, keepDraft, letLeave, readDraft } from './draft.ts';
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

const HOME = '/';
const PANEL = 'admin-panel';
const tabId = (kind: string) => `admin-tab-${kind}`;

function LostSession({ auth }: Pick<Session, 'auth'>): ReactNode {
  const { status } = useSyncExternalStore(auth.subscribe, auth.getState);
  const [failed, setFailed] = useState(false);
  const { session } = common;
  const signIn = () => {
    setFailed(false);
    letLeave();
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
        {session.lost} {session.kept}
        {failed && ` ${session.failures.unavailable}`}
      </Banner>
    )
  );
}

function Manager({ session, tabs }: { session: Session; tabs: typeof TABS }): ReactNode {
  const { auth } = session;
  const [, navigate] = useLocation();
  const [api] = useState(() => createCatalogue(createRequest({ auth, fetch, tab: crypto.randomUUID() })));
  const [username] = useState(() => {
    const state = auth.getState();
    return state.status === 'signed-out' ? '' : state.username;
  });
  const [restored] = useState(() => {
    const kept = readDraft(username);
    return tabs.some(({ kind }) => kind === kept?.kind) ? kept : null;
  });
  const [edited, setEdited] = useState(restored);
  const [isRestored, setIsRestored] = useState(restored !== null);
  const [kind, setKind] = useState(restored?.kind ?? tabs[0]?.kind);
  const [message, setMessage] = useState<Message | null>(null);
  // After a form, its button is gone: the keyboard goes on from the title of the list.
  const [isBack, setIsBack] = useState(false);
  // What the person asked for, while they are asked whether they lose their work.
  const [leaving, setLeaving] = useState<{ go: () => void } | null>(null);

  const open = (next: Edited) => {
    setIsRestored(false);
    setEdited(next);
  };
  const close = (told: Message | null) => {
    forgetDraft();
    setEdited(null);
    setMessage(told);
    setIsBack(true);
  };
  const leave = (go: () => void) => (edited?.isDirty ? setLeaving({ go }) : go());
  const choose = (next: (typeof TABS)[number]['kind']) => {
    if (next === kind) return;
    leave(() => {
      close(null);
      setIsBack(false);
      setKind(next);
      // Two frames: after the dialog has given the focus back.
      requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(tabId(next))?.focus()));
    });
  };
  const move = (event: KeyboardEvent, rank: number) => {
    const last = tabs.length - 1;
    const to = {
      ArrowRight: rank === last ? 0 : rank + 1,
      ArrowLeft: rank === 0 ? last : rank - 1,
      Home: 0,
      End: last,
    };
    const next = Object.hasOwn(to, event.key) && tabs[to[event.key as keyof typeof to]];
    if (!next) return;
    event.preventDefault();
    choose(next.kind);
  };
  const edit = ({ id, version, content }: Entry) =>
    open({
      ...{ base: { id, version }, aside: null, isDirty: false },
      kind: current.kind,
      // One that the service cannot read: everything is to be written again, under the same identifier.
      draft: (content as Draft | null) ?? { id },
    });
  const current = tabs.find((tab) => tab.kind === kind) ?? tabs[0];
  if (!current) return null;
  const { Form } = current;
  return (
    <>
      <header className={styles.actions}>
        <Link
          href={HOME}
          onClick={(event) => {
            if (!edited?.isDirty) return;
            event.preventDefault();
            leave(() => {
              forgetDraft();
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
        <LostSession auth={auth} />
        <div role="tablist" aria-label={texts.tabs} className={styles.tabs}>
          {tabs.map((tab, rank) => (
            <button
              key={tab.kind}
              type="button"
              role="tab"
              id={tabId(tab.kind)}
              aria-selected={tab.kind === current.kind}
              aria-controls={PANEL}
              tabIndex={tab.kind === current.kind ? 0 : -1}
              onClick={() => choose(tab.kind)}
              onKeyDown={(event) => move(event, rank)}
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
                keepDraft(username, next);
                setEdited(next);
              }}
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
              onCreate={() =>
                open({ kind: current.kind, base: null, draft: {}, aside: null, isDirty: false })
              }
              onEdit={edit}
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

export default function Admin({ session }: { session: Session }): ReactNode {
  const tabs = TABS.filter(({ right }) => session.rights.includes(right));
  if (tabs.length > 0) return <Manager session={session} tabs={tabs} />;
  return (
    <main className={styles.screen}>
      <h1>{texts.noAccess.title}</h1>
      <p>{texts.noAccess.text}</p>
      <Link href={HOME}>{texts.home}</Link>
    </main>
  );
}
