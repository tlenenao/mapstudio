import type { DefinitionRecord } from '@mapstudio/core';
import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import type { DataSession } from '../data/open.ts';
import type EditionsPanelComponent from '../editions/EditionsPanel.tsx';
import type ExportDialogComponent from '../export/ExportDialog.tsx';
import { arrive, keepFocus } from '../focus.ts';
import { type ApiClient, codeOf, createApiClient } from '../persistence/api.ts';
import { causeOf } from '../save/cause.tsx';
import { copyFailure, makeOnce } from '../save/making.ts';
import { editionsTexts } from '../texts/editions.ts';
import { exportEntryTexts } from '../texts/export-entry.ts';
import { readerTexts as say } from '../texts/reader.ts';
import { texts as versionsTexts } from '../texts/versions.ts';
import { texts } from '../texts.ts';
import { useSkin } from '../useSkin.tsx';
import styles from './reader.module.css';
import { LiveSheets, selectIn } from './Sheets.tsx';
import { mayRetry, retryAll, useReading, useStill, warningsOf } from './useReading.ts';

type ReaderProps = { data: DataSession; account: ReactNode; api: ApiClient; record: DefinitionRecord };

/** All the pages, one under the other, with the figures that this person may read, computed again with their own rights. */
function Page({ data, account, api, record }: ReaderProps): ReactNode {
  const { id, definition, owner } = record;
  const reading = useReading(data, record);
  const { ofMaps, composer, composition } = reading;

  const canvas = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState({ text: '', isError: false, count: 0 });
  const tell = (text: string, isError = false) =>
    setMessage(({ count }) => ({ text, isError, count: count + 1 }));
  const [, navigate] = useLocation();
  const busy = useRef(false);
  const copy = () =>
    makeOnce(
      busy,
      () => {
        tell(say.copying);
        return api.copy(id);
      },
      (made) => navigate(`/e/${made}`),
      (error) => tell(copyFailure(error), true),
    );

  const saving = useStill(api, record);
  const select = useCallback((block: string) => selectIn(canvas.current, block), []);
  const opener = useRef<HTMLButtonElement>(null);
  const [ExportDialog, setExportDialog] = useState<typeof ExportDialogComponent | null>(null);
  const openExport = () => {
    if (ExportDialog) return document.querySelector('dialog')?.focus();
    import('../export/ExportDialog.tsx').then(
      (loaded) => setExportDialog(() => loaded.default),
      () => tell(exportEntryTexts.notLoaded, true),
    );
  };
  const [EditionsPanel, setEditionsPanel] = useState<typeof EditionsPanelComponent | null>(null);
  const editions = useRef<HTMLButtonElement>(null);
  const openEditions = () =>
    void import('../editions/EditionsPanel.tsx').then(
      (loaded) => setEditionsPanel(() => loaded.default),
      () => tell(versionsTexts.panelNotLoaded, true),
    );
  const warnings = warningsOf(reading, definition);
  return (
    <main className={styles.reader} data-tour="reader">
      <header className={styles.header}>
        <div>
          <h1 ref={arrive} className={styles.title} tabIndex={-1}>
            {definition.title.text.trim() || say.untitled}
          </h1>
          <p className={styles.mode}>{say.mode(owner)}</p>
        </div>
        {account}
      </header>
      <div className={styles.tools}>
        <Link href="/">{say.home}</Link>
        <Button ref={opener} onPress={openExport}>
          {exportEntryTexts.open}
        </Button>
        <Button ref={editions} onPress={openEditions}>
          {editionsTexts.title}
        </Button>
        <Button onPress={() => void copy()}>{say.copy}</Button>
        <p role="status" className={styles.mode}>
          {!message.isError && message.text}
        </p>
        {message.isError && (
          <Banner key={message.count} tone="error">
            {message.text}
          </Banner>
        )}
        {/* Always there: a region added with its text may not be announced. */}
        <Banner
          tone="warning"
          action={mayRetry(reading) && <Button onPress={() => retryAll(data, reading)}>{say.retry}</Button>}
        >
          {warnings.map((warning) => (
            <div key={warning}>{warning}</div>
          ))}
        </Banner>
      </div>
      <div className={styles.desk}>
        {ExportDialog && composer && composition && (
          <ExportDialog
            {...{ composition, saving, opener }}
            settled={composer.settled}
            renew={data.renew}
            prints={ofMaps.maps?.prints}
            onSelect={select}
            onClose={() => setExportDialog(null)}
          />
        )}
        <LiveSheets {...{ canvas, data, record, reading, select }} label={say.page} />
      </div>
      {EditionsPanel && (
        <EditionsPanel
          id={id}
          session={data}
          onClose={() => {
            setEditionsPanel(null);
            keepFocus(editions);
          }}
        />
      )}
      <div ref={reading.host} className={styles.host} aria-hidden="true" />
    </main>
  );
}

/** Of an infographic that this person may only read. It loads no panel, and saves nothing. */
export default function Reader({
  id,
  data,
  account,
  onGone,
}: {
  id: string;
  data: DataSession;
  account: ReactNode;
  /** Not to be read either. */
  onGone: () => void;
}): ReactNode {
  const [api] = useState(() => createApiClient({ auth: data.auth, fetch, tab: crypto.randomUUID() }));
  const [record, setRecord] = useState<DefinitionRecord | null>(null);
  const [failure, setFailure] = useState('');
  const [tries, setTries] = useState(0);
  // That of its author, or of the person who chose it.
  const skin = useSkin(record?.definition.parameters.theme, data.auth);
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    let isLast = true;
    api.read(id).then(
      (read) => isLast && setRecord(read),
      (error) => {
        if (!isLast) return;
        const code = codeOf(error);
        if (code === 'not-found') gone.current();
        else setFailure(say.notRead(causeOf(code)));
      },
    );
    return () => {
      isLast = false;
    };
  }, [api, id, tries]);
  if (record && skin.isReady) return <Page {...{ data, account, api, record }} />;
  return (
    <main className={styles.reader}>
      <header className={styles.header}>
        <h1 ref={arrive} className={styles.title} tabIndex={-1}>
          {texts.editor.title}
        </h1>
        {account}
      </header>
      {failure ? (
        <Banner
          tone="error"
          action={
            <Button
              onPress={() => {
                setFailure('');
                setTries(tries + 1);
              }}
            >
              {say.retry}
            </Button>
          }
        >
          {failure}
        </Banner>
      ) : (
        skin.unread || <p role="status">{texts.loading}</p>
      )}
    </main>
  );
}
