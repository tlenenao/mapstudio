import type { ComputedDocument, DefinitionRecord, EditionRecord, Refresh } from '@mapstudio/core';
import { Banner, Button, TextField } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import type { DataSession } from '../data/open.ts';
import { fingerprintQuery } from '../data/useBlockData.ts';
import { blockOf, nameOf } from '../editor/announce.ts';
import type ExportDialogComponent from '../export/ExportDialog.tsx';
import { type ApiClient, ApiFailure } from '../persistence/api.ts';
import { type EditionsClient, Newer, Unsure } from '../persistence/editions.ts';
import { LiveSheets, Sheets, selectIn } from '../reader/Sheets.tsx';
import { mayRetry, retryAll, useReading, useStill, warningsOf } from '../reader/useReading.ts';
import { problemOf } from '../save/cause.tsx';
import { exportTexts } from '../texts/export.ts';
import { refreshTexts as say } from '../texts/refresh.ts';
import { texts } from '../texts.ts';
import { useSkin } from '../useSkin.tsx';
import { type Change, compare, lockedCiting } from './changes.ts';
import styles from './refresh.module.css';
import { figuresOf, isBroken, isUntouched, layersOf, nameFor, statusOf } from './run.ts';

export type Clients = { api: ApiClient; editions: EditionsClient };
type Told = {
  onState: (state: 'computing' | 'ready' | 'failed' | 'unread') => void;
  onFrozen: (text: string) => void;
  onLater: () => void;
  onTold: (text: string, isError?: boolean) => void;
};
type Opened = {
  record: DefinitionRecord;
  edition: EditionRecord | null;
  /** Its pages. Null: they could not be read, or were not kept. */
  document: ComputedDocument | null;
};

const SHOWN = 20;
const MAX_NAME = 120;

function Changes({ changes }: { changes: readonly Change[] }): ReactNode {
  const line = ({ block, name, from, to }: Change) => (
    <li key={`${block} ${name} ${from}`}>{say.change(name, from, to)}</li>
  );
  const rest = changes.slice(SHOWN);
  return (
    <>
      <h3>{say.changes}</h3>
      <ul aria-label={say.changes}>{changes.slice(0, SHOWN).map(line)}</ul>
      {rest.length > 0 && (
        <details>
          <summary>{say.moreChanges(rest.length)}</summary>
          <ul>{rest.map(line)}</ul>
        </details>
      )}
    </>
  );
}

