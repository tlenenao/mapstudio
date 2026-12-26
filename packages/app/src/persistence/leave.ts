import type { Auth } from '@mapstudio/auth';
import { texts } from '../texts.ts';
import { createDrafts } from './draft.ts';
import type { Sync, SyncState } from './sync.ts';

// Apart from `useSync.ts`: the library signs out too, and does not load the engine.
type Open = {
  id: string;
  /** Sends what waits, then settles once nothing more will be written here. */
  close(): Promise<void>;
  flush: Sync['flush'];
  getView(): { state: Pick<SyncState, 'status' | 'pending' | 'unwritten' | 'readOnly'> };
};
/** Those of this page that are not closed yet, even if their screen is gone. */
export const savings = new Set<Open>();

const flushAll = (some: Iterable<Open> = savings) => Promise.all([...some].map((saving) => saving.flush()));
// Nobody waits a minute to sign out, or in again. What was not sent stays in the draft.
const LEAVE_MS = 10_000;
const atMost = (work: Promise<unknown>) =>
  Promise.race([work, new Promise((resolve) => setTimeout(resolve, LEAVE_MS))]);

/**
 * Set by the panel of the long jobs, which loads only where the service makes some. `settle` asks what becomes of the
 * job in progress; false: the person stays. `farewell`: what to say of it once signed out.
 */
export const leaving: { settle: (() => Promise<boolean>) | null; farewell: string } = {
  settle: null,
  farewell: '',
};

/** False: changes are written nowhere, or a job is in progress, and the person stays. */
export async function signOut(
  auth: Pick<Auth, 'getState' | 'signOut'>,
  { mayLose = () => confirm(texts.save.signOutAnyway), drafts = createDrafts() } = {},
): Promise<boolean> {
  // Offline, the closing tries once more: enough for what this device keeps.
  const worth = [...savings].filter((saving) => {
    const { status, unwritten } = saving.getView().state;
    return status !== 'offline' || unwritten > 0;
  });
  await atMost(flushAll(worth));
  const open = [...savings];
  if (open.some((saving) => saving.getView().state.unwritten > 0) && !mayLose()) return false;
  // While the token is still there: a cancellation is signed.
  if ((await leaving.settle?.()) === false) return false;
  const closed = Promise.all(open.map((saving) => saving.close()));
  await atMost(closed);
  const state = auth.getState();
  const strip = async () => {
    // Without a storage, there is nothing to empty.
    if (state.status !== 'signed-out') await drafts.strip(state.username).catch(() => {});
  };
  await strip();
  await auth.signOut();
  // An answer that comes only now writes its draft again.
  void closed.then(strip);
  return true;
}

// In the address of the page that edits. Without a session it cannot give its lock back: on return it would
// find itself « ouverte dans un autre onglet » for 15 minutes, without its last changes.
const EDITED = '#edited';
export const wasEdited = (): boolean => location.hash === EDITED;
export const forgetEdited = (): void =>
  history.replaceState(history.state, '', location.pathname + location.search);

/** The page goes away: what waits is written here first, and taken back on return. `returnTo`: without a hash. */
export async function signInAgain(auth: Pick<Auth, 'signIn'>, returnTo: string): Promise<void> {
  await atMost(flushAll());
  // With nothing to take back, another device that has it since is not evicted.
  const isEdited = [...savings].some((saving) => {
    const { readOnly, pending } = saving.getView().state;
    return !readOnly && pending > 0;
  });
  await auth.signIn(isEdited ? returnTo + EDITED : returnTo);
}
