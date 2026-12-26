import type { Auth } from '@mapstudio/auth';
import type { JobView } from '@mapstudio/core';
import { Button, Dialog } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useId, useState } from 'react';
import { codeOf, createRequest } from '../persistence/api.ts';
import { createJobsClient, type JobsClient } from '../persistence/jobs.ts';
import { leaving } from '../persistence/leave.ts';
import { jobTexts } from '../texts/jobs.ts';
import styles from './jobs.module.css';
import { isOver, jobNews, useJob } from './useJob.ts';

const say = jobTexts.progress;
const STEPS = ['data', 'maps', 'page', 'file'] as const;
// Nobody waits longer to sign out.
const LEAVE_MS = 5000;
const RETRY_MS = 10_000;

type Choice = 'go-on' | 'cancel' | 'stay';
type Asked = { title: string; answer: (choice: Choice) => void };
const focus = (button: HTMLButtonElement | null) => button?.focus();

/** Before the sign-out: afterwards, the cancellation could no longer be signed. */
function useLeaving(client: JobsClient): ReactNode {
  const [asked, setAsked] = useState<Asked | null>(null);
  useEffect(() => {
    const settle = async (): Promise<boolean> => {
      leaving.farewell = '';
      let job: JobView | null;
      try {
        job = await client.active(AbortSignal.timeout(LEAVE_MS));
      } catch (error) {
        if (codeOf(error) !== 'jobs-off') leaving.farewell = jobTexts.leaving.unknown;
        return true;
      }
      // Without an authorisation, nothing goes on.
      if (!job || job.state === 'prepared') return true;
      const { id, title } = job;
      const choice = await new Promise<Choice>((answer) =>
        setAsked({ title: title || say.untitled, answer }),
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
  return (
    <Dialog
      title={jobTexts.leaving.title}
      isOpen={asked !== null}
      onClose={() => asked?.answer('stay')}
      actions={
        <>
          <Button onPress={() => asked?.answer('cancel')}>{jobTexts.leaving.cancel}</Button>
          <Button ref={focus} variant="primary" onPress={() => asked?.answer('go-on')}>
            {jobTexts.leaving.goOn}
          </Button>
        </>
      }
    >
      {asked && jobTexts.leaving.text(asked.title)}
    </Dialog>
  );
}

/** The job of the person, above every screen. Nothing at all without one. */
export default function Progress({ auth }: { auth: Auth }): ReactNode {
  const [client] = useState(() => createJobsClient(createRequest({ auth, fetch, tab: crypto.randomUUID() })));
  const [id, setId] = useState<string | null>(null);
  const [isWhole, setIsWhole] = useState(false);
  const [isStuck, setIsStuck] = useState(false);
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
  const { state, step, done, total, failure } = job;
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
          <span role="status">{said}</span>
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
          {isStuck ? say.notCancelled : isSilent ? say.silent : ''}
        </p>
      </section>
      {question}
    </>
  );
}
