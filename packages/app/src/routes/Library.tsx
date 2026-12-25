import { type DefinitionSummary, type FormatId, formatIdSchema, newDefinition } from '@mapstudio/core';
import { Banner, Button, Dialog } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { keepFocus } from '../focus.ts';
import { codeOf, createApiClient, mayBeCreated } from '../persistence/api.ts';
import { causeOf } from '../save/cause.ts';
import { momentOf, useNow } from '../save/moment.ts';
import type { Session } from '../session.ts';
import { texts } from '../texts.ts';
import styles from './library.module.css';

const say = texts.library;
// That of the service, which gives more when several have the date of the last one.
const PAGE = 50;
// In words: the skins themselves would weigh here.
const FIRST_SKIN = 'editorial@1';

type Message = { text: string; tone: 'info' | 'error'; action?: ReactNode };

const nameOf = ({ title }: DefinitionSummary) => title.trim() || say.untitled;
function problemOf(error: unknown, textOf: (cause: string) => string, action?: ReactNode) {
  const code = codeOf(error);
  if (code !== 'unauthenticated') return { text: textOf(causeOf(code)), action };
  // Nothing to lose here: loading the page again leads to the sign-in.
  const signIn = <Button onPress={() => location.reload()}>{texts.session.signIn}</Button>;
  return { text: texts.session.failures['session-lost'], action: signIn };
}

