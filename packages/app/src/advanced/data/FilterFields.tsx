import {
  type AppSettings,
  type Condition,
  type DataFilter,
  type Indicator,
  isGuarded,
  thresholdsOf,
} from '@mapstudio/core';
import { filterWords } from '@mapstudio/data';
import { Button, Select, TextField } from '@mapstudio/ui';
import { Fragment, type ReactNode, useId, useState } from 'react';
import type { BlockData, DataBlock } from '../../data/bindings.ts';
import { shownIn } from '../../data/bindings.ts';
import type { VersionState } from '../../data/useBlockData.ts';
import { blockOf } from '../../editor/announce.ts';
import { focusHeading } from '../../focus.ts';
import { numberIn } from '../../numbers.ts';
import { dataFilterTexts as say } from '../../texts/data-filter.ts';
import type { Change } from '../AdvancedPanel.tsx';
import styles from '../advanced.module.css';

const MAX_GROUPS = 5;
const MAX_CONDITIONS = 10;
const MAX_VALUES = 50;
const OPS = Object.keys(say.tests) as Condition['op'][];
const NEW = 'new';

type Typed = { picked: readonly string[]; other: string; from: string; to: string };
const EMPTY: Typed = { picked: [], other: '', from: '', to: '' };

const boundIn = (text: string): number | string | null => {
  const [, day, month, year] = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(text) ?? [];
  if (!day || !month || !year) return numberIn(text);
  const written = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  return Number.isNaN(Date.parse(written)) || new Date(written).getUTCDate() !== Number(day) ? null : written;
};
/** What these words make. A text: why they make nothing. */
export function conditionFrom(op: Condition['op'], dimension: string, typed: Typed): Condition | string {
  if (op === 'empty' || op === 'not-empty') return { op, dimension };
  if (op === 'between') {
    const [from, to] = [boundIn(typed.from), boundIn(typed.to)];
    if (from === null || to === null || typeof from !== typeof to) return say.wrongBounds;
    return from > to ? say.wrongOrder : { op, dimension, from, to };
  }
  const written = typed.other
    .split(';')
    .map((value) => value.trim())
    .filter(Boolean);
  const values = [...new Set([...typed.picked, ...written])];
  const isWrong =
    values.length === 0 || values.length > MAX_VALUES || values.some(({ length }) => length > 200);
  return isWrong ? say.wrongValues : { op, dimension, values };
}

/** Without the condition, nor the group that it leaves empty. */
function without(filter: DataFilter, group: number, rank: number): DataFilter | null {
  const groups = filter.groups
    .map((one, i) =>
      i === group ? { ...one, conditions: one.conditions.filter((_, j) => j !== rank) } : one,
    )
    .filter(({ conditions }) => conditions.length > 0);
  return groups.length > 0 ? { ...filter, groups } : null;
}
/** `into`: the rank of a group. Beyond the last one: a group of its own. */
export function withCondition(filter: DataFilter | null, condition: Condition, into: number): DataFilter {
  const { match, groups } = filter ?? { match: 'all' as const, groups: [] };
  if (!groups[into]) return { match, groups: [...groups, { match: 'all', conditions: [condition] }] };
  return {
    match,
    groups: groups.map((one, i) =>
      i === into ? { ...one, conditions: [...one.conditions, condition] } : one,
    ),
  };
}

