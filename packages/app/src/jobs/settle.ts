import type { JobView } from '@mapstudio/core';
import { codeOf } from '../persistence/api.ts';
import type { JobsClient } from '../persistence/jobs.ts';
import { leaving } from '../persistence/leave.ts';
import { jobTexts } from '../texts/jobs.ts';
import type { Choice } from './Leaving.tsx';

// Nobody waits longer to sign out.
const LEAVE_MS = 5000;

/** What becomes of the job in progress, before a sign-out. False: the person stays. */
export async function settleJob(
  client: Pick<JobsClient, 'active' | 'cancel'>,
  ask: (title: string) => Promise<Choice>,
): Promise<boolean> {
  leaving.farewell = '';
  const cancel = (id: string, signal: AbortSignal) =>
    client.cancel(id, signal).catch((error) => {
      if (codeOf(error) !== 'jobs-off') leaving.farewell = jobTexts.leaving.notCancelled;
    });
  const soon = AbortSignal.timeout(LEAVE_MS);
  let job: JobView | null;
  let choice: Choice;
  try {
    job = await client.active(soon);
    if (!job) return true;
    // Nobody has agreed yet: the page of the Portal, still open, would start it after the sign-out.
    if (job.state === 'prepared') {
      await cancel(job.id, soon);
      return true;
    }
    choice = await ask(job.title);
  } catch (error) {
    if (codeOf(error) !== 'jobs-off') leaving.farewell = jobTexts.leaving.unknown;
    return true;
  }
  if (choice === 'cancel') await cancel(job.id, AbortSignal.timeout(LEAVE_MS));
  return choice !== 'stay';
}