function Compared({
  data,
  clients,
  opened: { record, edition, document },
  last,
  onConflict,
  onState,
  onFrozen,
  onLater,
}: Told & {
  data: DataSession;
  clients: Clients;
  opened: Opened;
  /** Its last edition, read or not. */
  last: string | null;
  onConflict: () => void;
}): ReactNode {
  const { id, definition } = record;
  const hasUnread = last !== null && !edition;
  const reading = useReading(data, record);
  const { results, versions, ofMaps, composer, composition } = reading;
  const status = statusOf(results);
  useEffect(() => onState(status), [status, onState]);
  const figures = useMemo(() => figuresOf(definition, results), [definition, results]);
  // Of the page as it is composed: its automatic texts, and the data that they were written from.
  const compared = useMemo(() => {
    const { document: now, results: shown, isWaiting } = composition ?? { isWaiting: true };
    if (!edition || !now || !shown || isWaiting || statusOf(shown) === 'computing') return null;
    return compare({
      ...{ definition, before: edition.results, after: figuresOf(definition, shown) },
      broken: new Set([...shown].flatMap(([block, data]) => (isBroken(data) ? [block] : []))),
      pages: { before: document, after: now },
    });
  }, [edition, definition, document, composition]);
  const { changes, others, missed } = compared ?? { changes: [], others: [], missed: [] };
  const citing = lockedCiting(definition, changes);

  const [isSame, setIsSame] = useState(false);
  useEffect(() => {
    if (!edition || status !== 'ready') return;
    let isLast = true;
    const known = [...versions.values()].flatMap((one) => (one.status === 'ready' ? [one.indicator] : []));
    // Those just read for the figures.
    const print = (layer: Parameters<typeof fingerprintQuery>[1]) =>
      data.cache.fetchQuery(fingerprintQuery(data.data, layer));
    isUntouched(layersOf(known), edition.results, print).then(
      (same) => isLast && setIsSame(same),
      // Not known: nothing is said of it.
      () => {},
    );
    return () => {
      isLast = false;
    };
  }, [data, edition, status, versions]);

  const drawings = useMemo(() => {
    const files = new Map(
      document?.files.map(({ id, type, base64 }) => [id, `data:${type};base64,${base64}`]),
    );
    return new Map(
      document?.pages.flatMap(({ blocks }) =>
        blocks.flatMap(({ id, content }): [string, string][] => {
          const address = content.kind === 'map' && content.files.svg && files.get(content.files.svg);
          return address ? [[id, address]] : [];
        }),
      ),
    );
  }, [document]);

  const [kept, canvas] = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)];
  const select = useCallback((block: string) => selectIn(canvas.current, block), [canvas]);
  const saving = useStill(clients.api, record);
  const opener = useRef<HTMLButtonElement>(null);
  const [name, setName] = useState('');
  const [failure, setFailure] = useState('');
  const [ExportDialog, setExportDialog] = useState<typeof ExportDialogComponent | null>(null);
  const openFreeze = () => {
    if (ExportDialog) return window.document.querySelector('dialog')?.focus();
    setFailure('');
    setName(nameFor(figures, new Date(), data.settings.timeZone));
    import('../export/ExportDialog.tsx').then(
      (loaded) => setExportDialog(() => loaded.default),
      () => setFailure(exportTexts.notLoaded),
    );
  };
  const given = name.trim();
  const frozen = useRef('');
  const said = useRef<(name: string, hasFile: boolean) => string>(say.frozen);
  const warnings = [
    ...(status === 'failed' ? [say.failed] : []),
    ...(hasUnread ? [say.notCompared] : []),
    ...warningsOf(reading, definition),
  ];
  return (
    <>
      {compared && edition && (
        <div className={styles.told}>
          {edition.revision !== record.revision && <p>{say.pageChanged}</p>}
          {changes.length > 0 && <Changes changes={changes} />}
          {others.map((text) => (
            <p key={text}>{text}</p>
          ))}
          {changes.length === 0 && others.length === 0 && (
            <p>{missed.length > 0 ? say.noKnownChange : isSame ? say.untouched : say.noChange}</p>
          )}
          {missed.length > 0 && (
            <>
              <h3>{say.missed}</h3>
              <ul aria-label={say.missed}>
                {missed.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            </>
          )}
          {citing.length > 0 && (
            <>
              <h3>{say.locked}</h3>
              <p>{say.lockedText}</p>
              <ul aria-label={say.locked}>
                {citing.map((id) => {
                  const block = blockOf(definition, id);
                  return (
                    <li key={id}>
                      <Button onPress={() => select(id)}>{block ? nameOf(block) : id}</Button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}
      {!edition && !hasUnread && <p>{say.first}</p>}
      {/* Always there: a region added with its text may not be announced. */}
      <div className={warnings.length > 0 ? '' : styles.hidden}>
        <Banner
          tone="warning"
          action={mayRetry(reading) && <Button onPress={() => retryAll(data, reading)}>{say.retry}</Button>}
        >
          {warnings.map((warning) => (
            <div key={warning}>{warning}</div>
          ))}
        </Banner>
      </div>
      {failure && <Banner tone="error">{failure}</Banner>}
      <div className={styles.actions}>
        <Button ref={opener} variant="primary" onPress={openFreeze}>
          {say.freeze}
        </Button>
        <Link href={`/e/${id}`}>{say.edit}</Link>
        <Button onPress={onLater}>{say.later}</Button>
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
            freezing={{
              title: say.freeze,
              start: say.freeze,
              running: say.freezing,
              children: <TextField label={say.name} value={name} onChange={setName} />,
              refusal: () => (given && given.length <= MAX_NAME ? '' : say.noName),
              make: async ({ document, prints }, sent, signal) => {
                const { editions } = clients;
                // Those of the pages that are sent, not of what came meanwhile.
                const results = figuresOf(sent.definition, sent.results ?? new Map());
                const made = await editions
                  .freeze(id, { name: given, document, results, ...(prints && { prints }) }, signal, last)
                  .catch((error) => {
                    if (error instanceof ApiFailure && error.code === 'conflict') onConflict();
                    throw error;
                  });
                const file = signal.aborted ? null : await editions.pdf(made.edition);
                // That of a first try, if its answer was lost.
                frozen.current = made.edition.name;
                said.current = made.isKnown ? say.known : say.frozen;
                return { file, warnings: made.warnings };
              },
              failureOf: (error) =>
                error instanceof Newer
                  ? say.newer
                  : error instanceof Unsure
                    ? say.unsure
                    : error instanceof ApiFailure && error.code === 'storage-quota'
                      ? say.storage
                      : null,
              onMade: (warnings, hasFile) =>
                onFrozen([said.current(frozen.current, hasFile), ...warnings].join(' ')),
            }}
          />
        )}
        <div className={styles.sides}>
          {edition && document && (
            <div className={styles.side}>
              <h3>{say.kept(edition.name)}</h3>
              <Sheets canvas={kept} label={say.kept(edition.name)} {...{ document, drawings }} />
            </div>
          )}
          <div className={styles.side}>
            <h3>{say.draft}</h3>
            <LiveSheets {...{ canvas, data, record, reading, select }} label={say.draft} />
          </div>
        </div>
      </div>
      <div ref={reading.host} className={styles.host} aria-hidden="true" />
    </>
  );
}

/** One infographic with the data of today, beside its last edition. Writes nothing before « Figer et exporter ». */
export function Draft({
  data,
  clients,
  item,
  ...told
}: Told & { data: DataSession; clients: Clients; item: Refresh }): ReactNode {
  const { id, lastEdition } = item;
  const { onState, onLater, onTold } = told;
  const last = lastEdition?.id;
  const [opened, setOpened] = useState<Opened | null>(null);
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    const { api, editions } = clients;
    onState('computing');
    const readLast = async () => {
      if (!last) return { edition: null, document: null };
      const edition = await editions.read(last, stop.signal).catch(() => null);
      // The figures are compared without the pages.
      const document = edition && (await editions.document(edition, stop.signal).catch(() => null));
      return { edition, document };
    };
    Promise.all([api.read(id), readLast()]).then(
      ([record, before]) => !stop.signal.aborted && setOpened({ record, ...before }),
      (error) => {
        if (stop.signal.aborted) return;
        setFailure({ error });
        onState('unread');
      },
    );
    return () => stop.abort();
  }, [clients, id, last, tries, onState]);
  const again = () => {
    setOpened(null);
    setFailure(null);
    setTries(tries + 1);
  };
  const skin = useSkin(opened?.record.definition.parameters.theme, data.auth);
  if (opened && skin.isReady)
    return (
      <Compared
        key={tries}
        {...{ data, clients, opened, ...told }}
        last={last ?? null}
        onConflict={() => {
          onTold(say.conflict, true);
          again();
        }}
      />
    );
  if (!failure) return skin.unread || <p role="status">{texts.loading}</p>;
  const { text, action } = problemOf(
    failure.error,
    say.notRead,
    <>
      <Button onPress={again}>{say.retry}</Button> <Button onPress={onLater}>{say.later}</Button>
    </>,
  );
  return (
    <Banner tone="error" action={action}>
      {text}
    </Banner>
  );
}