export type KnownValues = readonly { code: string; label: string }[];
/** What a block counts, by the dimensions that its indicator declares. */
export function FilterFields({
  filter,
  indicator,
  isProtected,
  valuesOf,
  onChange,
}: {
  filter: DataFilter | null;
  indicator: Indicator;
  /** Its service has a threshold: a filter would be refused. */
  isProtected: boolean;
  /** Those of a dimension that are already known, without a request. */
  valuesOf: (dimension: string) => KnownValues;
  onChange: (filter: DataFilter | null) => void;
}): ReactNode {
  const id = useId();
  const [first] = indicator.dimensions;
  const [chosen, setChosen] = useState<string | null>(null);
  const [op, setOp] = useState<Condition['op']>('in');
  const [into, setInto] = useState<string | null>(null);
  const [typed, setTyped] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  if (isProtected && !filter) return <p>{say.protected}</p>;
  if (!first && !filter) return <p>{say.noDimension}</p>;
  const dimension = indicator.dimensions.find((one) => one.id === chosen) ?? first;
  const groups = filter?.groups ?? [];
  const open = groups.flatMap(({ conditions }, i) => (conditions.length < MAX_CONDITIONS ? [i] : []));
  const targets = [...open.map(String), ...(groups.length < MAX_GROUPS ? [NEW] : [])];
  const target = into !== null && targets.includes(into) ? into : targets[0];
  const known = dimension ? valuesOf(dimension.id).slice(0, MAX_VALUES) : [];
  const type = (change: Partial<Typed>) => {
    setTyped({ ...typed, ...change });
    setError(null);
  };
  const text = (key: 'other' | 'from' | 'to', label: string, error: string | null = null) => (
    <TextField label={label} value={typed[key]} error={error} onChange={(value) => type({ [key]: value })} />
  );
  const add = () => {
    if (!dimension || target === undefined) return;
    const condition = conditionFrom(op, dimension.id, typed);
    if (typeof condition === 'string') return setError(condition);
    onChange(withCondition(filter, condition, target === NEW ? groups.length : Number(target)));
    setTyped(EMPTY);
  };
  const matchOf = (
    label: string,
    value: DataFilter['match'],
    words: typeof say.matches,
    set: typeof match,
  ) => (
    <Select
      label={label}
      value={value}
      options={(['all', 'any'] as const).map((one) => ({ value: one, label: words[one] }))}
      onChange={set}
    />
  );
  const match = (match: DataFilter['match']) => filter && onChange({ ...filter, match });
  return (
    <section aria-labelledby={id} className={styles.group}>
      <h3 id={id}>{say.title}</h3>
      {isProtected && <p>{say.protected}</p>}
      {!filter && <p>{say.none}</p>}
      {filter && groups.length > 1 && matchOf(say.between, filter.match, say.betweens, match)}
      {filter &&
        groups.map((group, i) => (
          <Fragment key={JSON.stringify([i, group])}>
            {groups.length > 1 && <h4>{say.group(i + 1)}</h4>}
            {group.conditions.length > 1 &&
              matchOf(say.inside(i + 1), group.match, say.matches, (match) =>
                onChange({
                  ...filter,
                  groups: groups.map((one, at) => (at === i ? { ...one, match } : one)),
                }),
              )}
            <ul className={styles.list}>
              {group.conditions.map((condition, rank) => {
                const alone = {
                  match: 'all' as const,
                  groups: [{ match: 'all' as const, conditions: [condition] }],
                };
                const words = filterWords(alone, indicator);
                return (
                  <li key={`${rank} ${words}`}>
                    <span>{words}</span>
                    <Button
                      aria-label={say.remove(words)}
                      onPress={() => {
                        focusHeading();
                        onChange(without(filter, i, rank));
                      }}
                    >
                      {say.removeShort}
                    </Button>
                  </li>
                );
              })}
            </ul>
          </Fragment>
        ))}
      {isProtected || !dimension ? null : target === undefined ? (
        <p>{say.full}</p>
      ) : (
        <>
          <Select
            label={say.dimension}
            value={dimension.id}
            options={indicator.dimensions.map(({ id, name }) => ({ value: id, label: name }))}
            onChange={(id) => {
              setChosen(id);
              type(EMPTY);
            }}
          />
          <Select
            label={say.test}
            value={op}
            options={OPS.map((value) => ({ value, label: say.tests[value] }))}
            onChange={(next) => {
              setOp(next);
              setError(null);
            }}
          />
          {(op === 'in' || op === 'not-in') && (
            <>
              {known.length > 0 && (
                <fieldset className={styles.group}>
                  <legend>{say.known}</legend>
                  {known.map(({ code, label }) => (
                    <label key={code} className={styles.choice}>
                      <input
                        type="checkbox"
                        checked={typed.picked.includes(code)}
                        onChange={({ target }) =>
                          type({
                            picked: target.checked
                              ? [...typed.picked, code]
                              : typed.picked.filter((one) => one !== code),
                          })
                        }
                      />
                      {label}
                    </label>
                  ))}
                </fieldset>
              )}
              {text('other', say.other, error)}
            </>
          )}
          {op === 'between' && (
            <>
              {text('from', say.from)}
              {text('to', say.to, error)}
            </>
          )}
          {groups.length > 0 && (
            <Select
              label={say.into}
              value={target}
              options={targets.map((value) => ({
                value,
                label: value === NEW ? say.newGroup : say.group(Number(value) + 1),
              }))}
              onChange={setInto}
            />
          )}
          <Button onPress={add}>{say.add}</Button>
        </>
      )}
    </section>
  );
}

export type Known = {
  versions: ReadonlyMap<string, VersionState>;
  results: ReadonlyMap<string, BlockData>;
};
/** Those of the catalogue, or those of the groups that the page shows already. */
export function knownValues(
  { dimensions }: Pick<Indicator, 'dimensions'>,
  dimension: string,
  results: Known['results'],
): KnownValues {
  const declared = dimensions.find(({ id }) => id === dimension)?.values;
  if (declared) return declared;
  const found = new Map<string, string>();
  for (const data of results.values()) {
    const { grouping, points = [] } = shownIn(data)?.result ?? {};
    if (grouping?.kind !== 'dimension' || grouping.dimension !== dimension) continue;
    // Neither the others nor the rows without a value: they are no value.
    for (const { key, label } of points) if (!key.startsWith('__')) found.set(key, label);
  }
  return [...found].map(([code, label]) => ({ code, label }));
}
export function DataTab({
  block,
  known: { versions, results },
  settings: { indicators, thresholds },
  change,
}: {
  block: DataBlock;
  known: Known;
  settings: Pick<AppSettings, 'indicators' | 'thresholds'>;
  change: Change;
}): ReactNode {
  if (block.data.from !== 'catalogue') return null;
  const { indicator: ref, filter } = block.data.request;
  const version = versions.get(ref);
  if (version?.status !== 'ready') return <p>{say.notRead}</p>;
  const { indicator } = version;
  const isProtected = isGuarded(indicator.source.layerUrl, [
    ...thresholds,
    ...thresholdsOf([...indicators, indicator]),
  ]);
  return (
    <FilterFields
      {...{ filter, indicator, isProtected }}
      valuesOf={(dimension) => knownValues(indicator, dimension, results)}
      onChange={(filter) =>
        change(say.step, (draft) => {
          const target = blockOf(draft, block.id);
          if (target && 'data' in target && target.data.from === 'catalogue')
            target.data.request.filter = filter;
        })
      }
    />
  );
}
