import { type CatalogueKind, CHARTER_SKIN } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { keepFocus } from '../focus.ts';
import { ApiFailure } from '../persistence/api.ts';
import { momentOf, useNow } from '../save/moment.ts';
import { texts } from '../texts/admin.ts';
import { texts as common } from '../texts.ts';
import styles from './admin.module.css';
import type { Catalogue, Entry } from './api.ts';
import { type Message, Notice, problemOf, reloading, useNotice } from './Notice.tsx';

const say = texts.list;
const nameOf = ({ id, content }: Entry) => (content && 'name' in content ? content.name : id);

/** The last version of each entry, read again each time. */
export function EntryList({
  kind,
  api,
  message: first,
  takesFocus,
  onCreate,
  onCreateCharter,
  onEdit,
}: {
  kind: CatalogueKind & keyof typeof texts.sorts;
  api: Catalogue;
  message: Message | null;
  takesFocus: boolean;
  onCreate: () => void;
  onCreateCharter: () => void;
  onEdit: (entry: Entry) => void;
}): ReactNode {
  const words = texts.sorts[kind];
  const [entries, setEntries] = useState<readonly Entry[] | null>(null);
  const [isUnread, setIsUnread] = useState(false);
  const [message, tell] = useNotice(first);
  const title = useRef<HTMLHeadingElement>(null);
  const busy = useRef(false);
  const reads = useRef(0);
  const now = useNow();

  const read = useCallback(async () => {
    const turn = ++reads.current;
    try {
      const next = await api.list(kind);
      if (turn !== reads.current) return;
      setEntries(next.toSorted((a, b) => nameOf(a).localeCompare(nameOf(b), 'fr')));
      setIsUnread(false);
    } catch (error) {
      if (turn !== reads.current) return;
      setIsUnread(true);
      tell({ text: problemOf(error, say.notLoaded), tone: 'error' });
    }
  }, [api, kind, tell]);
  useEffect(() => {
    void read();
    return () => {
      reads.current += 1;
    };
  }, [read]);
  useEffect(() => {
    if (takesFocus) title.current?.focus();
  }, []);

  const retire = async (entry: Entry) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const { retired } = await api.retire(kind, entry.id, entry.version, !entry.retired);
      const text = (retired ? say.wasRetired : say.wasRestored)(nameOf(entry));
      tell({ text, tone: 'info', action: reloading });
    } catch (error) {
      const isLate = error instanceof ApiFailure && error.code === 'conflict';
      const text = isLate
        ? say.changed(error.revision ?? entry.version + 1)
        : problemOf(error, say.notRetired);
      tell({ text, tone: 'error' });
    }
    await read();
    busy.current = false;
  };
  const again = () => {
    tell(null);
    void read().then(() => keepFocus(title));
  };
  return (
    <>
      <h2 ref={title} tabIndex={-1}>
        {words.tab}
      </h2>
      <Notice message={message} />
      <div className={styles.actions}>
        <Button variant="primary" onPress={onCreate}>
          {words.create}
        </Button>
        {kind === 'skin' && entries && !entries.some(({ id }) => id === CHARTER_SKIN) && (
          <Button onPress={onCreateCharter}>{texts.charter.create}</Button>
        )}
        {isUnread && <Button onPress={again}>{texts.retry}</Button>}
      </div>
      {!entries && !isUnread && <p>{common.loading}</p>}
      {entries?.length === 0 && <p>{words.empty}</p>}
      {entries && entries.length > 0 && (
        <ul aria-label={words.tab} className={styles.list}>
          {entries.map((entry) => {
            const name = nameOf(entry);
            const edit = entry.content ? say.edit : say.repair;
            const toggle = entry.retired ? say.restore : say.retire;
            return (
              <li key={entry.id} className={styles.item}>
                <div>
                  <strong>{name}</strong>
                  {entry.content && 'layer' in entry.content && (
                    <div className={styles.help}>{entry.content.layer}</div>
                  )}
                  <div className={styles.help}>
                    {say.details(entry.version, momentOf(entry.createdAt, now))}
                    {entry.retired && ` · ${say.retired}`}
                  </div>
                  {!entry.content && <div className={styles.error}>{say.unreadable}</div>}
                </div>
                <div className={styles.actions}>
                  <Button aria-label={say.of(edit, name)} onPress={() => onEdit(entry)}>
                    {edit}
                  </Button>
                  <Button aria-label={say.of(toggle, name)} onPress={() => void retire(entry)}>
                    {toggle}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
