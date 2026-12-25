import type { DefinitionRecord, VersionSummary } from '@mapstudio/core';
import { Banner, Button, Dialog, TextField } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { DataSession } from '../data/open.ts';
import type { ActionProps } from '../editor/ActionsMenu.tsx';
import { keepFocus } from '../focus.ts';
import { codeOf, createApiClient, createRequest } from '../persistence/api.ts';
import { createVersions, nameVersion, restoreVersion, store } from '../persistence/versions.ts';
import { causeOf } from '../save/cause.ts';
import { momentOf, useNow } from '../save/moment.ts';
import { texts } from '../texts/versions.ts';
import { PagePreview } from './PagePreview.tsx';
import styles from './versions.module.css';

// As in `versionRequestSchema`, which the application does not carry.
const MAX_NAME = 120;
type Task = keyof typeof texts.offline;
type Compared = {
  name: string;
  at: string;
  present: DefinitionRecord;
  old: DefinitionRecord;
  data: DataSession;
};

const hasMap = ({ definition }: DefinitionRecord) =>
  definition.pages.some(({ blocks }) => blocks.some(({ type }) => type === 'map'));

function reasonOf(task: Task, error: unknown): string {
  const code = codeOf(error);
  if (code === 'locked') return texts.locked;
  if (code === 'offline' || code === 'unavailable') return texts.offline[task];
  return texts.refused[task](causeOf(code));
}

export default function VersionsPanel({ id, session, saving, onClose }: ActionProps): ReactNode {
  const [{ api, versions }] = useState(() => {
    const deps = { auth: session.auth, fetch, tab: saving.tab };
    return { api: createApiClient(deps), versions: createVersions(createRequest(deps)) };
  });
  const now = useNow();
  const status = useRef<HTMLParagraphElement>(null);
  const [list, setList] = useState<VersionSummary[] | null>(null);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState('');
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState({ text: '', count: 0 });
  // The page before the last restoration, as long as nothing else was done.
  const [back, setBack] = useState<VersionSummary | null>(null);
  const [compared, setCompared] = useState<Compared | null>(null);

  // One at a time, before the next render as well.
  const busy = useRef(false);
  const run = useCallback(async (task: Task, action: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setMessage(texts.working);
    setFailure(({ count }) => ({ text: '', count }));
    try {
      await action();
    } catch (error) {
      setMessage('');
      setFailure(({ count }) => ({ text: reasonOf(task, error), count: count + 1 }));
    } finally {
      busy.current = false;
      // The button pressed may be gone.
      keepFocus(status);
    }
  }, []);
  useEffect(() => {
    void run('list', async () => {
      setList(await versions.list(id));
      setMessage('');
    });
  }, [run, versions, id]);

  const create = () => {
    const wanted = name.trim();
    if (!wanted) return setNameError(texts.noName);
    if (wanted.length > MAX_NAME) return;
    void run('create', async () => {
      const made = await nameVersion(versions, saving, wanted);
      setList((before) => [made, ...(before ?? [])]);
      setBack(null);
      setName('');
      setMessage(texts.created(made.name));
    });
  };
  const restore = (version: VersionSummary) =>
    run('restore', async () => {
      const kept = await restoreVersion(versions, saving, version.id, texts.before);
      if (kept) setList((before) => [kept, ...(before ?? [])]);
      setBack(kept);
      setMessage(texts.restored(version.name));
    });
  const undo = (kept: VersionSummary) =>
    run('restore', async () => {
      // Already named: it needs no other copy.
      await restoreVersion(versions, saving, kept.id);
      setBack(null);
      setMessage(texts.undone);
    });
  const compare = (version: VersionSummary, at: string) =>
    run('compare', async () => {
      await store(saving);
      const [data, present, old] = await Promise.all([
        session.openData(),
        api.read(id),
        versions.read(id, version.id),
      ]);
      setCompared({ name: version.name, at, present, old, data });
      setMessage(texts.compared(version.name));
    });

  return (
    <Dialog
      title={texts.title}
      isOpen
      isWide={compared !== null}
      onClose={onClose}
      actions={
        <div className={styles.panel}>
          <Button onPress={onClose}>{texts.close}</Button>
        </div>
      }
    >
      <div className={styles.panel}>
        <p role="status" ref={status} tabIndex={-1} className={styles.status}>
          {message}
        </p>
        {back && !compared && (
          <div>
            <Button onPress={() => void undo(back)}>{texts.undo}</Button>
          </div>
        )}
        {failure.text && (
          // A new element each time: the same one would not be read again.
          <Banner key={failure.count} tone="error">
            {failure.text}
          </Banner>
        )}
        {compared ? (
          <>
            <div>
              <Button
                onPress={() => {
                  setCompared(null);
                  setMessage('');
                  keepFocus(status);
                }}
              >
                {texts.back}
              </Button>
            </div>
            {[compared.present, compared.old].some(hasMap) && <p>{texts.noMaps}</p>}
            <div className={styles.pages}>
              <PagePreview label={texts.present} record={compared.present} data={compared.data} />
              <PagePreview
                label={texts.old(compared.name, compared.at)}
                record={compared.old}
                data={compared.data}
              />
            </div>
          </>
        ) : (
          <>
            <p>{texts.help}</p>
            <form
              className={styles.name}
              onSubmit={(event) => {
                event.preventDefault();
                create();
              }}
            >
              <TextField
                label={texts.name}
                value={name}
                onChange={(value) => {
                  setName(value);
                  setNameError(value.trim().length > MAX_NAME ? texts.tooLong(MAX_NAME) : '');
                }}
                error={nameError}
              />
              <Button onPress={create}>{texts.create}</Button>
            </form>
            {list?.length === 0 && <p>{texts.empty}</p>}
            {list && list.length > 0 && (
              <ul className={styles.list} aria-label={texts.list}>
                {list.map((version) => {
                  const at = momentOf(version.createdAt, now);
                  return (
                    <li key={version.id}>
                      <div>
                        <strong>{version.name}</strong>
                        {texts.by(version.author, at)}
                      </div>
                      <Button
                        aria-label={texts.compareOne(version.name, at)}
                        onPress={() => void compare(version, at)}
                      >
                        {texts.compare}
                      </Button>
                      <Button
                        aria-label={texts.restoreOne(version.name, at)}
                        onPress={() => void restore(version)}
                      >
                        {texts.restore}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