/** Read from the service each time, and kept nowhere else. */
export default function Library({
  session: { auth, rights },
}: {
  session: Pick<Session, 'auth' | 'rights'>;
}): ReactNode {
  const [api] = useState(() => createApiClient({ auth, fetch, tab: crypto.randomUUID() }));
  const [, navigate] = useLocation();
  // The link says what the person finds there.
  const [indicators, policies] = [rights.includes('indicators'), rights.includes('settings')];
  const managed = indicators && policies ? 'all' : indicators ? 'indicators' : policies && 'policies';
  const [items, setItems] = useState<readonly DefinitionSummary[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [message, setMessage] = useState<Message & { count: number }>({ text: '', tone: 'info', count: 0 });
  // Apart from `message`: a reading says nothing about the actions, nor they about it.
  const [unread, setUnread] = useState<(Omit<Message, 'tone'> & { turn: number }) | null>(null);
  const [format, setFormat] = useState<FormatId>('a4-portrait');
  const [removing, setRemoving] = useState<DefinitionSummary | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const now = useNow();
  const title = useRef<HTMLHeadingElement>(null);
  // Before the next render as well: a second press would create a second infographic.
  const busy = useRef(false);
  // Apart: a creation that takes a minute does not hold the dialog.
  const removal = useRef(false);
  const isShown = useRef(true);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);
  const tell = (text: string, tone: Message['tone'] = 'info', action?: ReactNode) =>
    setMessage(({ count }) => ({ text, tone, action, count: count + 1 }));

  const reads = useRef(0);
  // A list asked for before a removal still has it.
  const removed = useRef(new Set<string>());
  const read = useCallback(
    async (before?: string) => {
      const turn = ++reads.current;
      try {
        const next = await api.list(before);
        // Only the last one asked for counts, in whatever order they come.
        if (turn !== reads.current) return;
        setHasMore(next.length >= PAGE);
        setItems((shown) => {
          const known = new Set([...next.map(({ id }) => id), ...removed.current]);
          const added = next.filter(({ id }) => !removed.current.has(id));
          return before && shown ? [...shown.filter(({ id }) => !known.has(id)), ...added] : added;
        });
        setUnread(null);
      } catch (error) {
        if (turn !== reads.current) return;
        const retry = (
          <Button onPress={() => void read(before).then(() => keepFocus(title))}>{say.retry}</Button>
        );
        setUnread({ ...problemOf(error, say.notLoaded, retry), turn });
      }
    },
    [api],
  );
  useEffect(() => void read(), [read]);

  /** One at a time. */
  const act = async (action: () => Promise<void>, lock = busy) => {
    if (lock.current) return;
    lock.current = true;
    await action().finally(() => {
      lock.current = false;
    });
  };
  const fail = (error: unknown, textOf: (cause: string) => string) => {
    const { text, action } = problemOf(error, textOf);
    tell(text, 'error', action);
  };
  const create = () =>
    act(async () => {
      tell(say.creating);
      const definition = newDefinition('page-1', format);
      definition.parameters.theme = FIRST_SKIN;
      try {
        const { id } = await api.create(definition, null);
        if (isShown.current) navigate(`/e/${id}`);
      } catch (error) {
        if (!mayBeCreated(error)) return fail(error, say.notCreated);
        tell(say.perhapsCreated, 'error');
        // What the person is asked to look at.
        await read();
      }
    });
  const remove = (item: DefinitionSummary) =>
    act(async () => {
      const { id } = item;
      setIsRemoving(true);
      try {
        await api.remove(id).catch((error) => {
          // Removed elsewhere, or by a first try whose answer was lost.
          if (codeOf(error) !== 'not-found') throw error;
        });
        removed.current.add(id);
        setItems((shown) => shown?.filter((item) => item.id !== id) ?? null);
        tell(say.removed(nameOf(item)));
      } catch (error) {
        fail(error, say.notRemoved);
      }
      setIsRemoving(false);
      setRemoving(null);
      // Its button is gone with it.
      keepFocus(title);
    }, removal);

  const cancel = () => {
    if (!removal.current) setRemoving(null);
  };
  const { text, tone, action, count } = message;
  return (
    <main className={styles.library}>
      <h1 ref={title} tabIndex={-1} className={styles.title}>
        {say.title}
      </h1>
      <div className={styles.create}>
        {/* Native: the one of `ui` weighs a third of what this screen may load. */}
        <label className={styles.format}>
          {say.format}
          <select value={format} onChange={(event) => setFormat(event.target.value as FormatId)}>
            {formatIdSchema.options.map((value) => (
              <option key={value} value={value}>
                {say.formats[value]}
              </option>
            ))}
          </select>
        </label>
        <Button variant="primary" onPress={() => void create()}>
          {say.create}
        </Button>
        {managed && <Link href="/admin">{say.manage[managed]}</Link>}
      </div>
      {/* Always mounted: a region added with its text may not be announced. */}
      <div className={text && tone === 'info' ? '' : styles.hidden}>
        <Banner tone="info">
          <span key={count}>{tone === 'info' && text}</span>
        </Banner>
      </div>
      {tone === 'error' && (
        <Banner key={count} tone="error" action={action}>
          {text}
        </Banner>
      )}
      {unread && (
        <Banner key={`read-${unread.turn}`} tone="error" action={unread.action}>
          {unread.text}
        </Banner>
      )}
      {items === null && !unread && <p>{texts.loading}</p>}
      {items?.length === 0 && !hasMore && <p>{say.empty}</p>}
      {items && items.length > 0 && (
        <ul aria-label={say.list} className={styles.list}>
          {items.map((item) => (
            <li key={item.id} className={styles.item}>
              <div>
                <Link href={`/e/${item.id}`} className={styles.link}>
                  {nameOf(item)}
                </Link>
                <p className={styles.details}>
                  {say.formats[item.format]}, {say.changed(momentOf(item.updatedAt, now))}
                </p>
              </div>
              <Button aria-label={say.removeOne(nameOf(item))} onPress={() => setRemoving(item)}>
                {say.remove}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <div>
          <Button onPress={() => void act(() => read(items?.at(-1)?.updatedAt))}>{say.more}</Button>
        </div>
      )}
      <Dialog
        title={say.removeTitle}
        isOpen={removing !== null}
        onClose={cancel}
        actions={
          <>
            <Button onPress={cancel}>{say.cancel}</Button>
            <Button variant="danger" onPress={() => removing && void remove(removing)}>
              {say.remove}
            </Button>
          </>
        }
      >
        {removing && say.removeText(nameOf(removing))}
        <p role="status">{isRemoving ? say.removing : ''}</p>
      </Dialog>
    </main>
  );
}
