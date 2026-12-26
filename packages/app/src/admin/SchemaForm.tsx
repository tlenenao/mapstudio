import { Button, TextField } from '@mapstudio/ui';
import { type ReactNode, type RefObject, useId, useMemo, useRef, useState } from 'react';
import { texts } from '../texts/admin.ts';
import styles from './admin.module.css';
import {
  answerOf,
  type Draft,
  type Errors,
  type Field,
  type FormSchema,
  fieldsOf,
  identifierOf,
  type Label,
  type Labels,
  listOf,
  own,
  recordOf,
} from './fields.ts';

export type Choice = { value: string; label: string };
type Words = {
  labels: Labels;
  /** By pointer. */
  errors: Errors;
  /** By path: a text field with choices is a list. For a record: its keys. */
  choices?: Readonly<Record<string, readonly Choice[]>>;
  /** By path: what is said under a field. */
  notes?: Readonly<Record<string, ReactNode>>;
  /** The paths that cannot change, and those that are not shown. */
  locked?: readonly string[];
  hidden?: readonly string[];
};
type Change = (value: unknown) => void;
type ControlProps = {
  field: Field;
  /** The pointer of the value. */
  at: string;
  value: unknown;
  onChange: Change;
  onCommit?: (() => void) | undefined;
  words: Words;
  title?: string;
};
const say = texts.form;
const NO_LABEL: Label = { label: '' };

/** After the next render. */
const focusIn = (box: RefObject<HTMLElement | null>, selector: string) =>
  requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(selector)?.focus());
/** The control of an answer, by pointer. */
export const focusAnswer = (at: string): void =>
  document.querySelector<HTMLElement>(`[data-at="${at}"] :is(input, select, textarea)`)?.focus();
/** The first answer to correct, if one is on the page. */
export function focusFirstError(form: HTMLElement | null): boolean {
  const wrong = form
    ?.querySelector('[data-wrong]')
    ?.querySelector<HTMLElement>('input, select, textarea, button');
  wrong?.focus();
  return Boolean(wrong);
}
const wrongIf = (error: string | undefined) => (error ? { 'data-wrong': '' } : {});

type Aria = { id: string; 'aria-describedby': string; 'aria-invalid': boolean };
/** What `TextField` of `ui` gives to its input, around a native control. */
function Described({
  label,
  help,
  error,
  children,
}: {
  label: string;
  help: string | undefined;
  error: string | undefined;
  children: (aria: Aria) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={styles.field} {...wrongIf(error)}>
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-describedby': `${id}-help ${id}-error`, 'aria-invalid': Boolean(error) })}
      <div id={`${id}-help`} className={styles.help}>
        {help}
      </div>
      <div id={`${id}-error`} className={styles.error} aria-live="polite">
        {error}
      </div>
    </div>
  );
}
function Group({
  label,
  help,
  error,
  children,
}: Omit<Parameters<typeof Described>[0], 'children'> & { children: ReactNode }) {
  const id = useId();
  return (
    <fieldset className={styles.group} aria-describedby={`${id}-help ${id}-error`} {...wrongIf(error)}>
      <legend>{label}</legend>
      <div id={`${id}-help`} className={styles.help}>
        {help}
      </div>
      <div id={`${id}-error`} className={styles.error} aria-live="polite">
        {error}
      </div>
      {children}
    </fieldset>
  );
}

// No identifier and no field of a layer has a colon.
const NULL = 'null:';
function Options({
  field,
  value,
  onChange,
  words,
  label,
  title,
  error,
  options,
}: Omit<ControlProps, 'at'> & {
  label: Label;
  title: string;
  error: string | undefined;
  options: readonly Choice[];
}) {
  const isNone = value === null && label.none !== undefined;
  const shown = isNone ? NULL : typeof value === 'string' ? value : '';
  const nothing = !field.isNullable && label.none ? label.none : options.length ? say.choose : say.nothing;
  // Loaded late, or of another layer: the answer stays, and is seen.
  const isAbsent = shown !== '' && !isNone && !options.some((option) => option.value === shown);
  return (
    <div>
      <Described label={title} help={label.help} error={error}>
        {(aria) => (
          <select
            {...aria}
            value={shown}
            onChange={({ target }) =>
              onChange(target.value === NULL ? null : target.value === '' ? undefined : target.value)
            }
          >
            {(shown === '' || !field.isNullable || label.none === undefined) && (
              <option value="">{nothing}</option>
            )}
            {field.isNullable && label.none !== undefined && <option value={NULL}>{label.none}</option>}
            {isAbsent && <option value={shown}>{say.absent(shown)}</option>}
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        )}
      </Described>
      {words.notes?.[field.path]}
    </div>
  );
}

