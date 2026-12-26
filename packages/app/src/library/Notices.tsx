import type { Auth } from '@mapstudio/auth';
import type { NoticeList } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'wouter';
import { download, fileNameOf } from '../export/file.ts';
import { jobNews } from '../jobs/useJob.ts';
import { codeOf, createRequest } from '../persistence/api.ts';
import { createJobsClient } from '../persistence/jobs.ts';
import { problemOf } from '../save/cause.tsx';
import { momentOf, useNow } from '../save/moment.ts';
import { jobTexts } from '../texts/jobs.ts';
import { noticeTexts as say } from '../texts/notices.ts';
import styles from './notices.module.css';

const EVERY_MS = 60_000;
type Notice = NoticeList['items'][number];

function textOf({ kind, detail, result }: Notice): string {
  if (kind === 'job-done') {
    if (!result) return say.doneAndGone;
    if (result.series) return say.doneSeries(result.title);
    return result.file ? say.done(result.title) : say.doneWithoutFile(result.title);
  }
  if (kind === 'job-failed') {
    const { failures } = jobTexts;
    const code = String(detail.failure);
    // Perhaps written by another version of the service.
    const cause = Object.hasOwn(failures, code) ? failures[code as keyof typeof failures] : say.unknownCause;
    return say.failed(result?.title ?? null, cause);
  }
  if (kind === 'transferred-to-you') return say.transferred(Number(detail.definitions) || 0);
  if (kind === 'transferred-from-you') return say.given(String(detail.to));
  return say.unknown;
}

/** What happened while the person looked elsewhere: a button, and the list that it opens. */
export default function Notices({ auth }: { auth: Auth }): ReactNode {
  const [client] = useState(() => createJobsClient(createRequest({ auth, fetch, tab: crypto.randomUUID() })));
  const [items, setItems] = useState<Notice[] | null>(null);
  const [problem, setProblem] = useState<{ text: string; action?: ReactNode } | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // Read as soon as it is seen, and still marked as new until the list is closed.
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [saved, setSaved] = useState('');
  const now = useNow();
  const id = useId();

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    // Only the last one asked for counts. Zero: no longer here.
    let turn = 1;
    const look = async () => {
      clearTimeout(timer);
      if (document.visibilityState === 'hidden') return;
      const mine = ++turn;
      try {
        const next = await client.notices();
        if (mine !== turn) return;
        setItems(next);
        setProblem(null);
      } catch (error) {
        if (mine !== turn) return;
        setProblem(problemOf(error, () => say.silent));
        // Nothing more to ask for until the person signs in.
        if (codeOf(error) === 'unauthenticated') return;
      }
      timer = setTimeout(look, EVERY_MS);
    };
    void look();
    document.addEventListener('visibilitychange', look);
    jobNews.addEventListener('change', look);
    return () => {
      turn = 0;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', look);
      jobNews.removeEventListener('change', look);
    };
  }, [client]);

  // Only those that the person has under their eyes: a long list is read as it scrolls. The date is the last line of each.
  useEffect(() => {
    if (!isOpen) return;
    const seen = new IntersectionObserver((entries) => {
      const ids = entries.flatMap(({ isIntersecting, target }) =>
        isIntersecting ? [(target as HTMLElement).dataset.notice ?? ''] : [],
      );
      if (ids.length === 0) return;
      setFresh((old) => new Set([...old, ...ids]));
      client.see(ids).then(
        () =>
          setItems((old) => old?.map((one) => (ids.includes(one.id) ? { ...one, read: true } : one)) ?? null),
        // Still unread: marked again after the next reading.
        () => {},
      );
    });
    for (const date of list.current?.querySelectorAll('[data-notice]') ?? []) seen.observe(date);
    return () => seen.disconnect();
  }, [client, isOpen, items]);

  const save = async (file: string, title: string) => {
    setSaved(jobTexts.progress.downloading);
    try {
      download(await client.file(file), fileNameOf(title, 'pdf'));
      setSaved('');
    } catch {
      setSaved(jobTexts.progress.notDownloaded);
    }
  };
  const unread = items?.filter(({ read }) => !read).length ?? 0;
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        className={`${styles.bell} ${unread > 0 ? styles.unread : ''}`}
      >
        {say.button(unread)}
      </button>
      <span role="status" className={styles.hidden}>
        {unread > 0 && say.arrived(unread)}
      </span>
      <section
        id={id}
        popover="auto"
        aria-label={say.title}
        className={styles.centre}
        // Not `toggle`: closed and opened again at once, it tells one of the two only.
        onBeforeToggle={({ newState }) => {
          setIsOpen(newState === 'open');
          if (newState === 'closed') setFresh(new Set());
        }}
      >
        {problem && (
          <>
            <p>{problem.text}</p>
            {problem.action}
          </>
        )}
        {!problem && items?.length === 0 && <p>{say.empty}</p>}
        {items && items.length > 0 && (
          <ul ref={list}>
            {items.map((notice) => {
              const { result } = notice;
              const file = notice.kind === 'job-done' && result?.file;
              return (
                <li key={notice.id}>
                  {fresh.has(notice.id) && <strong className={styles.new}>{say.isNew}</strong>}
                  <p>{textOf(notice)}</p>
                  <p className={styles.when} data-notice={notice.read ? undefined : notice.id}>
                    {momentOf(notice.createdAt, now)}
                  </p>
                  {file && (
                    <Button
                      aria-label={say.downloadOne(result.title)}
                      onPress={() => void save(file, result.title)}
                    >
                      {jobTexts.progress.download}
                    </Button>
                  )}
                  {result?.series && (
                    <Link href={`/s/${result.series}`} aria-label={say.boardOne(result.title)}>
                      {say.board}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p role="status">{saved}</p>
      </section>
    </>
  );
}
