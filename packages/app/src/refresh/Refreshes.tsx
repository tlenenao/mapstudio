import type { DefinitionRecord, Refresh } from '@mapstudio/core';
import { Banner, Button, Select } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import type { DataSession } from '../data/open.ts';
import { useBlockData } from '../data/useBlockData.ts';
import { keepFocus } from '../focus.ts';
import { codeOf, createApiClient, createRequest } from '../persistence/api.ts';
import { createEditions } from '../persistence/editions.ts';
import { readRefreshes } from '../persistence/refreshes.ts';
import { causeOf, problemOf } from '../save/cause.tsx';
import { dateOf } from '../save/moment.ts';
import type { Session } from '../session.ts';
import { refreshTexts as say } from '../texts/refresh.ts';
import { EVERY, everyTexts, texts } from '../texts.ts';
import { learnSkins } from '../theme.ts';
import { type Clients, Draft } from './Draft.tsx';
import styles from './refresh.module.css';
import { type Every, type Setting, setIn, statusOf } from './run.ts';

type State = keyof typeof say.states;
const OVER: readonly State[] = ['frozen', 'later', 'never'];
const nameOf = ({ title }: Refresh) => title.trim() || say.untitled;

/** The data of the next one, asked for while this one is read. They stay in the cache of the session. */
function AheadOf({
  data,
  record,
  onStatus,
}: {
  data: DataSession;
  record: DefinitionRecord;
  onStatus: (state: State) => void;
}): ReactNode {
  const status = statusOf(useBlockData(data, record.definition));
  useEffect(() => onStatus(status), [status, onStatus]);
  return null;
}
function Ahead({
  id,
  data,
  clients,
  onStatus,
}: {
  id: string;
  data: DataSession;
  clients: Clients;
  onStatus: (state: State) => void;
}): ReactNode {
  const [record, setRecord] = useState<DefinitionRecord | null>(null);
  useEffect(() => {
    let isLast = true;
    onStatus('computing');
    clients.api.read(id).then(
      (read) => isLast && setRecord(read),
      () => isLast && onStatus('unread'),
    );
    return () => {
      isLast = false;
    };
  }, [clients, id, onStatus]);
  return record && <AheadOf {...{ data, record, onStatus }} />;
}