const textOf = (value: unknown) =>
  typeof value === 'number' ? String(value).replace('.', ',') : typeof value === 'string' ? value : '';

function Typed({
  field,
  value,
  onChange,
  onCommit,
  label,
  title,
  error,
}: Omit<ControlProps, 'at' | 'words'> & {
  label: Label;
  title: string;
  error: string | undefined;
}) {
  const name = field.isOptional || field.type === 'list' ? say.optional(title) : title;
  if (label.isLong)
    return (
      <Described label={name} help={label.help} error={error}>
        {(aria) => (
          <textarea
            {...aria}
            rows={3}
            value={Array.isArray(value) ? value.join('\n') : textOf(value)}
            onChange={({ target }) => onChange(target.value)}
          />
        )}
      </Described>
    );
  return (
    <div {...wrongIf(error)}>
      <TextField
        label={name}
        value={textOf(value)}
        onChange={onChange}
        {...(onCommit ? { onCommit } : {})}
        description={label.help ?? ''}
        error={error ?? null}
      />
    </div>
  );
}

// What was typed while the choices were not there is one a line.
const linesOf = (value: unknown): readonly string[] =>
  (typeof value === 'string' ? value.split('\n') : listOf(value)).flatMap((line) =>
    typeof line === 'string' && line.trim() ? line.trim() : [],
  );
/** Some of the choices, each with its box. */
function Several({
  value,
  onChange,
  options,
}: Pick<ControlProps, 'value' | 'onChange'> & { options: readonly Choice[] }) {
  const chosen = linesOf(value);
  // Of another layer, or gone from this one: it stays, and is seen.
  const absent = chosen.filter((one) => !options.some((option) => option.value === one));
  return [...options, ...absent.map((one) => ({ value: one, label: say.absent(one) }))].map((option) => (
    <label key={option.value} className={styles.choice}>
      <input
        type="checkbox"
        checked={chosen.includes(option.value)}
        onChange={({ target }) =>
          onChange(target.checked ? [...chosen, option.value] : chosen.filter((one) => one !== option.value))
        }
      />
      {option.label}
    </label>
  ));
}
/** The choices of the items of a list. Undefined: they are typed. */
function optionsOf(item: Field, words: Words): readonly Choice[] | undefined {
  if (item.type !== 'choice') return words.choices?.[item.path];
  const { options } = words.labels[item.path] ?? NO_LABEL;
  return item.options.map((value) => ({ value, label: options?.[value] ?? value }));
}

