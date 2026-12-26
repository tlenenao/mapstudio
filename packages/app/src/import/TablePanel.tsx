import type { BlockOf, ChartKind, Definition } from '@mapstudio/core';
import { Button, Select } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import { type Edit, WordFields } from '../blocks/DataFields.tsx';
import type { DataBlock } from '../data/bindings.ts';
import type { BlockData } from '../page/content.ts';
import { chartTexts } from '../texts/charts.ts';
import { importTexts as say } from '../texts/import.ts';
import { texts } from '../texts.ts';
import styles from './import.module.css';

export { ImportDialog } from './ImportDialog.tsx';
export { blockOfTable } from './tables.ts';

const { settings } = say;
// Those that need nothing else than names and values.
const KINDS: readonly ChartKind[] = [
  'bar',
  'line',
  'area',
  'donut',
  'stacked-bar-100',
  'lollipop',
  'ranking',
];
const NONE = 'none';

/** The settings of a block that shows a table typed on the page. */
export function TypedPanel({
  block,
  definition,
  data,
  edit,
  onOpen,
}: {
  block: DataBlock;
  definition: Definition;
  data: BlockData | null;
  edit: Edit;
  onOpen: () => void;
}): ReactNode {
  const { data: binding } = block;
  if (binding.from !== 'table') return null;
  const table = definition.tables.find(({ id }) => id === binding.table);
  if (!table) return null;
  return (
    <div className={styles.stack}>
      <p>
        <strong>{table.name}</strong>
      </p>
      <p className={styles.note}>{settings.typed}</p>
      <Button onPress={onOpen}>{say.titleEdit}</Button>
      {block.type === 'chart' && <KindField block={block} edit={edit} />}
      {block.type === 'table' ? (
        <ShownColumns {...{ block, table, edit }} />
      ) : (
        <Values {...{ binding, table, edit }} />
      )}
      <WordFields block={block} data={data} edit={edit} />
    </div>
  );
}

function KindField({ block: { kind, data }, edit }: { block: BlockOf<'chart'>; edit: Edit }) {
  const isCompared = data.from === 'table' && data.previous !== null;
  const kinds = [...KINDS, ...(isCompared ? (['grouped-bar'] as const) : [])];
  return (
    <Select
      label={say.form}
      value={kind}
      options={(kinds.includes(kind) ? kinds : [kind, ...kinds]).map((one) => ({
        value: one,
        label: texts.blocks.kinds[one],
      }))}
      onChange={(next) =>
        edit((block) => {
          if (block.type === 'chart') block.kind = next;
        })
      }
    />
  );
}

type Typed = Definition['tables'][number];
type Values = Extract<DataBlock['data'], { label: number }>;
function Values({
  binding,
  table: { columns },
  edit,
}: {
  binding: DataBlock['data'];
  table: Typed;
  edit: Edit;
}) {
  if (!('label' in binding)) return null;
  const { label, value, previous } = binding;
  const write = (recipe: (data: Values) => void) =>
    edit((block) => {
      if ('label' in block.data) recipe(block.data);
    });
  const hasTexts = columns.some(({ kind }) => kind === 'text');
  // Each column once.
  const optionsOf = (own: number | null, isNumber: boolean) =>
    columns.map(({ name, kind }, rank) => ({
      value: `${rank}`,
      label: name,
      isDisabled:
        (isNumber && kind === 'text') ||
        (rank !== own && [label, value, previous, ...binding.with].includes(rank)),
    }));
  return (
    <>
      <Select
        label={settings.label}
        value={`${label}`}
        options={optionsOf(label, false)}
        onChange={(rank) => write((data) => void Object.assign(data, { label: Number(rank) }))}
      />
      <Select
        label={settings.value}
        value={`${value}`}
        options={optionsOf(value, true)}
        onChange={(rank) => write((data) => void Object.assign(data, { value: Number(rank) }))}
        description={hasTexts ? settings.texts : ''}
      />
      <Select
        label={settings.previous}
        value={previous === null ? NONE : `${previous}`}
        options={[{ value: NONE, label: settings.none }, ...optionsOf(previous, true)]}
        onChange={(rank) =>
          write((data) => void Object.assign(data, { previous: rank === NONE ? null : Number(rank) }))
        }
      />
    </>
  );
}

function ShownColumns({ block, table, edit }: { block: BlockOf<'table'>; table: Typed; edit: Edit }) {
  const { data, decor } = block;
  if (data.from !== 'table') return null;
  const { columns: shown } = data;
  return (
    <>
      <fieldset className={styles.group}>
        <legend>{settings.columns}</legend>
        {table.columns.map(({ name }, rank) => (
          <label key={rank} className={styles.check}>
            <input
              type="checkbox"
              checked={shown.includes(rank)}
              // One at least.
              disabled={shown.length === 1 && shown[0] === rank}
              onChange={({ target }) =>
                edit(({ data }) => {
                  if (!('columns' in data)) return;
                  data.columns = target.checked
                    ? [...data.columns, rank].sort((a, b) => a - b)
                    : data.columns.filter((one) => one !== rank);
                })
              }
            />
            {name}
          </label>
        ))}
      </fieldset>
      {(['bars', 'heat'] as const).map((name) => (
        <label key={name} className={styles.check}>
          <input
            type="checkbox"
            checked={decor[name]}
            onChange={({ target }) =>
              edit((block) => {
                if (block.type === 'table') block.decor[name] = target.checked;
              })
            }
          />
          {chartTexts.decors[name]}
        </label>
      ))}
    </>
  );
}
