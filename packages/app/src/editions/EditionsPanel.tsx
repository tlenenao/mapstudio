import type { ComputedDocument, EditionFile, EditionSummary, ExportOutput } from '@mapstudio/core';
import { Banner, Button, Dialog } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { download, fileNameOf } from '../export/file.ts';
import { keepFocus } from '../focus.ts';
import { codeOf, createRequest } from '../persistence/api.ts';
import { createEditions } from '../persistence/editions.ts';
import type { Saving } from '../persistence/useSync.ts';
import { Sheets } from '../reader/Sheets.tsx';
import { causeOf } from '../save/cause.tsx';
import { momentOf, useNow } from '../save/moment.ts';
import type { Session } from '../session.ts';
import { editionsTexts as say } from '../texts/editions.ts';
import { exportTexts } from '../texts/export.ts';
import { printerWarnings } from '../texts/printer.ts';
import styles from './editions.module.css';

type Task = keyof typeof say.failed | 'make';
type Shown = { id: string; document: ComputedDocument };
type Kept = EditionFile & { output: ExportOutput };

function reasonOf(task: Task, error: unknown): string {
  const code = codeOf(error);
  if (code === 'no-source-access') return say.closed.refused;
  return task === 'make' ? exportTexts.failures[code] : say.failed[task](causeOf(code));
}
/** The document itself is for « Voir ». */
const isKept = (file: EditionFile): file is Kept => file.output !== 'document';

/** The maps of a document that is not computed again: their own files. */
function drawingsOf({ files, pages }: ComputedDocument): Map<string, string> {
  const addresses = new Map(files.map(({ id, type, base64 }) => [id, `data:${type};base64,${base64}`]));
  return new Map(
    pages.flatMap(({ blocks }) =>
      blocks.flatMap(({ id, content }): [string, string][] => {
        const address = content.kind === 'map' && content.files.svg && addresses.get(content.files.svg);
        return address ? [[id, address]] : [];
      }),
    ),
  );
}