/** Null or a value: two radio buttons, and none chosen for the person. */
function Nullable({ field, at, value, onChange, words, title }: ControlProps & { title: string }) {
  const label = words.labels[field.path] ?? NO_LABEL;
  const name = useId();
  // The arrows of the keyboard go through both: coming back finds what was typed.
  const kept = useRef<unknown>(undefined);
  const isSome = value !== undefined && value !== null;
  const isNumber = field.type === 'number';
  const several = field.type === 'list' ? optionsOf(field.item, words) : undefined;
  const first = isNumber ? '' : field.type === 'list' ? [] : {};
  const [, ofLine] =
    (field.type === 'list' && Object.entries(words.errors).find(([path]) => path.startsWith(`${at}/`))) || [];
  const isTyped = isNumber || (field.type === 'list' && !several);
  const choose = (next: boolean) => {
    if (next === isSome && value !== undefined) return;
    if (isSome) kept.current = value;
    onChange(next ? (kept.current ?? first) : null);
  };
  const radio = (text: string | undefined, isChecked: boolean, isValue: boolean) => (
    <label className={styles.choice}>
      <input type="radio" name={name} checked={isChecked} onChange={() => choose(isValue)} />
      {text}
    </label>
  );
  return (
    <Group
      label={title}
      help={label.help}
      error={isSome && isTyped ? undefined : (words.errors[at] ?? ofLine)}
    >
      {radio(label.some, isSome, true)}
      {isSome && (
        <div className={styles.inner}>
          {isTyped ? (
            <Typed
              field={{ ...field, isOptional: false }}
              value={value}
              onChange={onChange}
              label={{
                ...{ label: label.inner ?? '', help: label.amount ?? '' },
                ...(label.isLong ? { isLong: true } : {}),
              }}
              title={label.inner ?? ''}
              error={words.errors[at] ?? ofLine}
            />
          ) : several ? (
            <Several value={value} onChange={onChange} options={several} />
          ) : (
            field.type === 'object' && (
              <Fields fields={field.fields} at={at} value={value} onChange={onChange} words={words} />
            )
          )}
          {label.empty && <p role="status">{linesOf(value).length === 0 && label.empty}</p>}
        </div>
      )}
      {radio(label.none, value === null, false)}
    </Group>
  );
}

function List({
  field,
  item,
  at,
  value,
  onChange,
  words,
  title,
}: ControlProps & { item: Field; title: string }) {
  const label = words.labels[field.path] ?? NO_LABEL;
  const items = listOf(value);
  // Its own items and button, by their place: an item may hold another list.
  const box = useRef<HTMLDivElement>(null);
  // What a removed item kept must not go to the next one.
  const [turn, setTurn] = useState(0);
  const add = () => {
    onChange([...items, {}]);
    focusIn(box, `[data-item="${at}/${items.length}"] :is(input, select)`);
  };
  const remove = (rank: number) => {
    onChange(items.filter((_, i) => i !== rank));
    setTurn(turn + 1);
    focusIn(box, `[data-add="${at}"] button`);
  };
  return (
    <div ref={box}>
      <Group label={title} help={label.help} error={words.errors[at]}>
        {items.map((each, rank) => {
          const name = say.rank(label.item ?? '', rank + 1);
          return (
            <fieldset key={`${turn}-${rank}`} data-item={`${at}/${rank}`} className={styles.group}>
              <legend>{name}</legend>
              {item.type === 'object' && (
                <Fields
                  fields={item.fields}
                  at={`${at}/${rank}`}
                  value={each}
                  onChange={(next) => onChange(items.map((old, i) => (i === rank ? next : old)))}
                  words={words}
                />
              )}
              <div>
                <Button aria-label={`${say.remove} : ${name}`} onPress={() => remove(rank)}>
                  {say.remove}
                </Button>
              </div>
            </fieldset>
          );
        })}
        <div data-add={at}>
          <Button onPress={add}>{label.add}</Button>
        </div>
      </Group>
    </div>
  );
}

