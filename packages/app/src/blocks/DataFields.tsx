import {
  type DataRequest,
  type GroupBy,
  type Indicator,
  isoDateSchema,
  type Period,
  type TimeUnit,
  withinLimits,
} from '@mapstudio/core';
import { Button, Select, TextField } from '@mapstudio/ui';
import { type ReactNode, useState } from 'react';
import { todayIn, type VersionState } from '../data/useBlockData.ts';
import { altOf, type BlockData } from '../page/content.ts';
import { texts } from '../texts.ts';
import { changeIndicator, type DataBlock, refOf } from './data-blocks.ts';

const { fields, errors, units, periods, compare: comparisons } = texts.blocks;

/** Changes one block. With `field`, what is typed there in one go is one step to undo. */
export type Edit = (recipe: (block: DataBlock) => void, field?: string) => void;
type EditRequest = (recipe: (data: DataRequest) => void, field?: string) => void;

/** What is typed stays as it is, with its error. Only a valid value is written. */
function Checked({
  label,
  value,
  check,
  onChange,
  description,
}: {
  label: string;
  value: string;
  check: (text: string) => string | null;
  onChange: (text: string) => void;
  description?: string;
}): ReactNode {
  const [typed, setTyped] = useState({ text: value, written: value });
  // Once the value changes elsewhere, by an undo for example, that one is shown.
  const text = typed.written === value ? typed.text : value;
  return (
    <TextField
      label={label}
      value={text}
      error={check(text)}
      {...(description !== undefined && { description })}
      onChange={(next) => {
        const isValid = check(next) === null;
        setTyped({ text: next, written: isValid ? next : value });
        if (isValid) onChange(next);
      }}
    />
  );
}
const words = (max: number) => (text: string) => {
  if (text.length > max) return errors.tooLong(max);
  // Refused by the definition, as a whole.
  return withinLimits(text) ? null : errors.unreadable;
};
function Whole({
  min,
  max,
  onChange,
  value,
  label,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}) {
  const check = (text: string) =>
    /^[1-9]\d*$/.test(text) && Number(text) >= min && Number(text) <= max ? null : errors.number(min, max);
  return (
    <Checked label={label} value={`${value}`} check={check} onChange={(text) => onChange(Number(text))} />
  );
}

type Days = { from: string; to: string };
const isDay = (day: string) =>
  isoDateSchema.safeParse(day).success && day >= '1900-01-01' && day <= '2200-12-31';
/** Written together: a first day after the last one is no period. */
function Between({ from, to, onChange }: Days & { onChange: (days: Days) => void }) {
  const [typed, setTyped] = useState({ from, to, written: `${from} ${to}` });
  const days = typed.written === `${from} ${to}` ? typed : { from, to };
  const type = (change: Partial<Days>) => {
    const next = { from: days.from, to: days.to, ...change };
    const isValid = isDay(next.from) && isDay(next.to) && next.from <= next.to;
    setTyped({ ...next, written: isValid ? `${next.from} ${next.to}` : `${from} ${to}` });
    if (isValid) onChange(next);
  };
  const isLate = isDay(days.from) && isDay(days.to) && days.from > days.to;
  return (
    <>
      <TextField
        type="date"
        label={fields.from}
        value={days.from}
        error={isDay(days.from) ? null : errors.day}
        onChange={(day) => type({ from: day })}
      />
      <TextField
        type="date"
        label={fields.to}
        value={days.to}
        error={isLate ? errors.order : isDay(days.to) ? null : errors.day}
        onChange={(day) => type({ to: day })}
      />
    </>
  );
}

