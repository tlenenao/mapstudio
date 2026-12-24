import { type DefinitionSummary, type FormatId, formatIdSchema, newDefinition } from '@mapstudio/core';
import { Banner, Button, Dialog } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { ApiFailure, createApiClient, mayBeCreated } from '../persistence/api.ts';
import { momentOf } from '../save/moment.ts';
import type { Session } from '../session.ts';
import { texts } from '../texts.ts';
import styles from './library.module.css';

const say = texts.library;
// That of the service, which gives more when several have the date of the last one.
const PAGE = 50;

type Message = { text: string; tone: 'info' | 'error'; action?: ReactNode };

/** Read from the service each time, and kept nowhere else. */
export default function Library({ session: { auth } }: { session: Pick<Session, 'auth'> }): ReactNode {
  const [api] = useState(() => createApiClient({ auth, fetch, tab: crypto.randomUUID() }));
  const [, navigate] = useLocation();
  const [items, setItems] = useState<readonly DefinitionSummary[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [message, setMessage] = useState<Message & { count: number }>({ text: '', tone: 'info', count: 0 });
  const [format, setFormat] = useState<FormatId>('a4-portrait');
  const [removing, setRemoving] = useState<DefinitionSummary | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  // Before the next render as well: a second press would create a second infographic.
  const busy = useRef(false);
  const tell = useCallback((next: Message) => setMessage(({ count }) => ({ ...next, count: count + 1 })), []);

  const fail = useCallback(
    (error: unknown, next: Omit<Message, 'tone'>) => {
      const isLost = error instanceof ApiFailure && error.code === 'unauthenticated';
      // Nothing to lose here: loading the page again leads to the sign-in.
      const action = <Button onPress={() => location.reload()}>{texts.session.signIn}</Button>;
      const lost = { text: texts.session.failures['session-lost'], action };
      tell({ ...(isLost ? lost : next), tone: 'error' });
    },
    [tell],
  );

  const load = useCallback(
    async (before?: string) => {
      const next = await api.list(before);
      setHasMore(next.length >= PAGE);
      setItems((shown) => {
        const known = new Set(next.map(({ id }) => id));
        return before && shown ? [...shown.filter(({ id }) => !known.has(id)), ...next] : next;
      });
    },
    [api],
  );
  const read = useCallback(
    async (before?: string) => {
      try {
        await load(before);
        tell({ text: '', tone: 'info' });
      } catch (error) {
        const action = <Button onPress={() => void read(before)}>{say.retry}</Button>;
        fail(error, { text: say.notLoaded, action });
      }
    },
    [load, tell, fail],
  );
  useEffect(() => void read(), [read]);

  /** One at a time. */
  const act = async (action: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    await action().finally(() => {
      busy.current = false;
    });
  };
  const create = () =>
    act(async () => {
      tell({ text: say.creating, tone: 'info' });
      try {
        const { id } = await api.create(newDefinition('page-1', format), null);
        navigate(`/e/${id}`);
      } catch (error) {
        if (!mayBeCreated(error)) return fail(error, { text: say.notCreated });
        // What the person is asked to look at.
        await load().catch(() => {});
        tell({ text: say.perhapsCreated, tone: 'error' });
      }
    });
  const remove = ({ id, title: name }: DefinitionSummary) =>
    act(async () => {
      try {
        await api.remove(id).catch((error) => {
          // Removed elsewhere, or by a first try whose answer was lost.
          if (!(error instanceof ApiFailure && error.code === 'not-found')) throw error;
        });
        setItems((shown) => shown?.filter((item) => item.id !== id) ?? null);
        tell({ text: say.removed(name), tone: 'info' });
      } catch (error) {
        fail(error, { text: say.notRemoved });
      }
      setRemoving(null);
      // Its button is gone with it.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (document.activeElement === document.body) title.current?.focus();
        }),
      );
    });

  const now = new Date();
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
      {items === null && tone !== 'error' && <p>{texts.loading}</p>}
      {items?.length === 0 && <p>{say.empty}</p>}
      {items && items.length > 0 && (
        <ul aria-label={say.list} className={styles.list}>
          {items.map((item) => (
            <li key={item.id} className={styles.item}>
              <div>
                <Link href={`/e/${item.id}`} className={styles.link}>
                  {item.title}
                </Link>
                <p className={styles.details}>
                  {say.formats[item.format]}, {say.changed(momentOf(item.updatedAt, now))}
                </p>
              </div>
              <Button aria-label={say.removeOne(item.title)} onPress={() => setRemoving(item)}>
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
        onClose={() => {
          if (!busy.current) setRemoving(null);
        }}
        actions={
          <>
            <Button onPress={() => setRemoving(null)}>{say.cancel}</Button>
            <Button variant="danger" onPress={() => removing && void remove(removing)}>
              {say.remove}
            </Button>
          </>
        }
      >
        {removing && say.removeText(removing.title)}
      </Dialog>
    </main>
  );
}
