import type { DefinitionRecord, VersionSummary } from '@mapstudio/core';
import { Banner, Button, Dialog, TextField } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { DataSession } from '../data/open.ts';
import type { ActionProps } from '../editor/ActionsMenu.tsx';
import { keepFocus } from '../focus.ts';
import { codeOf, createApiClient, createRequest, mayBeCreated } from '../persistence/api.ts';
import { createVersions, nameVersion, restoreVersion, store } from '../persistence/versions.ts';
import { causeOf } from '../save/cause.tsx';
import { momentOf, useNow } from '../save/moment.ts';
import { texts } from '../texts/versions.ts';
import { pageThemeOf, readSkin } from '../theme.ts';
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
  if (code === 'conflict') return texts.changed;
  if (code === 'forbidden') return texts.readOnly;
  if (code === 'offline' || code === 'unavailable') return texts.offline[task];
  return texts.refused[task](causeOf(code));
}

export default function VersionsPanel({ id, session, saving, onClose }: ActionProps): ReactNode {
  const [{ api, versions, request }] = useState(() => {
    const deps = { auth: session.auth, fetch, tab: saving.tab };
    const request = createRequest(deps);
    return { api: createApiClient(deps), versions: createVersions(request), request };
  });
  const now = useNow();
  const said = useRef<HTMLDivElement>(null);
  const [list, setList] = useState<VersionSummary[] | null>(null);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState('');
  const [message, setMessage] = useState<string>(texts.working);
  const [failure, setFailure] = useState({ text: '', count: 0, isList: false });
  // The version whose button was pressed: what became of it is said there, not at the top of a long list.
  const [row, setRow] = useState<string | null>(null);
  // The page before the last restoration, as long as nothing else was done.
  const [back, setBack] = useState<VersionSummary | null>(null);
  const [compared, setCompared] = useState<Compared | null>(null);

  const fail = useCallback((task: Task, error: unknown) => {
    const isList = task === 'list';
    setFailure(({ count }) => ({ text: reasonOf(task, error), count: count + 1, isList }));
  }, []);
  // One at a time, before the next render as well.
  const busy = useRef(false);
  const run = async (task: Task, action: () => Promise<void>, at: string | null = null) => {
    if (busy.current) return;
    busy.current = true;
    const pressed = at === null ? null : document.activeElement;
    setRow(at);
    setMessage(texts.working);
    setFailure(({ count }) => ({ text: '', count, isList: false }));
    try {
      await action();
    } catch (error) {
      setMessage('');
      fail(task, error);
      // It may have been done all the same. If this fails too, what was tried is already said.
      if (task !== 'compare') void refresh().catch(() => {});
    } finally {
      busy.current = false;
      // The button pressed may be gone, or far from what is said.
      keepFocus(said, pressed);
    }
  };
  // Beside `run`: a version can be named before the list is there. Only the last answer counts.
  const asked = useRef(0);
  const refresh = useCallback(async () => {
    const turn = ++asked.current;
    const read = await versions.list(id).catch((error) => {
      if (turn === asked.current) throw error;
    });
    if (!read || turn !== asked.current) return;
    setList(read);
    setFailure((last) => (last.isList ? { ...last, text: '' } : last));
  }, [versions, id]);
  useEffect(() => {
    // Not what a version named meanwhile says.
    const done = () => setMessage((last) => (last === texts.working && !busy.current ? '' : last));
    refresh().then(done, (error) => {
      done();
      fail('list', error);
    });
  }, [refresh, fail]);
  /** At once, in a list that is there. */
  const add = (made: VersionSummary) =>
    setList((before) => before && [made, ...before.filter((one) => one.id !== made.id)]);

  const create = () => {
    const wanted = name.trim();
    if (!wanted) return setNameError(texts.noName);
    if (wanted.length > MAX_NAME) return;
    void run('create', async () => {
      const made = await nameVersion(versions, saving, wanted);
      add(made);
      setBack(null);
      setName('');
      setMessage(texts.created(made.name));
      void refresh().catch((error) => fail('list', error));
    });
  };
  const restore = (version: VersionSummary) =>
    run(
      'restore',
      async () => {
        let copy: VersionSummary | null = null;
        setBack(null);
        const kept = (made: VersionSummary) => {
          copy = made;
          add(made);
        };
        try {
          await restoreVersion(versions, saving, version.id, { as: texts.before, kept });
        } catch (error) {
          // Perhaps restored all the same: without the way back, only the list would hold it.
          if (copy && mayBeCreated(error)) setBack(copy);
          throw error;
        }
        setBack(copy);
        setMessage(texts.restored(version.name));
      },
      version.id,
    );
  const undo = (kept: VersionSummary) =>
    run(
      'restore',
      async () => {
        // Already named: it needs no other copy.
        await restoreVersion(versions, saving, kept.id);
        setBack(null);
        setMessage(texts.undone);
      },
      row,
    );
  // The button pressed goes with the list: at once, or the dialog would send the keyboard to its first field.
  const show = (next: Compared | null) => {
    flushSync(() => {
      setCompared(next);
      setMessage(next ? texts.compared(next.name) : '');
    });
    said.current?.focus();
  };
  const compare = (version: VersionSummary, at: string) =>
    run(
      'compare',
      async () => {
        await store(saving);
        const [data, present, old] = await Promise.all([
          session.openData(),
          api.read(id),
          versions.read(id, version.id),
        ]);
        // Gone, the page is shown with another one, and `texts.goneSkin` says so.
        for (const { definition } of [present, old]) await readSkin(request, definition.parameters.theme);
        show({ name: version.name, at, present, old, data });
      },
      version.id,
    );

  const isInRow = !compared && list?.some((version) => version.id === row) === true;
  const news = (
    <div
      ref={said}
      tabIndex={-1}
      className={message || failure.text || (back && !compared) ? styles.news : styles.silent}
    >
      <p role="status">{message}</p>
      {back && !compared && (
        <div>
          <Button
            onPress={() => {
              // Before this button goes, as in `show`.
              said.current?.focus();
              void undo(back);
            }}
          >
            {texts.undo}
          </Button>
        </div>
      )}
      {failure.text && (
        // A new element each time: the same one would not be read again.
        <Banner key={failure.count} tone="error">
          {failure.text}
        </Banner>
      )}
    </div>
  );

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
        {!isInRow && news}
        {compared ? (
          <>
            <div>
              <Button onPress={() => show(null)}>{texts.back}</Button>
            </div>
            <p>{texts.today}</p>
            {[compared.present, compared.old].some(hasMap) && <p>{texts.noMaps}</p>}
            {[
              { record: compared.present, name: texts.present },
              { record: compared.old, name: compared.name },
            ].map(
              ({ record, name }) =>
                pageThemeOf(record.definition).unknown && (
                  <p key={record === compared.old ? 'old' : 'present'}>{texts.goneSkin(name)}</p>
                ),
            )}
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
                      {isInRow && version.id === row && news}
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
