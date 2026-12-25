import {
  type Definition,
  isoDateSchema,
  MAX_TABLES,
  MAX_TABLES_LENGTH,
  sizeOfTable,
  type TypedTable,
} from '@mapstudio/core';
import { Button, Dialog, Select, TextField } from '@mapstudio/ui';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { Checked, words } from '../blocks/DataFields.tsx';
import type { EditorStore } from '../editor/store.ts';
import { FileEntry } from '../FileEntry.tsx';
import { importTexts as say } from '../texts/import.ts';
import styles from './import.module.css';
import { ImportError, type ReadResult, readFile, readPasted, type Sheet } from './read.ts';
import { type EditTable, TableEditor } from './TableEditor.tsx';
import {
  emptyGrid,
  type Form,
  filledIn,
  formsOf,
  gridOf,
  hasHeader,
  isUsed,
  isValue,
  lengthOf,
  removeColumn,
  replacementsOf,
} from './tables.ts';

/** Adds a block of the table to the page. False: it was refused, and nothing changed. */
export type AddTable = (table: TypedTable, form: Form) => boolean;

const isDay = (day: string) =>
  isoDateSchema.safeParse(day).success && day >= '1900-01-01' && day <= '2200-12-31';
const named = (check: (text: string) => string | null) => (text: string) =>
  text.trim() ? check(text) : say.required;
const messageOf = (error: unknown) => {
  if (!(error instanceof ImportError)) return say.failures.damaged;
  return (error.detail && say.details[error.detail]) ?? say.failures[error.code];
};

type Read = ReadResult & { sheet: number; isHeader: boolean; guessed: boolean; shortened: number };
/** What the author must check in what was read. */
function noticesOf(
  { sheets, sheet, leftOut, guessedEncoding, ...read }: Read,
  { columns }: TypedTable,
): string[] {
  const own = sheets[sheet];
  if (!own) return [];
  const { notices } = say;
  const has = (kind: 'time' | 'duration') => own.lost.some((one) => one.kind === kind);
  return [
    read.guessed ? notices.header : '',
    guessedEncoding ? notices.encoding : '',
    own.cut ? notices.cut(own.cut.rows, own.cut.columns) : '',
    own.ambiguous.length > 0
      ? notices.ambiguous(own.ambiguous.map((rank) => columns[rank]?.name ?? '').join(', '))
      : '',
    own.unreadable > 0 ? notices.unreadable(own.unreadable) : '',
    own.hidden.rows + own.hidden.columns > 0 ? notices.hidden : '',
    has('time') ? notices.time : '',
    has('duration') ? notices.duration : '',
    read.shortened > 0 ? notices.shortened(read.shortened) : '',
    leftOut > 0 ? notices.leftOut(leftOut) : '',
  ].filter(Boolean);
}

/**
 * The tables typed on the page: a file, cells copied from a spreadsheet, or an empty one. `edited`: this one, already on
 * the page, where each change is written at once. Otherwise nothing is written before « Ajouter le tableau ».
 */
