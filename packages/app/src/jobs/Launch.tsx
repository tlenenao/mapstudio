import type { JobCreated } from '@mapstudio/core';
import { Banner, Button, Dialog } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { codeOf, type FailureCode } from '../persistence/api.ts';
import type { JobsClient } from '../persistence/jobs.ts';
import { exportTexts } from '../texts/export.ts';
import { jobTexts } from '../texts/jobs.ts';
import { launchTexts } from '../texts/launch.ts';
import styles from './jobs.module.css';
import { tellJobs, useJob } from './useJob.ts';

const say = launchTexts;
const REFUSALS: Partial<Record<FailureCode, string>> = {
  'job-running': exportTexts.failures['job-running'],
  'jobs-off': exportTexts.failures['jobs-off'],
  'series-quota': exportTexts.failures['series-quota'],
  'in-use': say.alreadyMade,
  'style-refused': say.mapRefused,
  unauthenticated: exportTexts.failures.unauthenticated,
};

const focus = (link: HTMLAnchorElement | null) => link?.focus();

/**
 * Asks the person to let a job go on without them. Only mounted where the service makes this kind of job: `jobs` in the
 * settings says whether it makes any.
 */
export default function Launch({
  client,
  create,
  onStarted,
  onClose,
}: {
  client: Pick<JobsClient, 'read' | 'cancel'>;
  /** Asks for the job. */
  create: () => Promise<JobCreated>;
  onStarted: (id: string) => void;
  onClose: () => void;
}): ReactNode {
  const [created, setCreated] = useState<JobCreated | null>(null);
  const [refusal, setRefusal] = useState('');
  const [isOpened, setIsOpened] = useState(false);
  const asking = useRef<Promise<JobCreated | null>>(null);
  const { job } = useJob(client, created?.id ?? null);

  // Sent as soon as the dialog is there. The press then only opens an address: the browser does not block it.
  const ask = useCallback(async () => {
    setCreated(null);
    setRefusal('');
    setIsOpened(false);
    asking.current = create().catch((error) => {
      setRefusal(REFUSALS[codeOf(error)] ?? say.notAsked);
      return null;
    });
    setCreated(await asking.current);
  }, [create]);
  useEffect(() => {
    if (!asking.current) void ask();
  }, [ask]);

  const started = job && ['queued', 'running', 'done'].includes(job.state) ? job.id : null;
  const told = useRef(false);
  useEffect(() => {
    if (!started || told.current) return;
    told.current = true;
    tellJobs();
    onStarted(started);
  }, [started, onStarted]);

  const cancel = () => {
    // Also one whose answer is still on its way: it would stand in the way of the next one for 10 minutes.
    void asking.current?.then((job) => job && client.cancel(job.id)).catch(() => {});
    onClose();
  };
  const failure = job?.state === 'cancelled' ? 'not-authorised' : job?.failure;
  const problem = refusal || (failure ? jobTexts.failures[failure] : '');
  const start = () => {
    if (!created) return;
    window.open(created.authorize, '_blank', 'noopener');
    setIsOpened(true);
  };
  return (
    <Dialog
      title={say.title}
      isOpen
      onClose={cancel}
      actions={
        <>
          <Button onPress={cancel}>{say.cancel}</Button>
          {problem ? (
            <Button variant="primary" onPress={() => void ask()}>
              {say.again}
            </Button>
          ) : (
            !isOpened && (
              <Button variant="primary" isDisabled={!created} onPress={start}>
                {say.start}
              </Button>
            )
          )}
        </>
      }
    >
      <div className={styles.launch}>
        <p>{say.text}</p>
        <p role="status">{!created && !problem ? say.preparing : isOpened && !problem ? say.waiting : ''}</p>
        {created && isOpened && !problem && (
          // A browser that blocked the window does not tell: the link is always there.
          <a ref={focus} href={created.authorize} target="_blank" rel="noopener">
            {say.open}
          </a>
        )}
        {problem && <Banner tone="error">{problem}</Banner>}
      </div>
    </Dialog>
  );
}
