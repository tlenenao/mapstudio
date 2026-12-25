import type { DefinitionRecord } from '@mapstudio/core';
import { useEffect, useState } from 'react';
import type { SaveView, Saving } from '../persistence/useSync.ts';

/** Someone else, at work on this infographic. */
export type Holder = { name: string; since: string; isTaken: boolean; mayTakeOver: boolean };
type Known = { key: number; holder: Holder | null };
const holderOf = ({ editor, editingSince, access }: DefinitionRecord, isTaken: boolean): Holder | null =>
  editor === null || editingSince === null
    ? null
    : { name: editor, since: editingSince, isTaken, mayTakeOver: access === 'own' };

/**
 * Who has the lock that this page lacks. Undefined until it is known, for the banner to be read once. Null: another
 * tab of the same person, or the service no longer says.
 */
export function useHolder(saving: Saving | null, view: SaveView | null): Holder | null | undefined {
  const key = view?.content?.key ?? 0;
  const isLocked = view?.phase === 'open' && view.state.status === 'locked';
  // The content that this page could change.
  const [written, setWritten] = useState(0);
  if (view?.phase === 'open' && !view.state.readOnly && written !== key) setWritten(key);
  const [known, setKnown] = useState<Known | null>(null);
  useEffect(() => {
    if (!saving || !isLocked) return setKnown(null);
    let isLast = true;
    const told = (holder: Holder | null) => isLast && setKnown({ key, holder });
    saving.read().then(
      (record) => told(holderOf(record, written === key)),
      () => told(null),
    );
    return () => {
      isLast = false;
    };
  }, [saving, isLocked, key, written]);
  if (!isLocked) return null;
  return known?.key === key ? known.holder : undefined;
}
