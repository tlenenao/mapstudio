import { type DefinitionSummary, type FormatId, formatIdSchema, newDefinition } from '@mapstudio/core';
import { Banner, Button } from '@mapstudio/ui';
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { Examples } from '../examples/Examples.tsx';
import { keepFocus } from '../focus.ts';
import { Item, linkOf, nameOf } from '../library/Item.tsx';
import { addressOf, placeOf, Tabs } from '../library/Tabs.tsx';
import { codeOf, createApiClient, createRequest, mayBeCreated } from '../persistence/api.ts';
import { readRefreshes } from '../persistence/refreshes.ts';
import { problemOf as failureOf } from '../save/cause.tsx';
import { makeOnce } from '../save/making.ts';
import { useNow } from '../save/moment.ts';
import type { Session } from '../session.ts';
import type ShareDialogComponent from '../share/ShareDialog.tsx';
import { binTexts } from '../texts/bin.ts';
import { libraryTexts as say } from '../texts/library.ts';
import { refreshTexts } from '../texts/refresh.ts';
import { texts } from '../texts.ts';
import styles from './library.module.css';

// That of the service, which gives more when several have the date of the last one.
const PAGE = 50;
const TYPING_MS = 250;

// On demand: few people open it.
const Bin = lazy(() =>
  import('../library/Bin.tsx').catch(() => ({
    default: () => <Banner tone="error">{binTexts.noScreen}</Banner>,
  })),
);

type Message = { text: string; tone: 'info' | 'error'; action?: ReactNode };
type Shown = { scope: string; search: string; items: readonly DefinitionSummary[]; hasMore: boolean };

/** With what only a copy may meet: no room for its images. */
function problemOf(error: unknown, textOf: (cause: string) => string, action?: ReactNode) {
  const code = codeOf(error);
  const isFull = code === 'asset-quota' || code === 'asset-count';
  return isFull ? { text: textOf(say.noRoom), action } : failureOf(error, textOf, action);
}

