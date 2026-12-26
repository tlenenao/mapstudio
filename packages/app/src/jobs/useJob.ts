import type { JobView } from '@mapstudio/core';
import { useEffect, useState } from 'react';
import { codeOf } from '../persistence/api.ts';
import type { JobsClient } from '../persistence/jobs.ts';

// The refusal of the Portal must be told within 3 seconds.
const EVERY_MS = 2000;

export const isOver = ({ state }: JobView): boolean => ['done', 'failed', 'cancelled'].includes(state);

/** Heard by the panel of the whole application: a job was asked for, or authorised. */
export const jobNews = new EventTarget();
export const tellJobs = (): void => void jobNews.dispatchEvent(new Event('change'));

/**
 * Asks the service again until the job is over. `isSilent`: it no longer answers, and `job` is the last one known.
 * `job` is null until the first answer, and once the service does not know it.
 */
export function useJob(
  client: Pick<JobsClient, 'read'>,
  id: string | null,
): { job: JobView | null; isSilent: boolean } {
  const [seen, setSeen] = useState<{ job: JobView | null; isSilent: boolean }>({
    job: null,
    isSilent: false,
  });
  useEffect(() => {
    if (!id) return;
    let timer: ReturnType<typeof setTimeout>;
    let isMounted = true;
    const look = async () => {
      let goesOn = true;
      try {
        const job = await client.read(id);
        if (!isMounted) return;
        goesOn = !isOver(job);
        setSeen({ job, isSilent: false });
      } catch (error) {
        if (!isMounted) return;
        const code = codeOf(error);
        goesOn = code !== 'jobs-off' && code !== 'not-found';
        setSeen(({ job }) => {
          if (goesOn) return { job, isSilent: true };
          // The service was started again without the long jobs: it has ended this one, and no longer tells about it.
          if (code === 'jobs-off' && job && !isOver(job))
            return { job: { ...job, state: 'failed', failure: 'switched-off' }, isSilent: false };
          return { job: null, isSilent: false };
        });
      }
      if (goesOn) timer = setTimeout(look, EVERY_MS);
    };
    void look();
    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, [client, id]);
  // That of another job, until the first answer about this one.
  return seen.job && seen.job.id !== id ? { job: null, isSilent: false } : seen;
}