function Due({
  data,
  clients,
  items,
  onRead,
}: {
  data: DataSession;
  clients: Clients;
  items: readonly Refresh[];
  onRead: () => void;
}): ReactNode {
  const [states, setStates] = useState<ReadonlyMap<string, State>>(new Map());
  const [rolled, setRolled] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState({ text: '', isError: false, count: 0 });
  const tell = useCallback(
    (text: string, isError = false) => setMessage(({ count }) => ({ text, isError, count: count + 1 })),
    [],
  );
  const isDue = ({ id, isRolling }: Refresh) => isRolling || rolled.has(id);
  const due = items.filter(isDue);
  const fixed = items.filter((item) => !isDue(item));
  const stateOf = ({ id }: Refresh): State => states.get(id) ?? 'waiting';
  const mark = useCallback(
    (id: string, state: State) =>
      setStates((old) => (old.get(id) === state ? old : new Map([...old, [id, state]]))),
    [],
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const left = due.filter((item) => !OVER.includes(stateOf(item)));
  const open = due.find(({ id }) => id === chosen) ?? left[0];
  const isSettled = open && ['ready', 'failed', 'unread'].includes(stateOf(open));
  // One at a time: the next one only once this one is there.
  const ahead = isSettled
    ? left.find((item) => item !== open && ['waiting', 'computing'].includes(stateOf(item)))
    : undefined;

  const heading = useRef<HTMLHeadingElement>(null);
  const end = (id: string, state: State, text: string) => {
    mark(id, state);
    setChosen((old) => (old === id ? null : old));
    tell(text);
    // Its buttons are gone, and the next one takes its place.
    keepFocus(heading);
  };

  // Written one at a time, whatever is pressed.
  const busy = useRef(false);
  const set = async (item: Refresh, label: string, setting: Setting, onSet: () => void) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await setIn(clients.api, item.id, label, setting);
      onSet();
    } catch (error) {
      const code = codeOf(error);
      tell(say.notSet(code === 'locked' ? say.openElsewhere : causeOf(code)), true);
    } finally {
      busy.current = false;
    }
  };
  const [every, setEvery] = useState<ReadonlyMap<string, Every>>(new Map());
  const [turn, setTurn] = useState(0);
  const chooseEvery = (item: Refresh, value: Every) =>
    void set(item, everyTexts.everyChanged(value), { path: '/refresh/every', value }, () => {
      setEvery((old) => new Map([...old, [item.id, value]]));
      if (value === null) return end(item.id, 'never', say.set);
      tell(say.set);
      // Another revision: the edition is that of the page as it is now.
      setTurn((count) => count + 1);
    });
  const roll = (item: Refresh) =>
    void set(
      item,
      say.fixed.changed,
      {
        path: '/parameters/period',
        value:
          item.every === 'half-year'
            ? { kind: 'last-months', count: 6 }
            : { kind: 'last-complete', unit: item.every },
      },
      () => {
        setRolled((old) => new Set([...old, item.id]));
        tell(say.fixed.done(nameOf(item)));
        keepFocus(heading);
      },
    );
  const onAhead = useCallback((state: State) => ahead && mark(ahead.id, state), [ahead, mark]);
  const onOpen = useCallback((state: State) => open && mark(open.id, state), [open, mark]);

  return (
    <>
      {/* Always there: a region added with its text may not be announced. */}
      <p role="status">{!message.isError && message.text}</p>
      {message.isError && (
        <Banner key={message.count} tone="error">
          {message.text}
        </Banner>
      )}
      {due.length > 0 && (
        <ul aria-label={say.list} className={styles.list}>
          {due.map((item) => {
            const state = stateOf(item);
            const { lastEdition } = item;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  className={styles.item}
                  aria-current={item === open || undefined}
                  disabled={state === 'frozen' || state === 'never'}
                  onClick={() => setChosen(item.id)}
                >
                  <strong>{nameOf(item)}</strong>
                  <span>{say.states[state]}</span>
                  <span className={styles.note}>
                    {lastEdition ? say.lastFrozen(dateOf(lastEdition.createdAt)) : say.neverFrozen}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <section aria-labelledby="refresh-open" className={styles.open}>
        <h2 id="refresh-open" ref={heading} tabIndex={-1}>
          {open ? nameOf(open) : say.none}
        </h2>
        {open && (
          <>
            <div className={styles.every}>
              <Select
                label={everyTexts.every}
                value={(every.has(open.id) ? every.get(open.id) : open.every) ?? 'never'}
                options={EVERY}
                onChange={(value) => chooseEvery(open, value === 'never' ? null : value)}
              />
            </div>
            <Draft
              key={`${open.id} ${turn}`}
              {...{ data, clients }}
              item={open}
              onState={onOpen}
              onFrozen={(text) => end(open.id, 'frozen', text)}
              onLater={() => end(open.id, 'later', '')}
              onTold={tell}
            />
          </>
        )}
      </section>
      {ahead && <Ahead key={ahead.id} id={ahead.id} {...{ data, clients }} onStatus={onAhead} />}
      {fixed.length > 0 && (
        <section aria-labelledby="refresh-fixed">
          <h2 id="refresh-fixed">{say.fixed.title}</h2>
          <p>{say.fixed.text}</p>
          <ul className={styles.fixed}>
            {fixed.map((item) => (
              <li key={item.id}>
                <Link href={`/e/${item.id}`}>{nameOf(item)}</Link>
                <Button aria-label={say.fixed.rollOne(nameOf(item))} onPress={() => roll(item)}>
                  {say.fixed.roll}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {left.length === 0 && due.length > 0 && <Button onPress={onRead}>{say.retry}</Button>}
    </>
  );
}

type Read = { data: DataSession; items: Refresh[] };
/** What is due, compared with its last edition, and frozen again once the person agrees. */
export default function Refreshes({ session }: { session: Session }): ReactNode {
  const { auth, openData } = session;
  const clients = useMemo((): Clients => {
    const deps = { auth, fetch, tab: crypto.randomUUID() };
    return { api: createApiClient(deps), editions: createEditions(createRequest(deps)) };
  }, [auth]);
  const [read, setRead] = useState<Read | null>(null);
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    const request = createRequest({ auth, fetch, tab: crypto.randomUUID() });
    Promise.all([openData(), readRefreshes(request, stop.signal)]).then(
      ([data, items]) => {
        if (stop.signal.aborted) return;
        learnSkins([...data.settings.skins, ...data.settings.ownSkins]);
        setRead({ data, items });
      },
      (error) => !stop.signal.aborted && setFailure({ error }),
    );
    return () => stop.abort();
  }, [auth, openData, tries]);
  const again = () => {
    setRead(null);
    setFailure(null);
    setTries(tries + 1);
  };
  const problem =
    failure && problemOf(failure.error, say.notListed, <Button onPress={again}>{say.retry}</Button>);
  return (
    <main className={styles.screen}>
      <Link href="/">{say.home}</Link>
      <h1>{say.title}</h1>
      <p>{say.intro}</p>
      {problem && (
        <Banner tone="error" action={problem.action}>
          {problem.text}
        </Banner>
      )}
      {!read && !problem && <p role="status">{texts.loading}</p>}
      {read && <Due key={tries} {...read} clients={clients} onRead={again} />}
    </main>
  );
}