export function ImportDialog({
  store,
  edited,
  onAdd,
  onClose,
}: {
  store: EditorStore;
  edited: string | null;
  onAdd: AddTable;
  onClose: () => void;
}): ReactNode {
  const definition = useStore(store, ({ history }) => history.definition);
  const kept = definition.tables.find(({ id }) => id === edited);
  const [draft, setDraft] = useState<{ table: TypedTable; read: Read | null; isKept?: true } | null>(null);
  const [form, setForm] = useState<Form>('table');
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reading = useRef<AbortController | null>(null);
  useEffect(() => () => reading.current?.abort(), []);

  const start = (read: Omit<Read, 'isHeader' | 'guessed' | 'shortened'> | null, name = '') => {
    const rows = read?.sheets[read.sheet]?.rows ?? [];
    const { isHeader, guessed } = hasHeader(rows);
    const { shortened, ...grid } = read ? gridOf(rows, isHeader) : { ...emptyGrid(), shortened: 0 };
    const about = { source: draft?.table.source ?? '', date: draft?.table.date ?? '' };
    setError('');
    setDraft({
      table: { id: crypto.randomUUID(), name: words(200)(name) ? '' : name, ...about, ...grid },
      read: read && { ...read, isHeader, guessed, shortened },
    });
  };
  const open = (result: ReadResult, name: string) => {
    // The first one that could be read.
    const sheet = Math.max(
      0,
      result.sheets.findIndex(({ refused }) => !refused),
    );
    start({ ...result, sheet }, name);
  };
  const readOne = async (file: File) => {
    const own = new AbortController();
    reading.current?.abort();
    reading.current = own;
    setBusy(true);
    setError('');
    try {
      const result = await readFile(file, own.signal);
      if (!own.signal.aborted) open(result, file.name.replace(/\.[^.]*$/, ''));
    } catch (failure) {
      if (!own.signal.aborted) setError(messageOf(failure));
    } finally {
      if (!own.signal.aborted) setBusy(false);
    }
  };

  const isFull = definition.tables.length >= MAX_TABLES;
  const isChoosing = !draft && !kept && !isFull;
  const pasted = useRef((_: string) => {});
  useEffect(() => {
    pasted.current = (text) => {
      try {
        open({ sheets: [readPasted(text)], leftOut: 0, guessedEncoding: false }, '');
      } catch (failure) {
        setError(messageOf(failure));
      }
    };
  });
  useEffect(() => {
    if (!isChoosing || isBusy) return;
    // Before the field of the files: a spreadsheet also gives a picture of its cells.
    const paste = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (text === '' || (event.target as Element | null)?.closest?.('input, textarea')) return;
      event.preventDefault();
      pasted.current(text);
    };
    addEventListener('paste', paste, true);
    return () => removeEventListener('paste', paste, true);
  }, [isChoosing, isBusy]);

  const table = kept ?? draft?.table;
  const used = lengthOf(definition, table?.id);
  const isTooLong = table !== undefined && used + sizeOfTable(table) > MAX_TABLES_LENGTH;
  const fits = (next: TypedTable) =>
    used + sizeOfTable(next) <= Math.max(MAX_TABLES_LENGTH, table ? used + sizeOfTable(table) : 0);
  const change = (action: keyof typeof say.actions, recipe: (draft: Definition) => void, field?: string) => {
    try {
      store.getState().change(say.actions[action], recipe, field && `table-${edited}-${field}`);
      return true;
    } catch {
      // Over a limit of the definition, which did not change.
      return false;
    }
  };
  const edit: EditTable = (action, recipe, field) => {
    if (!table) return false;
    if (kept) {
      return change(
        action,
        (draft) => {
          const own = draft.tables.find(({ id }) => id === kept.id);
          if (own) recipe(own);
        },
        field,
      );
    }
    const next = structuredClone(table);
    recipe(next);
    if (!fits(next)) return false;
    setDraft((draft) => draft && { ...draft, table: next });
    return true;
  };

  const forms = table ? formsOf(table) : [];
  const chosen = forms.includes(form) ? form : (forms[0] ?? 'table');
  const { missingOnes } = say;
  const missing = table
    ? [
        table.name.trim() ? '' : missingOnes.name,
        table.source.trim() ? '' : missingOnes.source,
        isDay(table.date) ? '' : missingOnes.date,
        table.columns.length < 2 ? missingOnes.columns : '',
        filledIn(table) === 0 ? missingOnes.rows : '',
      ].filter(Boolean)
    : [];

  const chooser = (
    <div className={styles.stack}>
      {isFull ? (
        <p>{say.tooMany}</p>
      ) : (
        <>
          <FileEntry
            label={say.choose}
            hint={say.kinds}
            accept=".xlsx,.csv,.tsv,.txt"
            isBusy={isBusy}
            onFile={(file) => void readOne(file)}
          />
          <div className={styles.row}>
            <Button onPress={() => start(null)}>{say.empty}</Button>
          </div>
        </>
      )}
      <p role="status">{isBusy ? say.reading : ''}</p>
      {definition.tables.length > 0 && (
        <section className={styles.stack} aria-labelledby="known-tables">
          <h3 id="known-tables" className={styles.title}>
            {say.known}
          </h3>
          <ul className={styles.list}>
            {definition.tables.map((one) => {
              const isRead = isUsed(definition, one.id);
              return (
                <li key={one.id}>
                  <span>
                    {one.name} ({say.size(one.rows.length, one.columns.length)}). {isRead && say.isUsed}
                  </span>
                  <Button
                    aria-label={say.useOne(one.name)}
                    onPress={() => setDraft({ table: one, read: null, isKept: true })}
                  >
                    {say.use}
                  </Button>
                  {!isRead && (
                    <Button
                      aria-label={say.removeOne(one.name)}
                      onPress={() =>
                        void change('remove', (draft) => {
                          draft.tables = draft.tables.filter(({ id }) => id !== one.id);
                        })
                      }
                    >
                      {say.remove}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );

  const read = draft?.read ?? null;
  const setRead = (changes: Partial<Read>) => {
    if (!read || !table) return;
    const next = { ...read, ...changes };
    const { shortened, ...grid } = gridOf(next.sheets[next.sheet]?.rows ?? [], next.isHeader);
    setDraft({ table: { ...table, ...grid }, read: { ...next, shortened, guessed: false } });
  };
  const sheetOf = ({ sheets, sheet }: Read) =>
    sheets.length > 1 && (
      <Select
        label={say.sheet}
        value={`${sheet}`}
        options={sheets.map(({ name, refused }: Sheet, i) => ({
          value: `${i}`,
          label: name,
          isDisabled: refused !== null,
        }))}
        onChange={(next) => {
          const rows = sheets[Number(next)]?.rows ?? [];
          setRead({ sheet: Number(next), isHeader: hasHeader(rows).isHeader });
        }}
      />
    );
  // One that is already on the page is only shown as something else.
  const isReused = draft?.isKept === true;
  const editor = table && (
    <div className={styles.stack}>
      {read && (
        <>
          {sheetOf(read)}
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={read.isHeader}
              onChange={({ target }) => setRead({ isHeader: target.checked })}
            />
            {say.hasHeader}
          </label>
          <ul className={styles.note}>
            {noticesOf(read, table).map((notice) => (
              <li key={notice}>{notice}</li>
            ))}
          </ul>
        </>
      )}
      {!isReused && (
        <>
          <div className={styles.row}>
            <Checked
              label={say.name}
              value={table.name}
              check={named(words(200))}
              onChange={(name) => edit('about', (table) => void Object.assign(table, { name }), 'name')}
            />
            <Checked
              label={say.source}
              value={table.source}
              check={named(words(500))}
              onChange={(source) => edit('about', (table) => void Object.assign(table, { source }), 'source')}
              description={say.sourceHint}
            />
            <DayField
              value={table.date}
              onChange={(date) => edit('about', (table) => void Object.assign(table, { date }), 'date')}
            />
          </div>
          <TableEditor
            table={table}
            edit={edit}
            usage={(column) => (kept ? replacementsOf(definition, table, column) : { count: 0, choices: [] })}
            isValue={(column) => kept !== undefined && isValue(definition, table.id, column)}
            onRemoveColumn={(column, by) => {
              if (kept) change('column', (draft) => removeColumn(draft, kept.id, column, by));
              else
                edit('column', (table) => {
                  table.columns.splice(column, 1);
                  table.rows = table.rows.map((row) => row.toSpliced(column, 1));
                });
            }}
          />
          <p className={styles.note}>
            {say.used(Math.ceil(((used + sizeOfTable(table)) / MAX_TABLES_LENGTH) * 100))}
          </p>
        </>
      )}
      {!kept && (
        <Select
          label={say.form}
          value={chosen}
          options={(forms.length > 0 ? forms : (['table'] as const)).map((one) => ({
            value: one,
            label: say.forms[one],
          }))}
          onChange={setForm}
        />
      )}
      <p role="alert" className={styles.error}>
        {isTooLong ? say.tooLong : ''}
      </p>
      {!kept && <p role="status">{missing.length > 0 ? say.missing(missing) : ''}</p>}
    </div>
  );

  const cancel = <Button onPress={onClose}>{say.cancel}</Button>;
  return (
    <Dialog
      isOpen
      isWide
      title={kept ? say.titleEdit : say.title}
      onClose={onClose}
      actions={
        kept ? (
          <Button variant="primary" onPress={onClose}>
            {say.close}
          </Button>
        ) : draft ? (
          <>
            {cancel}
            <Button
              onPress={() => {
                setDraft(null);
                setError('');
              }}
            >
              {say.back}
            </Button>
            <Button
              variant="primary"
              isDisabled={missing.length > 0 || isTooLong}
              onPress={() => {
                if (onAdd(draft.table, chosen)) onClose();
                else setError(say.notAdded);
              }}
            >
              {say.add}
            </Button>
          </>
        ) : (
          cancel
        )
      }
    >
      <p role="alert" className={styles.error}>
        {error}
      </p>
      {editor ?? chooser}
    </Dialog>
  );
}

/** What is typed stays there until it is a day. */
function DayField({ value, onChange }: { value: string; onChange: (day: string) => void }) {
  const [typed, setTyped] = useState({ text: value, written: value });
  const text = typed.written === value ? typed.text : value;
  return (
    <TextField
      type="date"
      label={say.date}
      value={text}
      error={isDay(text) ? null : say.required}
      onChange={(next) => {
        setTyped({ text: next, written: isDay(next) ? next : value });
        if (isDay(next)) onChange(next);
      }}
    />
  );
}
