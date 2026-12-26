import { isMissing, SERIES_DAYS, type Series, type SeriesItem } from '@mapstudio/core';
import { Banner, Button, type Card, CardGrid } from '@mapstudio/ui';
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { keepFocus } from '../focus.ts';
import type LaunchDialog from '../jobs/Launch.tsx';
import { isOver, jobNews, useJob } from '../jobs/useJob.ts';
import { codeOf, createRequest } from '../persistence/api.ts';
import { createJobsClient } from '../persistence/jobs.ts';
import { createSeriesClient, type SeriesClient } from '../persistence/series.ts';
import { SignOut } from '../SignOut.tsx';
import { problemOf } from '../save/cause.tsx';
import { dateOf } from '../save/moment.ts';
import type { Session } from '../session.ts';
import { seriesTexts } from '../texts/series.ts';
import { texts } from '../texts.ts';
import { toldOf, whyStopped } from './advice.ts';
import type ExportDialog from './ExportAll.tsx';
import { markSeen, readSeen } from './seen.ts';
import styles from './series.module.css';

const say = seriesTexts.board;
const stateOf = ({ state, definition }: SeriesItem) =>
  (state === 'ready' || state === 'review') && !definition ? say.gone : say.states[state];

function Thumbnail({
  client,
  series,
  item,
}: {
  client: SeriesClient;
  series: string;
  item: SeriesItem;
}): ReactNode {
  const { n, hasThumbnail } = item;
  const [url, setUrl] = useState<string | null>(null);
  const [isUnread, setIsUnread] = useState(false);
  useEffect(() => {
    if (!hasThumbnail) return;
    const stop = new AbortController();
    let made: string | null = null;
    client.thumbnail(series, n, stop.signal).then(
      (picture) => {
        if (stop.signal.aborted) return;
        made = URL.createObjectURL(picture);
        setUrl(made);
      },
      // Its name and its state are there without it.
      () => !stop.signal.aborted && setIsUnread(true),
    );
    return () => {
      stop.abort();
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
      setIsUnread(false);
    };
  }, [client, series, n, hasThumbnail]);
  if (!url) {
    const why = isUnread ? say.pictureUnread : say.pictureComing;
    return <div className={styles.blank}>{hasThumbnail ? why : say.noPicture}</div>;
  }
  return <img className={styles.picture} src={url} alt={say.named(item.name, stateOf(item))} />;
}

type OneProps = {
  client: SeriesClient;
  series: string;
  item: SeriesItem;
  isSeen: boolean;
  /** No job runs, and this service makes some. */
  mayRetry: boolean;
  onOpen: (definition: string) => void;
  onRetry: (n: number) => void;
};
/** Drawn again only when one of these changes: there are thirty of them, and the board changes at each page. */
const One = memo(function One({
  client,
  series,
  item,
  isSeen,
  mayRetry,
  onOpen,
  onRetry,
}: OneProps): ReactNode {
  const { n, name, state, definition } = item;
  return (
    <>
      <Thumbnail key={definition} client={client} series={series} item={item} />
      <strong>{name}</strong>
      <span className={styles[state]}>{stateOf(item)}</span>
      {definition && item.isChanged && <span className={styles.seen}>{say.changed}</span>}
      {definition && isSeen && <span className={styles.seen}>{say.seen}</span>}
      {toldOf(item).map((told) => (
        <span key={told} className={styles.told}>
          {told}
        </span>
      ))}
      {definition && (
        <Button aria-label={say.openOne(name)} onPress={() => onOpen(definition)}>
          {say.open}
        </Button>
      )}
      {mayRetry && !definition && (isMissing(item) || state !== 'failed') && (
        <Button aria-label={say.retryOne(name)} onPress={() => onRetry(n)}>
          {say.retry}
        </Button>
      )}
    </>
  );
});
/** Those of `read` that say the same as before stay the same objects. */
function kept(before: Series | null, read: Series): Series {
  const known = new Map(before?.items.map((item) => [JSON.stringify(item), item]));
  return { ...read, items: read.items.map((item) => known.get(JSON.stringify(item)) ?? item) };
}

const NONE: readonly SeriesItem[] = [];
const loadLaunch = () => import('../jobs/Launch.tsx');
const loadExport = () => import('./ExportAll.tsx');
/** Loaded before it is asked for, once it may be. A failure is told when it is asked for. */
const useEarly = (load: () => Promise<unknown>, isLikely: boolean) =>
  useEffect(() => {
    if (isLikely) load().catch(() => {});
  }, [load, isLikely]);