/** Read from the service each time, and kept nowhere else. */
export default function Library({
  session,
}: {
  session: Pick<Session, 'auth' | 'rights' | 'openData' | 'firstSkin'>;
}): ReactNode {
  const { auth, rights, firstSkin } = session;
  const [api] = useState(() => createApiClient({ auth, fetch, tab: crypto.randomUUID() }));
  const [, navigate] = useLocation();
  const { scope, search } = placeOf(useSearch());
  const isBin = scope === 'bin';
  // Read again when something leaves it from here.
  const [binTurn, setBinTurn] = useState(0);
  const isBinNow = useRef(isBin);
  isBinNow.current = isBin;
  const [shown, setShown] = useState<Shown | null>(null);
  // For what ends after another reading.
  const shownNow = useRef(shown);
  shownNow.current = shown;
  // Those of the bin, out of the list at once. They keep their place in it, for who changes their mind.
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState<Message & { count: number }>({ text: '', tone: 'info', count: 0 });
  // Apart from `message`: a reading says nothing about the actions, nor they about it.
  const [unread, setUnread] = useState<(Omit<Message, 'tone'> & { turn: number }) | null>(null);
  // Null: nothing to refresh, or not known. It says nothing of a failure: the screen does, once it is open.
  const [due, setDue] = useState<number | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    readRefreshes(createRequest({ auth, fetch, tab: crypto.randomUUID() }), stop.signal).then(
      (items) =>
        !stop.signal.aborted && items.length > 0 && setDue(items.filter(({ isRolling }) => isRolling).length),
      () => {},
    );
    return () => stop.abort();
  }, [auth]);
  const [format, setFormat] = useState<FormatId>('a4-portrait');
  const now = useNow();
  const title = useRef<HTMLHeadingElement>(null);
  // Before the next render as well: a second press would create a second infographic.
  const busy = useRef(false);
  const isShown = useRef(true);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);
  const tell = (text: string, tone: Message['tone'] = 'info', action?: ReactNode) =>
    setMessage(({ count }) => ({ text, tone, action, count: count + 1 }));

  // The line that takes the focus once it is there.
  const next = useRef<string | null>(null);
  useEffect(() => {
    const link = next.current && document.getElementById(linkOf(next.current));
    if (!link) return;
    next.current = null;
    link.focus();
  });

  const reads = useRef(0);
  const reading = useRef<AbortController | null>(null);
  const read = useCallback(
    async (before?: string) => {
      const turn = ++reads.current;
      if (scope === 'bin') return;
      reading.current?.abort();
      reading.current = new AbortController();
      try {
        const query = { scope, search: search.trim(), ...(before ? { before } : {}) };
        const items = await api.list(query, reading.current.signal);
        // Only the last one asked for counts, in whatever order they come.
        if (turn !== reads.current) return;
        const known = new Set(items.map(({ id }) => id));
        if (before) next.current = items[0]?.id ?? null;
        setShown((old) => ({
          ...{ scope, search, hasMore: items.length >= PAGE },
          items: before && old ? [...old.items.filter(({ id }) => !known.has(id)), ...items] : items,
        }));
        setUnread(null);
      } catch (error) {
        if (turn !== reads.current) return;
        const retry = (
          <Button onPress={() => void read(before).then(() => keepFocus(title))}>{say.retry}</Button>
        );
        setUnread({ ...problemOf(error, say.notLoaded, retry), turn });
      }
    },
    [api, scope, search],
  );
  useEffect(() => {
    void read();
    return () => reading.current?.abort();
  }, [read]);

  const [typed, setTyped] = useState(search);
  const asked = useRef(search);
  // Another address than the one asked for here: the person went back.
  useEffect(() => {
    if (search === asked.current) return;
    asked.current = search;
    setTyped(search);
  }, [search]);
  useEffect(() => {
    if (typed === asked.current) return;
    const timer = setTimeout(() => {
      asked.current = typed;
      navigate(addressOf({ scope, search: typed }), { replace: true });
    }, TYPING_MS);
    return () => clearTimeout(timer);
  }, [typed, scope, navigate]);

  /** One at a time. `make` gives the identifier of the new infographic, which is opened. */
  const open = (working: string, make: () => Promise<string>, notMade: (cause: string) => string) =>
    makeOnce(
      busy,
      () => {
        tell(working);
        return make();
      },
      (id) => isShown.current && navigate(`/e/${id}`),
      async (error) => {
        if (!mayBeCreated(error)) {
          const { text, action } = problemOf(error, notMade);
          return tell(text, 'error', action);
        }
        tell(say.perhapsCreated, 'error');
        // What the person is asked to look at.
        await read();
      },
    );
  const create = () =>
    open(
      say.creating,
      async () => {
        const definition = newDefinition('page-1', format);
        definition.parameters.theme = firstSkin;
        return (await api.create(definition, null)).id;
      },
      say.notCreated,
    );

  const mark = (id: string, isRemoved: boolean) =>
    setRemoved((old) => new Set([...[...old].filter((other) => other !== id), ...(isRemoved ? [id] : [])]));
  const restore = async (item: DefinitionSummary) => {
    const { id } = item;
    try {
      await api.restore(id);
    } catch (error) {
      const again = <Button onPress={() => void restore(item)}>{say.retry}</Button>;
      const { text, action } = problemOf(error, (cause) => say.notRestored(nameOf(item), cause), again);
      return tell(text, 'error', action);
    }
    tell(say.restored(nameOf(item)));
    mark(id, false);
    if (isBinNow.current) {
      setBinTurn((turn) => turn + 1);
      // The button that asked for it is gone.
      return keepFocus(title);
    }
    next.current = id;
    // Read meanwhile without it.
    if (!shownNow.current?.items.some((other) => other.id === id)) await read();
  };
  const remove = async (item: DefinitionSummary) => {
    const { id } = item;
    mark(id, true);
    // Its button is gone with it.
    keepFocus(title);
    try {
      await api.remove(id).catch((error) => {
        // Removed elsewhere, or by a first try whose answer was lost.
        if (codeOf(error) !== 'not-found') throw error;
      });
      tell(say.removed(nameOf(item)), 'info', <Button onPress={() => void restore(item)}>{say.undo}</Button>);
    } catch (error) {
      mark(id, false);
      const again = <Button onPress={() => void remove(item)}>{say.retry}</Button>;
      const { text, action } = problemOf(error, (cause) => say.notRemoved(nameOf(item), cause), again);
      tell(text, 'error', action);
    }
  };
  // On demand, with the client of the Portal.
  const [sharing, setSharing] = useState<{ Dialog: typeof ShareDialogComponent; item: DefinitionSummary }>();
  const share = async (item: DefinitionSummary) => {
    if (busy.current) return;
    busy.current = true;
    tell(say.opening);
    try {
      const { default: Dialog } = await import('../share/ShareDialog.tsx');
      if (!isShown.current) return;
      tell('');
      setSharing({ Dialog, item });
    } catch {
      tell(say.notShared, 'error');
    } finally {
      busy.current = false;
    }
  };
  const mention = (id: string, shared: boolean) =>
    setShown(
      (old) => old && { ...old, items: old.items.map((one) => (one.id === id ? { ...one, shared } : one)) },
    );
  // Of the other tab: neither its lines nor its silence belong here.
  const current = shown?.scope === scope ? shown : null;
  const items = current?.items.filter(({ id }) => !removed.has(id));
  const { text, tone, action, count } = message;
  return (
    <main className={styles.library}>
      <h1 ref={title} tabIndex={-1} className={styles.title}>
        {say.title}
      </h1>
      {/* Always mounted: a region added with its text may not be announced. */}
      <div className={text && tone === 'info' ? '' : styles.hidden}>
        <Banner tone="info" action={tone === 'info' && action}>
          <span key={count}>{tone === 'info' && text}</span>
        </Banner>
      </div>
      {tone === 'error' && (
        <Banner key={count} tone="error" action={action}>
          {text}
        </Banner>
      )}
      <div className={styles.create}>
        <Button variant="primary" data-tour="create" onPress={() => navigate('/new')}>
          {say.create}
        </Button>
        {/* Native: the one of `ui` weighs a third of what this screen may load. */}
        <label className={styles.field}>
          {say.format}
          <select value={format} onChange={(event) => setFormat(event.target.value as FormatId)}>
            {formatIdSchema.options.map((value) => (
              <option key={value} value={value}>
                {texts.formats[value]}
              </option>
            ))}
          </select>
        </label>
        <Button onPress={() => void create()}>{say.blank}</Button>
        {due !== null && <Link href="/refresh">{refreshTexts.link(due)}</Link>}
        {rights.length > 0 && <Link href="/admin">{say.manage}</Link>}
        <Examples api={api} open={open} />
      </div>
      <Tabs scope={scope} search={search} />
      {isBin ? (
        <Suspense fallback={<p>{texts.loading}</p>}>
          <Bin
            key={binTurn}
            auth={auth}
            now={now}
            title={title}
            tell={tell}
            onRestored={(id) => mark(id, false)}
          />
        </Suspense>
      ) : (
        <>
          <label className={styles.field}>
            {say.search}
            <input
              type="search"
              value={typed}
              maxLength={200}
              onChange={(event) => setTyped(event.target.value)}
            />
          </label>
          {unread && (
            <Banner key={`read-${unread.turn}`} tone="error" action={unread.action}>
              {unread.text}
            </Banner>
          )}
          <p role="status" className={styles.found}>
            {items && current?.search.trim() && say.found(items.length, current.hasMore)}
          </p>
          {!items && !unread && <p>{texts.loading}</p>}
          {items?.length === 0 && !current?.hasMore && !current?.search.trim() && (
            <p>{scope === 'mine' ? say.empty : say.emptyShared}</p>
          )}
          {items && items.length > 0 && (
            <ul aria-label={say[scope]} className={styles.list}>
              {items.map((item) => (
                <Item
                  key={item.id}
                  item={item}
                  now={now}
                  onShare={() => void share(item)}
                  onCopy={() => void open(say.copying, () => api.copy(item.id), say.notCopied)}
                  onRemove={() => void remove(item)}
                />
              ))}
            </ul>
          )}
          {current?.hasMore && (
            <div>
              <Button onPress={() => void read(current.items.at(-1)?.updatedAt)}>{say.more}</Button>
            </div>
          )}
        </>
      )}
      {sharing && (
        <sharing.Dialog
          session={session}
          id={sharing.item.id}
          name={nameOf(sharing.item)}
          onChanged={(isShared) => mention(sharing.item.id, isShared)}
          onClose={() => setSharing(undefined)}
        />
      )}
    </main>
  );
}
