import type { SyncState } from '../persistence/sync.ts';
import type { SaveView } from '../persistence/useSync.ts';
import { texts } from '../texts.ts';
import { momentOf } from './moment.ts';

const say = texts.save;

/** Changes are written nowhere, and not only for the moment that a local write takes. */
export const isAtRisk = ({ unwritten, warnings }: SyncState): boolean =>
  unwritten > 0 && (warnings.includes('storage') || warnings.includes('draft'));

export function stateText(view: SaveView | null, now: Date): string {
  if (!view || view.phase === 'opening') return say.opening;
  if (view.phase === 'failed') return say.notOpened;
  const { status, savedAt, unwritten, readOnly } = view.state;
  switch (status) {
    case 'saved':
      return say.saved(savedAt ? momentOf(savedAt, now) : '');
    case 'saving':
      return unwritten > 0 ? say.saving : say.local;
    case 'offline':
      if (readOnly) return say.offlineReading;
      return isAtRisk(view.state) ? say.offlineUnwritten : say.offline;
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