type PeriodChoice = keyof typeof periods;
const choiceOf = (period: Period | undefined): PeriodChoice => {
  if (!period) return 'page';
  if (period.kind === 'last-complete') return period.unit;
  return period.kind === 'year' ? 'one-year' : period.kind;
};
function periodOf(choice: Exclude<PeriodChoice, 'page'>, timeZone: string): Period {
  // The last whole year: these are only first values, to change in the next field.
  const year = todayIn(timeZone).year - 1;
  switch (choice) {
    case 'one-year':
      return { kind: 'year', year };
    case 'last-months':
      return { kind: 'last-months', count: 12 };
    case 'between':
      return { kind: 'between', from: `${year}-01-01`, to: `${year}-12-31` };
    default:
      return { kind: 'last-complete', unit: choice };
  }
}
const optionsOf = <T extends string>(labels: Record<T, string>) =>
  (Object.entries(labels) as [T, string][]).map(([value, label]) => ({ value, label }));

function PeriodFields({ data, timeZone, edit }: { data: DataRequest; timeZone: string; edit: EditRequest }) {
  const { period } = data;
  return (
    <>
      <Select
        label={fields.period}
        value={choiceOf(period)}
        options={optionsOf(periods)}
        onChange={(choice) =>
          edit((data) => {
            if (choice === 'page') delete data.period;
            else data.period = periodOf(choice, timeZone);
          })
        }
      />
      {period?.kind === 'year' && (
        <Whole
          label={fields.year}
          min={1900}
          max={2200}
          value={period.year}
          onChange={(year) =>
            edit((data) => {
              if (data.period?.kind === 'year') data.period.year = year;
            }, 'year')
          }
        />
      )}
      {period?.kind === 'last-months' && (
        <Whole
          label={fields.months}
          min={1}
          max={120}
          value={period.count}
          onChange={(count) =>
            edit((data) => {
              if (data.period?.kind === 'last-months') data.period.count = count;
            }, 'months')
          }
        />
      )}
      {period?.kind === 'between' && (
        <Between
          from={period.from}
          to={period.to}
          onChange={(days) =>
            edit((data) => {
              if (data.period?.kind === 'between') Object.assign(data.period, days);
            }, 'days')
          }
        />
      )}
    </>
  );
}

const keyOf = (groupBy: GroupBy) => {
  if (groupBy.kind === 'none') return 'none';
  return groupBy.kind === 'time' ? `time ${groupBy.unit}` : `dimension ${groupBy.dimension}`;
};
function groupOf(key: string, limit: number): GroupBy {
  const [kind, name = ''] = key.split(' ');
  if (kind === 'time') return { kind, unit: name as TimeUnit };
  return kind === 'dimension' ? { kind, dimension: name, limit } : { kind: 'none' };
}
function GroupFields({
  data: { groupBy },
  indicator,
  edit,
}: {
  data: DataRequest;
  indicator: Indicator;
  edit: EditRequest;
}) {
  const known = [
    { value: 'none', label: fields.noGroup },
    ...indicator.dimensions.map(({ id, name }) => ({ value: `dimension ${id}`, label: name })),
    ...(indicator.date
      ? optionsOf(units).map(({ value, label }) => ({ value: `time ${value}`, label }))
      : []),
  ];
  const now = keyOf(groupBy);
  const options = known.some(({ value }) => value === now)
    ? known
    : [{ value: now, label: fields.goneGroup, isDisabled: true }, ...known];
  return (
    <>
      <Select
        label={fields.groupBy}
        value={now}
        options={options}
        onChange={(key) =>
          edit((data) => {
            data.groupBy = groupOf(key, data.groupBy.kind === 'dimension' ? data.groupBy.limit : 10);
            // The second grouping needs a first one.
            if (data.groupBy.kind === 'none') data.splitBy = null;
          })
        }
      />
      {groupBy.kind === 'dimension' && (
        <Whole
          label={fields.limit}
          min={2}
          max={50}
          value={groupBy.limit}
          onChange={(limit) =>
            edit((data) => {
              if (data.groupBy.kind === 'dimension') data.groupBy.limit = limit;
            }, 'limit')
          }
        />
      )}
    </>
  );
}