function Control(props: ControlProps): ReactNode {
  const { field, at, value: given, onChange, words } = props;
  const label = words.labels[field.path] ?? NO_LABEL;
  const title = props.title ?? label.label;
  const value = answerOf(field, given);
  const error = words.errors[at];
  const all = { ...props, value, label, title, error };
  const choices = words.choices?.[field.path];

  if (words.locked?.includes(field.path))
    return (
      <p className={styles.locked}>
        <strong>{title}</strong> {textOf(value)}
      </p>
    );
  switch (field.type) {
    case 'text':
      return (
        <div data-at={at}>
          {choices ? <Options {...all} options={choices} /> : <Typed {...all} />}
          {!choices && words.notes?.[field.path]}
        </div>
      );
    case 'choice': {
      const options = field.options.map((option) => ({
        value: option,
        label: label.options?.[option] ?? option,
      }));
      return <Options {...all} options={options} />;
    }
    case 'number':
      return (
        <>
          {field.isNullable ? <Nullable {...all} /> : <Typed {...all} />}
          {words.notes?.[field.path]}
        </>
      );
    case 'boolean':
      return (
        <label className={styles.choice}>
          <input
            type="checkbox"
            checked={value === true}
            onChange={({ target }) => onChange(target.checked)}
          />
          {title}
        </label>
      );
    case 'object':
      if (field.isNullable) return <Nullable {...all} />;
      return (
        <Group label={title} help={label.help} error={error}>
          <Fields fields={field.fields} at={at} value={value} onChange={onChange} words={words} />
        </Group>
      );
    case 'list': {
      if (field.isNullable) return <Nullable {...all} />;
      if (field.item.type === 'object') return <List {...all} item={field.item} />;
      const [, ofItem] = Object.entries(words.errors).find(([path]) => path.startsWith(`${at}/`)) ?? [];
      return (
        <>
          <Typed {...all} error={error ?? ofItem} />
          {words.notes?.[field.path]}
        </>
      );
    }
    case 'record': {
      const rows = new Map(choices?.map((choice) => [choice.value, choice.label]));
      // Written before its zoning was taken out of the configuration.
      for (const key of Object.keys(recordOf(value))) if (!rows.has(key)) rows.set(key, key);
      return (
        <Group label={title} help={rows.size ? label.help : label.none} error={error}>
          {[...rows].map(([key, name]) => (
            <Control
              key={key}
              field={field.item}
              at={`${at}/${key}`}
              title={name}
              value={own(value, key)}
              onChange={(next) => onChange({ ...recordOf(value), [key]: next })}
              words={words}
            />
          ))}
        </Group>
      );
    }
    case 'union': {
      const { tag, variants } = field;
      const chosen = own(value, tag);
      const fields =
        typeof chosen === 'string' && Object.hasOwn(variants, chosen) ? variants[chosen] : undefined;
      const options = Object.keys(variants)
        .filter((each) => each === chosen || !label.later?.includes(each))
        .map((each) => ({ value: each, label: label.options?.[each] ?? each }));
      return (
        <Group label={title} help={label.help} error={error}>
          <Options
            field={field}
            value={chosen}
            // The answers of the other kinds stay: coming back finds them.
            onChange={(next) => onChange({ ...recordOf(value), [tag]: next })}
            words={{ ...words, notes: {} }}
            label={NO_LABEL}
            title={label.inner ?? ''}
            error={words.errors[`${at}/${tag}`]}
            options={options}
          />
          {fields && <Fields fields={fields} at={at} value={value} onChange={onChange} words={words} />}
        </Group>
      );
    }
  }
}

function Fields({
  fields,
  at,
  value,
  onChange,
  words,
}: {
  fields: readonly Field[];
  at: string;
  value: unknown;
  onChange: Change;
  words: Words;
}) {
  const { labels, locked = [], hidden = [] } = words;
  const order = Object.keys(labels);
  const shown = fields
    .filter(({ path }) => !hidden.includes(path))
    .sort((a, b) => order.indexOf(a.path) - order.indexOf(b.path));
  const set = (name: string, next: unknown) => onChange({ ...recordOf(value), [name]: next });
  const id = fields.find(({ name }) => name === 'id');
  /** The identifier follows the name, and never changes one that is there. */
  const nameIt = () => {
    if (id && !locked.includes(id.path) && !own(value, 'id'))
      set('id', identifierOf(textOf(own(value, 'name') ?? own(value, 'label'))));
  };
  return shown.map((field) => (
    <Control
      key={field.name}
      field={field}
      at={`${at}/${field.name}`}
      value={own(value, field.name)}
      onChange={(next) => set(field.name, next)}
      onCommit={field.name === 'name' || field.name === 'label' ? nameIt : undefined}
      words={words}
    />
  ));
}

/** A form for a schema: see `fieldsOf` for the types that it handles. It checks nothing: see `check`. */
export function SchemaForm<T>({
  schema,
  value,
  onChange,
  ...words
}: Words & { schema: FormSchema<T>; value: Draft; onChange: (value: Draft) => void }): ReactNode {
  const fields = useMemo(() => fieldsOf(schema), [schema]);
  return (
    <div className={styles.fields}>
      <Fields
        fields={fields}
        at=""
        value={value}
        onChange={(next) => onChange(recordOf(next))}
        words={words}
      />
    </div>
  );
}
