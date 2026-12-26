import type { LayerFacts, LayerFilter } from '@mapstudio/core';
import { Button, Select, TextField } from '@mapstudio/ui';
import { type ReactNode, useState } from 'react';
import { focusHeading } from '../focus.ts';
import { decimal, numberIn } from '../numbers.ts';
import { panelTexts } from '../texts/map-panel.ts';
import styles from './map-panel.module.css';
import type { MapSection } from './section.ts';

const say = panelTexts.filter;
export const MOST = 5;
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
/** The test that these words make. A text: why they make none. */
export function testOf(is: Test['is'], kind: Kind, { values, from, to }: Typed): Test | string {
  if (is === 'entity') return { is };
  if (is === 'period') return { is, period: null };
  if (is === 'between') {
    const [low, high] = [from, to].map((text) => (text.trim() ? numberIn(text) : undefined));
    if (low === null || high === null || (low === undefined && high === undefined)) return say.wrongNumber;
    if (low !== undefined && high !== undefined && low > high) return say.wrongOrder;
    return { is, from: low ?? null, to: high ?? null };
  }
  const all = [...new Set(values.split(';').map((value) => value.trim()))].filter(Boolean);
  if (all.length === 0 || all.length > 50 || all.some((value) => value.length > 200)) return say.wrongValues;
  if (kind !== 'number') return { is, values: all };
  const numbers = all.map(numberIn);
  return numbers.includes(null) ? say.wrongNumber : { is, values: numbers as number[] };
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

/** The filters of one layer, all of them together. What is typed is only applied by the button. */
export function FilterFields({ layer, chosen, policy, onChange }: MapSection): ReactNode {
  const { fields } = chosen;
  const filters = layer?.filters ?? [];
  const [name, setName] = useState('');
  const [wanted, setWanted] = useState<Test['is'] | null>(null);
  const [typed, setTyped] = useState<Typed>({ values: '', from: '', to: '' });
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
    const test = testOf(is, field.kind, typed);
    if (typeof test === 'string') return setError(test);
    focusHeading();
    onChange(panelTexts.steps.filter, (setting) => {
      setting.filters.push({ field: field.name, test });
    });
    setName('');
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
              {is === 'one-of' && text('values', say.values, error)}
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
