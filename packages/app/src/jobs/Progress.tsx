import type { Auth } from '@mapstudio/auth';
import type { JobView } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { type ComponentProps, type ReactNode, useCallback, useEffect, useId, useState } from 'react';
import { download, fileNameOf } from '../export/file.ts';
import { codeOf, createRequest } from '../persistence/api.ts';
import { createJobsClient, type JobsClient } from '../persistence/jobs.ts';
import { leaving } from '../persistence/leave.ts';
import { jobTexts } from '../texts/jobs.ts';
import styles from './jobs.module.css';
import type LeavingDialog from './Leaving.tsx';
import type { Choice } from './Leaving.tsx';
import { isOver, jobNews, useJob } from './useJob.ts';

const say = jobTexts.progress;
const STEPS = ['data', 'maps', 'page', 'file'] as const;
// Nobody waits longer to sign out.
const LEAVE_MS = 5000;
const RETRY_MS = 10_000;

type Asked = ComponentProps<typeof LeavingDialog> & { Leaving: typeof LeavingDialog };

/** Before the sign-out: afterwards, the cancellation could no longer be signed. */
function useLeaving(client: JobsClient): ReactNode {
  const [asked, setAsked] = useState<Asked | null>(null);
  useEffect(() => {
    const settle = async (): Promise<boolean> => {
      leaving.farewell = '';
      let job: JobView | null;
      let Leaving: typeof LeavingDialog;
      try {
        job = await client.active(AbortSignal.timeout(LEAVE_MS));
        // Without an authorisation, nothing goes on.
        if (!job || job.state === 'prepared') return true;
        Leaving = (await import('./Leaving.tsx')).default;
      } catch (error) {
        if (codeOf(error) !== 'jobs-off') leaving.farewell = jobTexts.leaving.unknown;
        return true;
      }
      const { id, title } = job;
      const choice = await new Promise<Choice>((answer) =>
        setAsked({ Leaving, title: title || say.untitled, answer }),
      );
      setAsked(null);
      if (choice === 'cancel')
        await client.cancel(id, AbortSignal.timeout(LEAVE_MS)).catch((error) => {
          if (codeOf(error) !== 'jobs-off') leaving.farewell = jobTexts.leaving.notCancelled;
        });
      return choice !== 'stay';
    };
    leaving.settle = settle;
    return () => {
      if (leaving.settle === settle) leaving.settle = null;
    };
  }, [client]);
  return asked && <asked.Leaving title={asked.title} answer={asked.answer} />;
}

/** The job of the person, above every screen. Nothing at all without one. */
export default function Progress({ auth }: { auth: Auth }): ReactNode {
  const [client] = useState(() => createJobsClient(createRequest({ auth, fetch, tab: crypto.randomUUID() })));
  const [id, setId] = useState<string | null>(null);
  const [isWhole, setIsWhole] = useState(false);
  const [isStuck, setIsStuck] = useState(false);
  // Of the file: what is said while it comes, or why it did not.
  const [saved, setSaved] = useState('');
  const details = useId();
  const { job, isSilent } = useJob(client, id);

  const [turn, setTurn] = useState(0);
  const look = useCallback(() => setTurn((count) => count + 1), []);
  useEffect(() => {
    jobNews.addEventListener('change', look);
    return () => jobNews.removeEventListener('change', look);
  }, [look]);
  // `turn` asks again.
  useEffect(() => {
    let isMounted = true;
    let timer: ReturnType<typeof setTimeout>;
    const find = async () => {
      try {
        const found = (await client.active()) ?? (await client.ended());
        if (isMounted && found) setId(found.id);
      } catch (error) {
        // Its session is over, or the function is: nothing to wait for.
        if (isMounted && !['jobs-off', 'unauthenticated', 'not-found'].includes(codeOf(error)))
          timer = setTimeout(find, RETRY_MS);
      }
    };
    void find();
    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, [client, turn]);

  const question = useLeaving(client);
  if (!job) return question;
  const { state, step, done, total, failure, result } = job;
  const over = isOver(job);
  const said = failure
    ? jobTexts.failures[failure]
    : state === 'running' && step
      ? jobTexts.steps[step]
      : say[state];
  const cancel = () => {
    setIsStuck(false);
    client.cancel(job.id).then(
      () => setId(null),
      () => setIsStuck(true),
    );
  };
  const save = async (file: string) => {
    setSaved(say.downloading);
    try {
      download(await client.file(file), fileNameOf(job.title, 'pdf'));
      setSaved('');
    } catch {
      setSaved(say.notDownloaded);
    }
  };
  const file = result?.file;
  const close = () => {
    setId(null);
    // At worst, it is shown again next time.
    client.close(job.id).catch(() => {});
  };
  return (
    <>
      <section
        aria-label={say.region}
        className={`${styles.panel} ${state === 'failed' ? styles.failed : ''}`}
      >
        <div className={styles.line}>
          <strong>{job.title || say.untitled}</strong>
          {/* Told when it changes, and without the count. */}
          <span role="status">{result?.entity ? `${said} ${say.entity(result.entity)}` : said}</span>
          {!over && state !== 'prepared' && (
            <>
              <progress
                aria-label={say.running}
                max={total}
                value={done < total ? done + (step ? STEPS.indexOf(step) / STEPS.length : 0) : total}
              />
              {total > 1 && <span>{say.count(done, total)}</span>}
            </>
          )}
          {file && <Button onPress={() => void save(file)}>{say.download}</Button>}
          {over ? (
            <Button onPress={close}>{say.close}</Button>
          ) : (
            <button
              type="button"
              className={styles.fold}
              aria-expanded={isWhole}
              aria-controls={details}
              onClick={() => setIsWhole(!isWhole)}
            >
              {isWhole ? say.less : say.more}
            </button>
          )}
        </div>
        <div id={details} hidden={over || !isWhole} className={styles.details}>
          <p>{jobTexts.launch.text}</p>
          {state === 'prepared' && (
            <a href={`/api/jobs/${job.id}/authorize`} target="_blank" rel="noopener">
              {jobTexts.launch.open}
            </a>
          )}
          <Button onPress={cancel}>{say.cancel}</Button>
        </div>
        <p role="status" className={styles.note}>
          {isStuck ? say.notCancelled : isSilent ? say.silent : saved}
        </p>
      </section>
      {question}
    </>
  );
}
