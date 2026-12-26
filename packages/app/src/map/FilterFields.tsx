import type { LayerFacts, LayerFilter } from '@mapstudio/core';
import { Button, Select, TextField } from '@mapstudio/ui';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { focusHeading } from '../focus.ts';
import { decimal, numberIn } from '../numbers.ts';
import { panelTexts } from '../texts/map-panel.ts';
import styles from './map-panel.module.css';
import type { MapSection } from './section.ts';

const say = panelTexts.filter;
export const MOST = 5;
const MOST_VALUES = 50;
type Test = LayerFilter['test'];
type Kind = LayerFacts['fields'][number]['kind'];
/** What the server can be asked for each kind of field. */
const TESTS: Record<Kind, readonly Test['is'][]> = {
  text: ['one-of', 'entity'],
  number: ['one-of', 'between', 'entity'],
  date: ['period'],
  other: [],
};

type Typed = { values: string; from: string; to: string };
type Value = string | number;
/** The test that these words make, with the values picked among those proposed. A text: why they make none. */
export function testOf(
  is: Test['is'],
  kind: Kind,
  { values, from, to }: Typed,
  picked: readonly Value[] = [],
): Test | string {
  if (is === 'entity') return { is };
  if (is === 'period') return { is, period: null };
  if (is === 'between') {
    const [low, high] = [from, to].map((text) => (text.trim() ? numberIn(text) : undefined));
    if (low === null || high === null || (low === undefined && high === undefined)) return say.wrongNumber;
    if (low !== undefined && high !== undefined && low > high) return say.wrongOrder;
    return { is, from: low ?? null, to: high ?? null };
  }
  const all = [...new Set(values.split(';').map((value) => value.trim()))].filter(Boolean);
  if (all.some((value) => value.length > 200)) return say.wrongValues;
  const read = kind === 'number' ? all.map(numberIn) : all;
  const known = [...new Set([...picked, ...read])];
  if (known.length === 0 || known.length > MOST_VALUES) return say.wrongValues;
  return known.includes(null) ? say.wrongNumber : { is, values: known as Value[] };
}
export function wordsOf({ field, test }: LayerFilter, fields: LayerFacts['fields']): string {
  const name = fields.find((one) => one.name === field)?.alias || field;
  const written = (value: number | null) => (value === null ? null : decimal(value));
  const what =
    test.is === 'one-of'
      ? test.values.map((value) => (typeof value === 'number' ? decimal(value) : value)).join(' ; ')
      : test.is === 'between'
        ? say.range(written(test.from), written(test.to))
        : say.tests[test.is];
  return say.says(name, what);
}

/** The values of a field, to pick. When they cannot be read, the person writes them. */
function Values({
  field,
  valuesOf,
  picked,
  onPick,
}: {
  field: string;
  valuesOf: MapSection['valuesOf'];
  picked: readonly Value[];
  onPick: (picked: readonly Value[]) => void;
}): ReactNode {
  const [found, setFound] = useState<readonly Value[] | 'failed' | null>(null);
  const read = useRef(valuesOf);
  read.current = valuesOf;
  useEffect(() => {
    const stop = new AbortController();
    read.current(field, stop.signal).then(
      (values) => stop.signal.aborted || setFound(values),
      () => stop.signal.aborted || setFound('failed'),
    );
    return () => stop.abort();
  }, [field]);
  // An empty text cannot be told from no value, and a filter does not hold a long one.
  const fit = Array.isArray(found)
    ? found.filter((value) => `${value}`.trim() && `${value}`.length <= 200)
    : [];
  const shown = fit.slice(0, MOST_VALUES);
  return (
    <>
      <p role="status">
        {found === null
          ? say.reading
          : found === 'failed' || shown.length === 0
            ? say.notRead
            : fit.length > shown.length && say.most}
      </p>
      {shown.length > 0 && (
        <fieldset className={styles.values}>
          <legend>{say.proposed}</legend>
          {shown.map((value) => (
            <label key={`${typeof value} ${value}`} className={styles.check}>
              <input
                type="checkbox"
                checked={picked.includes(value)}
                onChange={({ target }) =>
                  onPick(target.checked ? [...picked, value] : picked.filter((one) => one !== value))
                }
              />
              {typeof value === 'number' ? decimal(value) : value}
            </label>
          ))}
        </fieldset>
      )}
    </>
  );
}

