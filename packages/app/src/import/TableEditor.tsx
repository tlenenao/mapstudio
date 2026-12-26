import type { TypedTable } from '@mapstudio/core';
import { Button, Select } from '@mapstudio/ui';
import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { Checked, words } from '../blocks/DataFields.tsx';
import { importTexts as say } from '../texts/import.ts';
import { MAX_COLUMNS, MAX_ROWS, type Sheet } from './cells.ts';
import { readPasted } from './csv.ts';
import styles from './import.module.css';
import { asKind, cellOf, type Grid, pasteAt, type replacementsOf, written } from './tables.ts';

/** Changes the table. False: it would be too long, and nothing changed. `field`: typed in one go. */
export type EditTable = (
  action: keyof typeof say.actions,
  recipe: (table: TypedTable) => void,
  field?: string,
) => boolean;

// Of a row, as in the styles, for a root of any size.
const rowHeight = () => 2 * Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
const SEEN = 8;
type Place = { row: number; column: number };

/** The cells, written as in a spreadsheet, with the settings of the column and of the row that has the focus. */
export function TableEditor({
  table,
  edit,
  usage,
  isValue,
  onRemoveColumn,
  tell,
}: {
  table: TypedTable;
  edit: EditTable;
  usage: (column: number) => ReturnType<typeof replacementsOf>;
  isValue: (column: number) => boolean;
  onRemoveColumn: (column: number, by: number | null) => void;
  /** Says what was done. */
  tell: (text: string) => void;
}): ReactNode {
  const { columns, rows } = table;
  const grid = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<Place>({ row: 0, column: 0 });
  // What is being written in the active cell. Null: nothing.
  const [typed, setTyped] = useState<string | null>(null);
  const [first, setFirst] = useState(0);
  const [error, setError] = useState('');
  // The next render moves the focus, and not one that comes from elsewhere.
  const isMoving = useRef(false);
  const row = Math.min(active.row, Math.max(0, rows.length - 1));
  const column = Math.min(active.column, columns.length - 1);

  useLayoutEffect(() => {
    if (!isMoving.current) return;
    isMoving.current = false;
    const box = grid.current;
    if (!box) return;
    const height = rowHeight();
    // Below the names, which stay in sight.
    const top = row * height;
    const seen = box.clientHeight - 2 * height;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (top > box.scrollTop + seen) box.scrollTop = top - seen;
    const cell = box.querySelector<HTMLElement>('[data-active]');
    (cell?.querySelector('input') ?? cell)?.focus({ preventScroll: true });
    cell?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  const move = (to: Place, text: string | null = null) => {
    isMoving.current = true;
    setActive({
      row: Math.max(0, Math.min(rows.length - 1, to.row)),
      column: Math.max(0, Math.min(columns.length - 1, to.column)),
    });
    setTyped(text);
    setError('');
  };
  /** False: what is written cannot be kept, and stays there. */
  const write = (text: string): boolean => {
    const kind = columns[column]?.kind ?? 'text';
    const cell = cellOf(text, kind);
    if (cell === undefined) {
      setError(kind === 'number' ? say.notNumber : say.tooLongCell);
      return false;
    }
    if (cell === rows[row]?.[column]) return true;
    const isKept = edit('cell', (table) => {
      const cells = table.rows[row];
      if (cells) cells[column] = cell;
    });
    if (!isKept) setError(say.tooLong);
    return isKept;
  };
  /** With the mouse: what is refused stays there, with its reason. */
  const leave = (to: Place, text: string | null = null) => {
    if (typed === null || write(typed)) move(to, text);
    else grid.current?.querySelector('input')?.focus();
  };
  const step = (from: Place, back: boolean): Place => {
    const next = from.row * columns.length + from.column + (back ? -1 : 1);
    if (next < 0 || next >= rows.length * columns.length) return from;
    return { row: Math.floor(next / columns.length), column: next % columns.length };
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const { key } = event;
    const at = { row, column };
    if (typed !== null) {
      if (key === 'Escape') {
        // Not the dialog.
        event.stopPropagation();
        move(at);
      } else if (key === 'Enter' || key === 'Tab') {
        event.preventDefault();
        // The dialog moves the focus by itself, whatever is prevented.
        event.stopPropagation();
        if (write(typed)) move(key === 'Tab' ? step(at, event.shiftKey) : { row: row + 1, column });
      }
      return;
    }
    const isFar = event.ctrlKey || event.metaKey;
    const page = SEEN - 2;
    const places: Partial<Record<string, Place>> = {
      ArrowUp: { row: isFar ? 0 : row - 1, column },
      ArrowDown: { row: isFar ? rows.length : row + 1, column },
      ArrowLeft: { row, column: isFar ? 0 : column - 1 },
      ArrowRight: { row, column: isFar ? columns.length : column + 1 },
      Home: { row: isFar ? 0 : row, column: 0 },
      End: { row: isFar ? rows.length : row, column: columns.length },
      PageUp: { row: row - page, column },
      PageDown: { row: row + page, column },
    };
    const to = places[key];
    if (to) move(to);
    else if (key === 'Enter' || key === 'F2') move(at, written(rows[row]?.[column] ?? null));
    else if (key === 'Delete' || key === 'Backspace') write('');
    // It replaces what was there.
    else if (key.length === 1 && !isFar && !event.altKey) move(at, key === ' ' ? '' : key);
    // The Tab key leaves the cells, or a person could not get out of them.
    else return;
    event.preventDefault();
  };
  const paste = (text: string) => {
    let sheet: Sheet;
    try {
      sheet = readPasted(text);
    } catch (failure) {
      const code = (failure as { code?: keyof typeof say.failures }).code;
      setError(say.failures[code ?? 'damaged']);
      return;
    }
    const next = pasteAt({ columns, rows }, { row, column }, sheet.rows, sheet.texts);
    if (!edit('paste', (table) => void Object.assign(table, { columns: next.columns, rows: next.rows }))) {
      setError(say.tooLong);
      return;
    }
    setError('');
    const unsure = sheet.ambiguous.flatMap((rank) => {
      const own = next.columns[column + rank];
      return own?.kind === 'number' ? [own.name] : [];
    });
    tell(
      [
        next.count > 0 ? say.pasted(next.count) : '',
        next.less > 0 ? say.pastedLess(next.less) : '',
        unsure.length > 0 ? say.notices.ambiguous(unsure.join(', ')) : '',
        // The reading leaves out what is beyond the limits before anything is pasted.
        next.isCut || sheet.cut ? say.pastedCut : '',
      ]
        .filter(Boolean)
        .join(' '),
    );
  };

  const line = (r: number) => (
    <tr key={r} aria-rowindex={r + 2} className={styles.line} style={{ top: `${2 * (r + 1)}rem` }}>
      <th scope="row" className={`${styles.cell} ${styles.rank}`}>
        {r + 1}
      </th>
      {columns.map(({ kind, name }, c) => {
        const isActive = r === row && c === column;
        const cell = rows[r]?.[c] ?? null;
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the keys are those of the grid.
          <td
            key={c}
            aria-colindex={c + 2}
            tabIndex={isActive && typed === null ? 0 : -1}
            data-active={isActive || undefined}
            data-kind={kind}
            className={styles.cell}
            onClick={() => !(isActive && typed !== null) && leave({ row: r, column: c })}
            onDoubleClick={() => !(isActive && typed !== null) && leave({ row: r, column: c }, written(cell))}
          >
            {isActive && typed !== null ? (
              <input
                aria-label={say.cell(name, r + 1)}
                aria-invalid={error !== ''}
                value={typed}
                onChange={({ target }) => {
                  setTyped(target.value);
                  setError('');
                }}
                // Refused, it stays there with its reason.
                onBlur={() => !isMoving.current && write(typed) && setTyped(null)}
              />
            ) : (
              written(cell)
            )}
          </td>
        );
      })}
    </tr>
  );
  const last = Math.min(rows.length, first + SEEN + 4);
  const shown = Array.from({ length: Math.max(0, last - first) }, (_, i) => first + i);
  // It has the focus, even out of sight.
  if (row < rows.length && !shown.includes(row)) shown.push(row);

  return (
    <div className={styles.stack}>
      <p id="grid-hint" className={styles.note}>
        {say.gridHint}
      </p>
      <div
        ref={grid}
        className={styles.grid}
        onScroll={({ currentTarget }) =>
          setFirst(Math.max(0, Math.floor(currentTarget.scrollTop / rowHeight()) - 2))
        }
      >
        <table
          // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: its cells are written there.
          role="grid"
          aria-label={say.grid}
          aria-describedby="grid-hint"
          aria-rowcount={rows.length + 1}
          aria-colcount={columns.length + 1}
          style={{ height: `${2 * (rows.length + 1)}rem` }}
          onKeyDown={onKeyDown}
          onPaste={(event) => {
            if (typed !== null) return;
            event.preventDefault();
            paste(event.clipboardData.getData('text/plain'));
          }}
        >
          <thead className={styles.head}>
            <tr aria-rowindex={1} className={styles.names}>
              <th scope="col" className={`${styles.cell} ${styles.rank}`}>
                {say.rank}
              </th>
              {columns.map(({ name, kind }, c) => (
                <th key={c} scope="col" data-kind={kind} className={styles.cell} title={name}>
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{shown.map(line)}</tbody>
        </table>
      </div>
      {/* Always mounted: a region added with its text may not be announced. Its line too, or the button being pressed would
      move away from the pointer when the text comes. */}
      <p role="alert" className={`${styles.error} ${styles.kept}`}>
        {error}
      </p>
      <div className={styles.row}>
        <Button
          isDisabled={rows.length >= MAX_ROWS}
          onPress={() => {
            edit(
              'row',
              (table) =>
                void table.rows.splice(
                  row + 1,
                  0,
                  columns.map(() => null),
                ),
            );
          }}
        >
          {say.addRow}
        </Button>
        <Button
          isDisabled={rows.length <= 1}
          onPress={() => void edit('row', (table) => void table.rows.splice(row, 1))}
        >
          {say.removeRow(row + 1)}
        </Button>
        <Button
          isDisabled={columns.length >= MAX_COLUMNS}
          onPress={() => {
            edit('column', (table) => {
              table.columns.push({ name: say.newColumn(columns.length + 1), kind: 'text' });
              table.rows = table.rows.map((cells) => [...cells, null]);
            });
          }}
        >
          {say.addColumn}
        </Button>
      </div>
      <ColumnFields key={column} {...{ table, column, edit, usage, isValue, onRemoveColumn }} />
    </div>
  );
}

function ColumnFields({
  table,
  column,
  edit,
  usage,
  isValue,
  onRemoveColumn,
}: {
  table: TypedTable;
  column: number;
  edit: EditTable;
  usage: (column: number) => ReturnType<typeof replacementsOf>;
  isValue: (column: number) => boolean;
  onRemoveColumn: (column: number, by: number | null) => void;
}) {
  const [asked, setAsked] = useState(false);
  const [refused, setRefused] = useState(false);
  const { columns } = table;
  const own = columns[column];
  const { count, choices } = asked ? usage(column) : { count: 0, choices: [] };
  const [by, setBy] = useState<number | null>(null);
  const chosen = by !== null && choices.includes(by) ? by : (choices[0] ?? null);
  if (!own) return null;
  const setKind = (kind: Grid['columns'][number]['kind']) => {
    if (kind === own.kind) return;
    const rows = asKind(table, column, kind);
    setRefused(rows === null);
    if (!rows) return;
    edit('column', (table) => {
      Object.assign(table.columns[column] ?? {}, { kind });
      table.rows = rows;
    });
  };
  return (
    <fieldset className={styles.group}>
      <legend>{say.column(own.name)}</legend>
      <div className={styles.row}>
        <Checked
          label={say.columnName}
          value={own.name}
          check={(text) => (text.trim() ? words(80)(text) : say.required)}
          onChange={(name) =>
            edit(
              'column',
              (table) => void Object.assign(table.columns[column] ?? {}, { name }),
              `name-${column}`,
            )
          }
        />
        <Select
          label={say.kind}
          value={own.kind}
          options={[
            { value: 'text', label: say.kindOf.text, isDisabled: own.kind === 'number' && isValue(column) },
            { value: 'number', label: say.kindOf.number },
          ]}
          onChange={setKind}
          description={
            refused ? say.notNumbers : own.kind === 'number' && isValue(column) ? say.usedValue : ''
          }
        />
        <Button
          isDisabled={columns.length < 2}
          onPress={() => (usage(column).count > 0 ? setAsked(true) : onRemoveColumn(column, null))}
        >
          {say.removeColumn}
        </Button>
      </div>
      <div role="status" className={styles.stack}>
        {count > 0 && <p>{chosen === null ? say.noReplacement : say.usedColumn(count)}</p>}
      </div>
      {count > 0 && chosen !== null && (
        <div className={styles.row}>
          <Select
            label={say.replaceBy}
            value={`${chosen}`}
            options={choices.map((rank) => ({ value: `${rank}`, label: columns[rank]?.name ?? '' }))}
            onChange={(rank) => setBy(Number(rank))}
          />
          <Button
            onPress={() => {
              setAsked(false);
              onRemoveColumn(column, chosen);
            }}
          >
            {say.replace}
          </Button>
        </div>
      )}
    </fieldset>
  );
}
