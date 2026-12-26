import type { Auth } from '@mapstudio/auth';
import { BIN_DAYS } from '@mapstudio/core';
import { Banner, Button, Dialog } from '@mapstudio/ui';
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { keepFocus } from '../focus.ts';
import { codeOf, createRequest } from '../persistence/api.ts';
import { type Binned, createBinClient } from '../persistence/bin.ts';
import styles from '../routes/library.module.css';
import { problemOf } from '../save/cause.tsx';
import { momentOf } from '../save/moment.ts';
import { binTexts as say } from '../texts/bin.ts';
import { libraryTexts } from '../texts/library.ts';
import { texts } from '../texts.ts';
import { nameOf } from './Item.tsx';

// That of the service.
const PAGE = 50;
const DAY_MS = 86_400_000;
const lineOf = (id: string) => `bin-${id}`;

function fateOf({ editions, purgedAt }: Binned, now: Date): string {
  if (purgedAt === null) return say.kept(editions);
  const days = Math.ceil((Date.parse(purgedAt) - now.getTime()) / DAY_MS);
  return days > 0 ? say.days(days) : say.soon;
}

/** What the person deleted, in the third tab of the library. On demand. */
export default function Bin({
  auth,
  now,
  title,
  tell,
  onRestored,
}: {
  auth: Auth;
  now: Date;
  /** Takes the focus when a line goes with its button. */
  title: RefObject<HTMLElement | null>;
  tell: (text: string, tone?: 'info' | 'error', action?: ReactNode) => void;
  onRestored: (id: string) => void;
}): ReactNode {
  const [bin] = useState(() => createBinClient(createRequest({ auth, fetch, tab: crypto.randomUUID() })));
  const [items, setItems] = useState<Binned[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [unread, setUnread] = useState<{ text: string; action: ReactNode; turn: number } | null>(null);
  const [asked, setAsked] = useState<Binned | null>(null);
  // Before the next render as well.
  const busy = useRef(false);
  const reads = useRef(0);

  // The line whose first button takes the focus once it is there.
  const next = useRef<string | null>(null);
  useEffect(() => {
    const button = next.current && document.getElementById(lineOf(next.current))?.querySelector('button');
    if (!button) return;
    next.current = null;
    button.focus();
  });

  const read = useCallback(
    async (before?: string) => {
      const turn = ++reads.current;
      try {
        const page = await bin.list(before);
        // Only the last one asked for counts, in whatever order they come.
        if (turn !== reads.current) return;
        const known = new Set(page.map(({ id }) => id));
        if (before) next.current = page[0]?.id ?? null;
        setItems((old) => (before && old ? [...old.filter(({ id }) => !known.has(id)), ...page] : page));
        setHasMore(page.length >= PAGE);
        setUnread(null);
      } catch (error) {
        if (turn !== reads.current) return;
        const retry = (
          <Button onPress={() => void read(before).then(() => keepFocus(title))}>{libraryTexts.retry}</Button>
        );
        const { text, action } = problemOf(error, say.notLoaded, retry);
        setUnread({ text, action, turn });
      }
    },
    [bin, title],
  );
  useEffect(() => {
    void read();
    return () => {
      reads.current++;
    };
  }, [read]);

  const drop = (id: string) => {
    setItems((old) => old?.filter((item) => item.id !== id) ?? null);
    keepFocus(title);
  };
  /** One at a time: a second press would tell a failure about what was just done. */
  const once = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await work();
    } finally {
      busy.current = false;
    }
  };
  const restore = (item: Binned) =>
    once(async () => {
      const name = nameOf(item);
      try {
        await bin.restore(item.id);
      } catch (error) {
        if (codeOf(error) === 'not-found') {
          tell(say.gone(name), 'error');
          return drop(item.id);
        }
        const again = <Button onPress={() => void restore(item)}>{libraryTexts.retry}</Button>;
        const { text, action } = problemOf(error, (cause) => libraryTexts.notRestored(name, cause), again);
        return tell(text, 'error', action);
      }
      tell(libraryTexts.restored(name));
      onRestored(item.id);
      drop(item.id);
    });
  const erase = (item: Binned) =>
    once(async () => {
      const name = nameOf(item);
      setAsked(null);
      try {
        await bin.deleteForever(item.id, item.editions > 0);
      } catch (error) {
        if (codeOf(error) === 'in-use') {
          tell(say.nowFrozen(name), 'error');
          return read();
        }
        const { text, action } = problemOf(error, (cause) => say.notErased(name, cause));
        return tell(text, 'error', action);
      }
      tell(say.erased(name));
      drop(item.id);
    });

  return (
    <>
      {unread && (
        <Banner key={unread.turn} tone="error" action={unread.action}>
          {unread.text}
        </Banner>
      )}
      {!items && !unread && <p>{texts.loading}</p>}
      {items && <p className={styles.details}>{say.about(BIN_DAYS)}</p>}
      {items?.length === 0 && !hasMore && <p>{say.empty}</p>}
      {items && items.length > 0 && (
        <ul aria-label={say.title} className={styles.list}>
          {items.map((item) => (
            <li key={item.id} id={lineOf(item.id)} className={styles.item}>
              <div>
                <strong>{nameOf(item)}</strong>
                <p className={styles.details}>
                  {[
                    texts.formats[item.format],
                    say.removed(momentOf(item.deletedAt, now)),
                    fateOf(item, now),
                  ].join(', ')}
                </p>
              </div>
              <div className={styles.actions}>
                <Button aria-label={say.restoreOne(nameOf(item))} onPress={() => void restore(item)}>
                  {say.restore}
                </Button>
                <Button aria-label={say.eraseOne(nameOf(item))} onPress={() => setAsked(item)}>
                  {say.erase}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <div>
          <Button onPress={() => void read(items?.at(-1)?.deletedAt)}>{say.more}</Button>
        </div>
      )}
      {asked && (
        <Dialog
          title={say.question(nameOf(asked))}
          isOpen
          onClose={() => setAsked(null)}
          actions={
            <>
              <Button onPress={() => setAsked(null)}>{say.cancel}</Button>
              <Button variant="danger" onPress={() => void erase(asked)}>
                {say.erase}
              </Button>
            </>
          }
        >
          {say.means(asked.editions)}
        </Dialog>
      )}
    </>
  );
}