/** What was frozen of an infographic. Nothing here asks a layer for anything. */
export default function EditionsPanel({
  id,
  session: { auth },
  saving,
  onFreeze,
  onClose,
}: {
  id: string;
  session: Pick<Session, 'auth'>;
  /** Without it, the person only reads. */
  saving?: Pick<Saving, 'read'>;
  onFreeze?: () => void;
  onClose: () => void;
}): ReactNode {
  const [editions] = useState(() => createEditions(createRequest({ auth, fetch, tab: crypto.randomUUID() })));
  const now = useNow();
  const said = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const [list, setList] = useState<EditionSummary[] | null>(null);
  // Only the owner freezes, and makes the other files.
  const [isOwner, setIsOwner] = useState(false);
  const [message, setMessage] = useState<string>(say.working);
  const [failure, setFailure] = useState({ text: '', count: 0, isList: false });
  const [shown, setShown] = useState<Shown | null>(null);
  const stop = useRef(new AbortController());
  useEffect(() => {
    // Strict mode mounts it twice.
    const own = new AbortController();
    stop.current = own;
    return () => own.abort();
  }, []);

  // One at a time, before the next render as well.
  const busy = useRef(false);
  const run = useCallback(
    async (task: Task, action: (signal: AbortSignal) => Promise<void>, pressed: Element | null = null) => {
      if (busy.current) return;
      busy.current = true;
      const { signal } = stop.current;
      setMessage(task === 'make' ? say.making : say.working);
      setFailure(({ count }) => ({ text: '', count, isList: false }));
      try {
        await action(signal);
      } catch (error) {
        if (signal.aborted) return;
        setMessage('');
        setFailure(({ count }) => ({
          text: reasonOf(task, error),
          count: count + 1,
          isList: task === 'list',
        }));
      } finally {
        busy.current = false;
        // The button pressed may be gone.
        if (pressed && !pressed.isConnected) keepFocus(said, pressed);
      }
    },
    [],
  );
  const refresh = useCallback(
    () =>
      run('list', async (signal) => {
        const [read, record] = await Promise.all([editions.list(id), saving?.read()]);
        if (signal.aborted) return;
        setList(read);
        setIsOwner(record?.access === 'own');
        setMessage('');
      }),
    [run, editions, id, saving],
  );
  useEffect(() => {
    // After the first mount of the strict mode, whose answer is not waited for.
    busy.current = false;
    void refresh();
  }, [refresh]);

  const again = () => {
    // Its button goes.
    said.current?.focus();
    void refresh();
  };
  const show = (next: Shown | null, text = '') => {
    // The button pressed goes with the list: at once, or the dialog would send the keyboard to its first field.
    flushSync(() => {
      setShown(next);
      setMessage(text);
    });
    said.current?.focus();
  };
  const view = (edition: EditionSummary) =>
    run('view', async (signal) => {
      const document = await editions.document(edition, signal);
      if (signal.aborted) return;
      if (document) show({ id: edition.id, document }, say.shown(edition.name));
      else setMessage(say.noPages);
    });
  const save = ({ name }: EditionSummary, { output }: Kept, blob: Blob) => {
    const file = fileNameOf(name, output);
    download(blob, file);
    return file;
  };
  const read = (edition: EditionSummary, file: Kept) =>
    run('file', async (signal) => {
      const blob = await editions.file(file.id, signal);
      if (!signal.aborted) setMessage(say.downloaded(save(edition, file, blob)));
    });
  const make = (edition: EditionSummary, output: ExportOutput) =>
    run(
      'make',
      async (signal) => {
        const { file, warnings } = await editions.make(edition.id, output, signal);
        if (signal.aborted) return;
        setList(
          (before) =>
            before?.map((one) =>
              one.id === edition.id
                ? { ...one, files: [...one.files.filter(({ id }) => id !== file.id), file] }
                : one,
            ) ?? null,
        );
        const blob = await editions.file(file.id, signal);
        if (signal.aborted) return;
        save(edition, { ...file, output }, blob);
        const told = warnings.map((warning) => printerWarnings[warning]);
        setMessage([say.made(output), ...told].join(' '));
      },
      document.activeElement,
    );

  const edition = shown && list?.find((one) => one.id === shown.id);
  const drawings = useMemo(() => shown && drawingsOf(shown.document), [shown]);
  const isSingle = shown?.document.pages.length === 1;
  const missing = (isSingle ? (['pdf', 'png', 'svg'] as const) : (['pdf'] as const)).filter(
    (output) => !edition?.files.some((file) => file.output === output),
  );
  const filesOf = (one: EditionSummary) =>
    one.files.filter(isKept).map((file) => (
      <Button
        key={file.id}
        aria-label={say.fileOne(file.output, file.size, one.name, momentOf(one.createdAt, now))}
        onPress={() => void read(one, file)}
      >
        {say.file(file.output, file.size)}
      </Button>
    ));
  return (
    <Dialog
      title={say.title}
      isOpen
      isWide={shown ? 'full' : false}
      onClose={onClose}
      actions={
        <div className={styles.panel}>
          <Button onPress={onClose}>{say.close}</Button>
        </div>
      }
    >
      <div className={styles.panel}>
        <div ref={said} tabIndex={-1} className={message || failure.text ? styles.news : styles.silent}>
          <p role="status">{message}</p>
          {failure.text && (
            // A new element each time: the same one would not be read again.
            <Banner
              key={failure.count}
              tone="error"
              action={failure.isList && <Button onPress={again}>{say.retry}</Button>}
            >
              {failure.text}
            </Banner>
          )}
        </div>
        {shown && edition && drawings ? (
          <>
            <div className={styles.buttons}>
              <Button onPress={() => show(null)}>{say.back}</Button>
              {filesOf(edition)}
            </div>
            {isOwner && missing.length > 0 && (
              <>
                <h3>{say.otherFormats}</h3>
                <div className={styles.buttons}>
                  {missing.map((output) => (
                    <Button key={output} onPress={() => void make(edition, output)}>
                      {say.make(output)}
                    </Button>
                  ))}
                </div>
              </>
            )}
            {isOwner && !isSingle && <p>{say.onePage}</p>}
            <Sheets {...{ canvas, drawings }} document={shown.document} label={say.shown(edition.name)} />
          </>
        ) : (
          <>
            <p>{say.help}</p>
            {isOwner && onFreeze && (
              <div>
                <Button
                  variant="primary"
                  onPress={() => {
                    onClose();
                    onFreeze();
                  }}
                >
                  {say.freeze}
                </Button>
              </div>
            )}
            {list?.length === 0 && <p>{say.empty}</p>}
            {list && list.length > 0 && (
              <ul className={styles.list} aria-label={say.list}>
                {list.map((one) => {
                  const at = momentOf(one.createdAt, now);
                  return (
                    <li key={one.id}>
                      <div>
                        <strong>{one.name}</strong>
                        {say.by(one.author, at)}
                      </div>
                      {one.closed ? (
                        <p>{say.closed[one.closed]}</p>
                      ) : (
                        <div className={styles.buttons}>
                          <Button aria-label={say.viewOne(one.name, at)} onPress={() => void view(one)}>
                            {say.view}
                          </Button>
                          {filesOf(one)}
                        </div>
                      )}
                      {one.closed === 'unknown' && (
                        <div>
                          <Button onPress={again}>{say.retry}</Button>
                        </div>
                      )}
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
