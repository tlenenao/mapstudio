import type { SyncState } from '../persistence/sync.ts';
import type { SaveView } from '../persistence/useSync.ts';
import { texts } from '../texts.ts';
import { causeOf } from './cause.tsx';
import { momentOf } from './moment.ts';

const say = texts.save;

/** Changes are written nowhere, and not only for the moment that a local write takes. */
export const isAtRisk = ({ unwritten, warnings }: SyncState): boolean =>
  unwritten > 0 && (warnings.includes('storage') || warnings.includes('draft'));

/** What a page that only reads could not write, it never will. */
export const isKept = (state: SyncState): boolean =>
  !isAtRisk(state) && !(state.readOnly && state.unwritten > 0);

/** Once open. Deleted elsewhere: what is shown exists only here. */
export const isGone = ({ failure, state }: SaveView): boolean =>
  failure === 'not-found' || state.failure === 'not-found';

export function stateText(view: SaveView | null, now: Date): string {
  if (!view || view.phase === 'opening') return say.opening;
  if (view.phase === 'failed') return say.notOpened;
  if (isGone(view)) return say.deleted;
  const { status, savedAt, pending, unwritten, readOnly, failure } = view.state;
  switch (status) {
    case 'saved':
      return say.saved(savedAt ? momentOf(savedAt, now) : '');
    case 'saving':
      return unwritten > 0 ? say.saving : say.local;
    case 'offline':
      if (readOnly) return say.offlineReading(causeOf(failure));
      if (isAtRisk(view.state)) return say.offlineUnwritten(causeOf(failure));
      return failure === 'unauthenticated' ? say.sessionLost : say.offline(causeOf(failure));
    case 'locked':
      return pending > unwritten ? say.lockedPending(pending - unwritten) : say.locked;
    default:
      return say[status];
  }
}

/** For the screen readers, after `said`. The same text is not read again: a save says nothing. */
export function announcementOf(said: string, view: SaveView): string {
  const { phase, state } = view;
  if (phase !== 'open') return said;
  if (state.status === 'offline') return stateText(view, new Date(0));
  if (said === '' || said === say.backOnline || state.status === 'saving') return said;
  return state.status === 'saved' ? say.backOnline : '';
}