/** The indicator of a block that is not among those offered. */
function labelOf(version: VersionState | undefined, offered: readonly Indicator[]): string {
  if (!version || version.status === 'loading') return texts.loading;
  if (version.status === 'error')
    return version.message === texts.data.unknownIndicator ? fields.gone : fields.unread;
  const { indicator, retired } = version;
  if (retired) return fields.retired(indicator.name, indicator.version);
  const isOlder = offered.some(({ id, version }) => id === indicator.id && version > indicator.version);
  // Otherwise it was published after these settings were read: the one offered may have the same name.
  return (isOlder ? fields.older : fields.numbered)(indicator.name, indicator.version);
}

/** What a block reads. Only the choices that its indicator allows, and why the others are not there. */
export function DataFields({
  data: binding,
  indicators,
  versions,
  timeZone,
  edit: editBlock,
  grouped,
}: {
  data: DataBlock['data'];
  indicators: readonly Indicator[];
  versions: ReadonlyMap<string, VersionState>;
  timeZone: string;
  edit: Edit;
  // False for a key figure, which only shows a total.
  grouped: boolean;
}): ReactNode {
  // A typed table has fields of its own.
  if (binding.from === 'table') return null;
  const data = binding.request;
  const edit: EditRequest = (recipe, field) =>
    editBlock((block) => {
      if (block.data.from === 'catalogue') recipe(block.data.request);
    }, field);
  const offered = indicators.find((one) => refOf(one) === data.indicator);
  const version = versions.get(data.indicator);
  const indicator = offered ?? (version?.status === 'ready' ? version.indicator : undefined);
  const names = indicators.map((one) => ({ value: refOf(one), label: one.name }));
  return (
    <>
      <Select
        label={fields.indicator}
        value={data.indicator}
        options={
          offered
            ? names
            : [
                { value: data.indicator, label: labelOf(version, indicators), isDisabled: !indicator },
                ...names,
              ]
        }
        onChange={(ref) => {
          const next = indicators.find((one) => refOf(one) === ref);
          if (next) edit((data) => changeIndicator(data, next));
        }}
      />
      {indicator && grouped && <GroupFields data={data} indicator={indicator} edit={edit} />}
      {indicator?.date && (
        <>
          <PeriodFields data={data} timeZone={timeZone} edit={edit} />
          <Select
            label={fields.compare}
            value={data.compare}
            options={optionsOf(comparisons)}
            onChange={(compare) =>
              edit((data) => {
                data.compare = compare;
              })
            }
          />
        </>
      )}
      {indicator && !indicator.date && <p>{texts.data.refusals['no-date-field']}</p>}
    </>
  );
}

/** What the application writes until the author does. */
export function WordFields({
  block,
  data,
  edit,
}: {
  block: DataBlock;
  data: BlockData | null;
  edit: Edit;
}): ReactNode {
  const name = block.type === 'kpi' ? block.label : block.title;
  const write = (words: { name?: string | null; alt?: string | null }) => (block: DataBlock) => {
    block.mode = 'locked';
    if (words.alt !== undefined) block.alt = words.alt;
    if (words.name === undefined) return;
    if (block.type === 'kpi') block.label = words.name;
    else block.title = words.name;
  };
  // Fields made again: what was refused in them is not in the block, which cannot clear it.
  const [restored, setRestored] = useState(0);
  const automatic = data?.status === 'ready' ? altOf({ ...block, alt: null }, data) : null;
  return (
    <>
      <Checked
        key={`name-${restored}`}
        label={block.type === 'kpi' ? fields.label : fields.title}
        value={name ?? ''}
        check={words(200)}
        onChange={(text) => edit(write({ name: text.trim() ? text : null }), 'name')}
      />
      <Checked
        key={`alt-${restored}`}
        label={fields.alt}
        value={block.alt ?? ''}
        check={words(1000)}
        onChange={(text) => edit(write({ alt: text.trim() ? text : null }), 'alt')}
        description={automatic ? fields.automatic(automatic) : ''}
      />
      <Button
        onPress={() => {
          edit((block) => {
            write({ name: null, alt: null })(block);
            block.mode = 'auto';
          });
          setRestored(restored + 1);
        }}
      >
        {fields.restore}
      </Button>
    </>
  );
}