/** The pages of a series, as they come: what each one is worth, those to look at, and their export together. */
export default function Board({ id, session }: { id: string; session: Session }): ReactNode {
  const { auth, jobs: hasJobs } = session;
  const [{ client, jobs }] = useState(() => {
    const request = createRequest({ auth, fetch, tab: crypto.randomUUID() });
    return { client: createSeriesClient(request), jobs: createJobsClient(request) };
  });
  const [, navigate] = useLocation();
  const [series, setSeries] = useState<Series | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [turn, setTurn] = useState(0);
  const again = useCallback(() => setTurn((count) => count + 1), []);
  const [isReview, setIsReview] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [seen, setSeen] = useState(() => readSeen(id));
  const [retried, setRetried] = useState<number | 'all' | null>(null);
  const [ExportAll, setExportAll] = useState<typeof ExportDialog | null>(null);
  const [Launch, setLaunch] = useState<typeof LaunchDialog | null>(null);
  const [isOpening, setIsOpening] = useState(false);
  const opening = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  const asker = useRef<Element>(null);
  const [message, setMessage] = useState('');

  // The job that fills it, whichever it is: its own, or that of a page made again.
  const [jobId, setJobId] = useState<string | null>(null);
  const [asks, setAsks] = useState(0);
  useEffect(() => {
    const look = () => setAsks((count) => count + 1);
    jobNews.addEventListener('change', look);
    return () => jobNews.removeEventListener('change', look);
  }, []);
  // `asks` looks again.
  useEffect(() => {
    if (!hasJobs) return;
    const stop = new AbortController();
    jobs.active(stop.signal).then(
      (job) => {
        if (!stop.signal.aborted && job?.series === id) setJobId(job.id);
      },
      () => {},
    );
    return () => stop.abort();
  }, [jobs, id, hasJobs, asks]);
  const { job } = useJob(jobs, jobId);
  const isRunning = job !== null && !isOver(job);
  const moment = job ? `${job.id} ${job.state} ${job.done}` : '';

  // `moment`, `turn`: a page was made since.
  useEffect(() => {
    let isLast = true;
    client.read(id).then(
      (read) => {
        if (!isLast) return;
        setSeries((before) => kept(before, read));
        // One that is gone is not chosen any more, even if it is made again.
        const gone = read.items.filter(({ definition }) => !definition).map(({ n }) => `${n}`);
        setChosen((all) => (gone.some((n) => all.has(n)) ? all.difference(new Set(gone)) : all));
        setFailure(null);
      },
      (error) => isLast && setFailure(error),
    );
    return () => {
      isLast = false;
    };
  }, [client, id, moment, turn]);

  const open = useCallback(
    (definition: string) => {
      markSeen(id, definition);
      // The person may be back before the editor has replaced this page.
      setSeen(readSeen(id));
      navigate(`/e/${definition}`);
    },
    [id, navigate],
  );
  /** Told at once: what it opens may still have to come. Its button stays on, to keep the focus: a second press is nothing. */
  const show = useCallback((load: Promise<() => void>) => {
    if (opening.current) return;
    opening.current = true;
    asker.current = document.activeElement;
    setMessage('');
    setIsOpening(true);
    load
      .then(
        (shown) => shown(),
        () => setMessage(say.notLoaded),
      )
      .finally(() => {
        opening.current = false;
        setIsOpening(false);
      });
  }, []);
  const askRetry = useCallback(
    (which: number | 'all') =>
      show(
        loadLaunch().then((loaded) => () => {
          setLaunch(() => loaded.default);
          setRetried(which);
        }),
      ),
    [show],
  );
  const openExport = () => show(loadExport().then((loaded) => () => setExportAll(() => loaded.default)));
  const retry = useMemo(
    () => (retried === null ? null : () => client.retry(id, retried)),
    [client, id, retried],
  );
  const started = useCallback((job: string) => {
    setJobId(job);
    setRetried(null);
    // Its button goes away as soon as the job is read: the keyboard goes on from its card, or from the title.
    const from = asker.current;
    keepFocus({ current: from?.closest<HTMLElement>('[role=row]') ?? title.current }, from);
  }, []);
  const closeRetry = useCallback(() => {
    setRetried(null);
    again();
  }, [again]);

  const mayRetry = hasJobs && !isRunning;
  const items = series?.items ?? NONE;
  const review = useMemo(
    () => items.filter(({ state, definition }) => state === 'review' && definition),
    [items],
  );
  const shown = isReview ? review : items;
  const cardOf = useMemo(() => {
    const made = new WeakMap<SeriesItem, Card>();
    return (item: SeriesItem): Card => {
      const known = made.get(item);
      if (known) return known;
      const { n, name, definition } = item;
      const isSeen = definition !== null && seen.has(definition);
      const card = {
        ...{ id: `${n}`, label: say.named(name, stateOf(item)), isChoosable: definition !== null },
        content: <One {...{ client, item, isSeen, mayRetry }} series={id} onOpen={open} onRetry={askRetry} />,
      };
      made.set(item, card);
      return card;
    };
  }, [client, id, seen, mayRetry, open, askRetry]);
  const cards = useMemo(() => shown.map(cardOf), [shown, cardOf]);
  const openCard = useCallback(
    (n: string) => {
      const definition = items.find((item) => `${item.n}` === n)?.definition;
      if (definition) open(definition);
    },
    [items, open],
  );
  const picked = items.filter(({ n, definition }) => definition && chosen.has(`${n}`));
  const missing = items.filter((item) => !item.definition && isMissing(item));
  useEarly(loadExport, picked.length > 0);
  useEarly(loadLaunch, mayRetry && items.some(({ definition }) => !definition));

  const problem = failure
    ? problemOf(failure, say.notRead, <Button onPress={again}>{say.again}</Button>)
    : null;
  if (!series)
    return (
      <main className={styles.board}>
        <h1>{seriesTexts.board.grid}</h1>
        <Link href="/">{say.home}</Link>
        {codeOf(failure) === 'not-found' ? (
          <p role="alert">{say.notFound}</p>
        ) : problem ? (
          <Banner tone="error" action={problem.action}>
            {problem.text}
          </Banner>
        ) : (
          <p role="status">{texts.loading}</p>
        )}
      </main>
    );

  const hidden = picked.filter((item) => !shown.includes(item)).length;
  const stopped = whyStopped(items);
  return (
    <main className={styles.board}>
      <header className={styles.header}>
        <h1 ref={title} tabIndex={-1}>
          {series.title.trim() || say.untitled}
        </h1>
        <SignOut auth={auth} />
      </header>
      <Link href="/">{say.home}</Link>
      <p>{say.about(dateOf(series.createdAt), SERIES_DAYS)}</p>
      <p role="status">{say.made(items.filter(({ definition }) => definition).length, items.length)}</p>
      {problem && (
        <Banner tone="error" action={problem.action}>
          {problem.text}
        </Banner>
      )}
      <div className={styles.tools}>
        <label>
          <input type="checkbox" checked={isReview} onChange={({ target }) => setIsReview(target.checked)} />
          {say.review(review.length)}
        </label>
        <Button
          onPress={() =>
            setChosen(chosen.union(new Set(shown.flatMap((one) => (one.definition ? [`${one.n}`] : [])))))
          }
        >
          {say.all}
        </Button>
        <Button onPress={() => setChosen(new Set())}>{say.none}</Button>
        <Button variant="primary" isDisabled={picked.length === 0} onPress={openExport}>
          {hidden > 0 ? say.exportHidden(hidden) : say.export}
        </Button>
        <span role="status">{isOpening ? say.opening : say.chosen(picked.length)}</span>
        {mayRetry && missing.length > 1 && (
          <Button onPress={() => askRetry('all')}>{say.retryAll(missing.length)}</Button>
        )}
      </div>
      {stopped && !isRunning && <Banner tone="warning">{stopped}</Banner>}
      {message && <Banner tone="error">{message}</Banner>}
      <p className={styles.help}>
        {say.keys} {say.maps}
      </p>
      {shown.length === 0 ? (
        <p>{say.noneToReview}</p>
      ) : (
        <CardGrid label={say.grid} items={cards} chosen={chosen} onChoose={setChosen} onOpen={openCard} />
      )}
      {Launch && retry && <Launch client={jobs} create={retry} onStarted={started} onClose={closeRetry} />}
      {ExportAll && (
        <ExportAll
          {...{ session, client, series, items: picked }}
          // Not to be made, nor counted, a second time.
          onDone={(n) => setChosen((all) => all.difference(new Set([`${n}`])))}
          onClose={() => {
            setExportAll(null);
            // All of them exported: the button is off.
            keepFocus(title);
            again();
          }}
        />
      )}
    </main>
  );
}