/** The filters of one layer, all of them together. What is typed is only applied by the button. */
export function FilterFields({ layer, chosen, policy, valuesOf, onChange }: MapSection): ReactNode {
  const { fields } = chosen;
  const filters = layer?.filters ?? [];
  const [name, setName] = useState('');
  const [wanted, setWanted] = useState<Test['is'] | null>(null);
  const [typed, setTyped] = useState<Typed>({ values: '', from: '', to: '' });
  const [picked, setPicked] = useState<readonly Value[]>([]);
  const [error, setError] = useState<string | null>(null);
  const known = fields.filter(
    ({ name, kind }) => TESTS[kind].length > 0 && (policy?.filterFields?.includes(name) ?? true),
  );
  const field = known.find((one) => one.name === name);
  const tests = field ? TESTS[field.kind] : [];
  const is = tests.find((test) => test === wanted) ?? tests[0];
  const text = (key: keyof Typed, label: string, error: string | null = null) => (
    <TextField
      label={label}
      value={typed[key]}
      error={error}
      onChange={(value) => {
        setTyped({ ...typed, [key]: value });
        setError(null);
      }}
    />
  );
  const add = () => {
    if (!field || !is) return;
    const test = testOf(is, field.kind, typed, is === 'one-of' ? picked : []);
    if (typeof test === 'string') return setError(test);
    focusHeading();
    onChange(panelTexts.steps.filter, (setting) => {
      setting.filters.push({ field: field.name, test });
    });
    setName('');
    setPicked([]);
    setTyped({ values: '', from: '', to: '' });
  };
  return (
    <div className={styles.group}>
      {filters.length === 0 ? (
        <p>{say.none}</p>
      ) : (
        <ul className={styles.filters}>
          {filters.map((filter, i) => {
            const words = wordsOf(filter, fields);
            return (
              <li key={`${i} ${words}`}>
                <span>{words}</span>
                <Button
                  aria-label={say.remove(words)}
                  onPress={() => {
                    focusHeading();
                    onChange(panelTexts.steps.filter, (setting) => {
                      setting.filters.splice(i, 1);
                    });
                  }}
                >
                  {say.removeShort}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {filters.length >= MOST ? (
        <p>{say.full}</p>
      ) : known.length === 0 ? (
        <p>{policy?.filterFields ? say.notAllowed : say.noField}</p>
      ) : (
        <>
          <Select
            label={say.field}
            value={field?.name ?? ''}
            options={[
              { value: '', label: say.choose },
              ...known.map(({ name, alias }) => ({ value: name, label: alias || name })),
            ]}
            onChange={(name) => {
              setName(name);
              setPicked([]);
              setError(null);
            }}
          />
          {field && is && (
            <>
              <Select
                label={say.test}
                value={is}
                options={tests.map((test) => ({ value: test, label: say.tests[test] }))}
                onChange={(test) => {
                  setWanted(test);
                  setError(null);
                }}
              />
              {is === 'one-of' && (
                <>
                  <Values
                    key={field.name}
                    {...{ valuesOf, picked }}
                    field={field.name}
                    onPick={(values) => {
                      setPicked(values);
                      setError(null);
                    }}
                  />
                  {text('values', say.otherValues, error)}
                </>
              )}
              {is === 'between' && (
                <>
                  {text('from', say.from)}
                  {text('to', say.to, error)}
                </>
              )}
              <Button onPress={add}>{say.add}</Button>
            </>
          )}
        </>
      )}
    </div>
  );
}
