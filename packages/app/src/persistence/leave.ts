import type { Auth } from '@mapstudio/auth';
import { texts } from '../texts.ts';
import { createDrafts } from './draft.ts';
import type { Sync } from './sync.ts';

// Apart from `useSync.ts`: the library signs out too, and does not load the engine.
type Open = {
  id: string;
  /** Sends what waits, then settles once nothing more will be written here. */
  close(): Promise<void>;
  flush: Sync['flush'];
  getView(): { state: { unwritten: number; readOnly: boolean } };
};
/** Those of this page that are not closed yet, even if their screen is gone. */
export const savings = new Set<Open>();

const flushAll = () => Promise.all([...savings].map((saving) => saving.flush()));

/** False: changes are written nowhere, and the person stays. */
export async function signOut(
  auth: Pick<Auth, 'getState' | 'signOut'>,
  { mayLose = () => confirm(texts.save.signOutAnyway), drafts = createDrafts() } = {},
): Promise<boolean> {
  await flushAll();
  const open = [...savings];
  if (open.some((saving) => saving.getView().state.unwritten > 0) && !mayLose()) return false;
  await Promise.all(open.map((saving) => saving.close()));
  const state = auth.getState();
  // Without a storage, there is nothing to empty.
  if (state.status !== 'signed-out') await drafts.strip(state.username).catch(() => {});
  await auth.signOut();
  return true;
}

// The infographic that this page was editing. Without a session it cannot give its lock back: on return it
// would find itself « ouverte dans un autre onglet » for 15 minutes, without its last changes.
const EDITED = 'mapstudio.edited';
export const wasEdited = (id: string): boolean => sessionStorage.getItem(EDITED) === id;
export const forgetEdited = (): void => sessionStorage.removeItem(EDITED);

/** The page goes away: what waits is written here first, and taken back on return. */
export async function signInAgain(auth: Pick<Auth, 'signIn'>, returnTo: string): Promise<void> {
  await flushAll();
  const edited = [...savings].find((saving) => !saving.getView().state.readOnly);
  if (edited) sessionStorage.setItem(EDITED, edited.id);
  try {
    await auth.signIn(returnTo);
  } catch (error) {
    forgetEdited();
    throw error;
  }
}
