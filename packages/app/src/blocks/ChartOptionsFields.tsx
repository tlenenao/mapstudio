import {
  type BlockOf,
  type ChartOptions,
  chartRefusal,
  hiddenAnnotations,
  markAt,
  PANELS,
} from '@mapstudio/core';
import { Button, Select, TextField } from '@mapstudio/ui';
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { type BlockData, chartInputOf, markOf, shownIn } from '../data/bindings.ts';
import { focusHeading } from '../focus.ts';
import { chartTexts as say } from '../texts/charts.ts';
import { texts } from '../texts.ts';
import styles from './choices.module.css';
import { Checked, type Edit, words } from './DataFields.tsx';
import type { SpaceOf } from './FormFields.tsx';

type Annotation = ChartOptions['annotations'][number];
type Target = ChartOptions['target'];
type Points = readonly { key: string; label: string }[];
const MAX = 8;
// No key of a group is that long.
const NONE = ' '.repeat(201);

/** As it is written in French. Null: not a number. */
export function numberIn(text: string): number | null {
  const plain = text.replace(/\s/g, '').replace(',', '.');
  return /^[-−]?\d{1,15}(\.\d{1,6})?$/.test(plain) ? Number(plain.replace('−', '-')) : null;
}
const writtenIn = (value: number) => `${value}`.replace('.', ',');
const normal = (text: string) => {
  const value = numberIn(text);
  return value === null ? text : writtenIn(value);
};
const isNumber = (text: string) => (numberIn(text) === null ? say.number : null);
const required = (max: number) => (text: string) => (text.trim() ? words(max)(text) : say.required);

function Value({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <Checked
      label={label}
      value={writtenIn(value)}
      check={isNumber}
      normal={normal}
      onChange={(text) => onChange(numberIn(text) as number)}
    />
  );
}

/** What a key figure or a bar should reach. */
export function TargetFields({
  target,
  onChange,
}: {
  target: Target;
  onChange: (target: Target, field: string) => void;
}): ReactNode {
  return (
    <>
      <Checked
        label={say.target}
        value={target ? writtenIn(target.value) : ''}
        check={(text) => (text.trim() ? isNumber(text) : null)}
        normal={(text) => normal(text.trim())}
        onChange={(text) => {
          const value = numberIn(text);
          onChange(value === null ? null : { value, label: target?.label ?? say.target }, 'target');
        }}
        description={say.noTarget}
      />
      {target && (
        <Checked
          label={say.targetName}
          value={target.label}
          check={required(80)}
          onChange={(label) => onChange({ ...target, label }, 'target-name')}
        />
      )}
    </>
  );
}

/** One of the points of the chart, never typed. */
function PointSelect({
  label,
  value,
  points,
  onChange,
  none,
  description,
}: {
  label: string;
  value: string | null;
  points: Points;
  onChange: (key: string | null) => void;
  none?: string;
  description?: string;
}) {
  const isGone = value !== null && !points.some(({ key }) => key === value);
  return (
    <Select
      label={label}
      value={value ?? NONE}
      options={[
        ...(none === undefined ? [] : [{ value: NONE, label: none }]),
        ...(isGone ? [{ value, label: say.notThere, isDisabled: true }] : []),
        ...points.map(({ key, label }) => ({ value: key, label })),
      ]}
      onChange={(key) => onChange(key === NONE ? null : key)}
      {...(description !== undefined && { description })}
    />
  );
}

const { marks } = texts.blocks;
type AnnotationName = keyof typeof marks;
/** The place of a line or of a zone is not in the data: the author writes it. */
type Typed = 'value' | 'band';
function newAnnotation(name: Exclude<AnnotationName, Typed>, points: Points): Annotation {
  const key = points[0]?.key ?? '';
  switch (name) {
    case 'mean':
      return { kind: 'line', at: 'mean', label: '' };
    case 'previous':
      return { kind: 'band', at: 'previous', label: '' };
    case 'event':
      return { kind: 'event', key, label: marks.event };
    case 'callout':
      return { kind: 'callout', key, label: marks.callout };
  }
}
/** Round values among those that are shown, so that a line or a zone is seen, and away from the axis. */
export function placeIn(values: readonly number[]): { from: number; at: number; to: number } {
  const high = values.length > 0 ? Math.max(...values) : 2;
  const low = Math.min(high, ...values);
  // Of a single value, the bar from the axis.
  const [middle, span] = high === low ? [high / 2, Math.abs(high) || 1] : [(low + high) / 2, high - low];
  // As many decimals as can be typed.
  const step = Math.max(10 ** Math.floor(Math.log10(span / 2)), 1e-6);
  const clean = (value: number) => Number(value.toFixed(6));
  // Zero is the axis.
  const near = clean(Math.round(middle / step) * step) || step;
  const at = values.includes(near) ? clean(near + step / 2) : near;
  return { from: clean(at - step), at, to: clean(at + step) };
}

/** A line or a zone, before it is on the chart: what is proposed is not saved until the author accepts it. */
function NewMark({
  name,
  values,
  onAdd,
  onCancel,
}: {
  name: Typed;
  values: readonly number[];
  onAdd: (annotation: Annotation) => void;
  onCancel: () => void;
}) {
  const [{ from, at, to }] = useState(() => placeIn(values));
  const [typed, setTyped] = useState(name === 'value' ? [writtenIn(at)] : [writtenIn(from), writtenIn(to)]);
  const [low, high] = typed.map(numberIn);
  const isReversed = low != null && high != null && low > high;
  const add = () => {
    if (low == null || high === null || isReversed) return;
    onAdd(
      high === undefined
        ? { kind: 'line', at: low, label: '' }
        : { kind: 'band', at: { from: low, to: high }, label: '' },
    );
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    add();
  };
  return (
    <form className={styles.mark} aria-label={marks[name]} onSubmit={submit}>
      <p className={styles.label}>{marks[name]}</p>
      {typed.map((text, i) => (
        <TextField
          key={i === 0 ? 'low' : 'high'}
          label={typed.length === 1 ? say.at : i === 0 ? say.from : say.to}
          value={text}
          error={numberIn(text) === null ? say.number : i === 1 && isReversed ? say.between : null}
          onChange={(next) => setTyped(typed.map((one, j) => (j === i ? next : one)))}
          {...(i === 0 && { description: say.suggested })}
        />
      ))}
      <Button onPress={add}>{say.place}</Button>
      <Button onPress={onCancel}>{say.cancel}</Button>
    </form>
  );
}

/** Written together: a zone does not end before its start. */
function Band({
  from,
  to,
  onChange,
}: {
  from: number;
  to: number;
  onChange: (from: number, to: number) => void;
}) {
  const now = `${writtenIn(from)} ${writtenIn(to)}`;
  const [typed, setTyped] = useState({ from: writtenIn(from), to: writtenIn(to), written: now });
  const text = typed.written === now ? typed : { from: writtenIn(from), to: writtenIn(to) };
  const [low, high] = [numberIn(text.from), numberIn(text.to)];
  const type = (change: { from?: string; to?: string }) => {
    const next = { from: text.from, to: text.to, ...change };
    const [low, high] = [numberIn(next.from), numberIn(next.to)];
    const isValid = low !== null && high !== null && low <= high;
    setTyped({ ...next, written: isValid ? `${writtenIn(low)} ${writtenIn(high)}` : now });
    if (isValid) onChange(low, high);
  };
  return (
    <>
      <TextField
        label={say.from}
        value={text.from}
        error={low === null ? say.number : null}
        onChange={(from) => type({ from })}
      />
      <TextField
        label={say.to}
        value={text.to}
        error={high === null ? say.number : low !== null && low > high ? say.between : null}
        onChange={(to) => type({ to })}
      />
    </>
  );
}

function AnnotationFields({
  annotation,
  points,
  isHidden,
  onChange,
  onRemove,
}: {
  annotation: Annotation;
  points: Points;
  isHidden: boolean;
  onChange: (recipe: (annotation: Annotation) => void, field: string) => void;
  onRemove: () => void;
}) {
  const { kind, label } = annotation;
  const name = marks[markOf(annotation)];
  return (
    <li className={styles.mark}>
      <fieldset className={styles.group}>
        <legend className={styles.label}>{name}</legend>
        {kind === 'line' && annotation.at !== 'mean' && (
          <Value
            label={say.at}
            value={annotation.at}
            onChange={(at) =>
              onChange((one) => {
                if (one.kind === 'line') one.at = at;
              }, 'at')
            }
          />
        )}
        {kind === 'band' && annotation.at !== 'previous' && (
          <Band
            {...annotation.at}
            onChange={(from, to) =>
              onChange((one) => {
                if (one.kind === 'band') one.at = { from, to };
              }, 'at')
            }
          />
        )}
        {(kind === 'event' || kind === 'callout') && (
          <PointSelect
            label={say.where}
            value={annotation.key}
            points={points}
            onChange={(key) =>
              onChange((one) => {
                if (key !== null && (one.kind === 'event' || one.kind === 'callout')) one.key = key;
              }, 'key')
            }
          />
        )}
        <Checked
          label={say.words}
          value={label}
          check={(kind === 'event' || kind === 'callout' ? required : words)(kind === 'callout' ? 120 : 80)}
          onChange={(text) =>
            onChange((one) => {
              one.label = text;
            }, 'label')
          }
        />
        {isHidden && <p className={styles.note}>{say.hidden}</p>}
        <Button onPress={onRemove}>{say.remove(name)}</Button>
      </fieldset>
    </li>
  );
}

/** What is said on top of the data. What a form cannot show stays there for another one. */
export function ChartOptionsFields({
  block,
  data,
  spaceOf,
  edit,
  isAiming,
}: {
  block: BlockOf<'chart'>;
  data: BlockData | null;
  spaceOf: SpaceOf;
  edit: Edit;
  /** A target was asked for, to choose the form that draws it. */
  isAiming: boolean;
}): ReactNode {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [typing, setTyping] = useState<Typed | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const added = useRef(false);
  const { kind, options } = block;
  const loaded = shownIn(data);
  const input = loaded && chartInputOf(loaded, options);
  const change = (recipe: (options: ChartOptions) => void, field?: string) =>
    edit((block) => {
      if (block.type === 'chart') recipe(block.options);
    }, field);
  // A protected group is not told from the others when that is why none is drawn. Refused for another reason, the chart
  // may only lack the one that is chosen here.
  const refusal = input && chartRefusal(kind, input);
  const points =
    input && refusal !== 'all-masked' && refusal !== 'masked-values'
      ? input.result.points.flatMap(({ key, label, value }) => (value === null ? [] : [{ key, label }]))
      : [];
  const hidden = input ? hiddenAnnotations(kind, input) : [];
  const { annotations, highlight } = options;

  // The next step after an addition is to fill it.
  useEffect(() => {
    if (!added.current) return;
    added.current = false;
    list.current?.querySelector<HTMLElement>(':scope > :last-child :is(input, button)')?.focus();
  });
  // On the page: the frame of the block is above its drawing, and does not know what is under it.
  const latest = useRef({ kind, input, change, highlight });
  latest.current = { kind, input, change, highlight };
  useEffect(() => {
    const choose = async ({ target, clientX, clientY }: MouseEvent) => {
      const frame = `[data-frame="${CSS.escape(block.id)}"]`;
      if (!(target instanceof Element) || !target.closest(frame)) return;
      const drawing = document.querySelector<SVGSVGElement>(`[data-block="${CSS.escape(block.id)}"] svg`);
      const matrix = drawing?.getScreenCTM();
      if (!matrix) return;
      const at = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
      const space = await spaceOf(block.id);
      const { kind, input, change, highlight } = latest.current;
      if (!space || !input) return;
      const key = markAt(kind, input, space.context, { x: at.x - space.x, y: at.y - space.y });
      if (key === null) return;
      change((options) => {
        options.highlight = key === highlight ? null : key;
      });
    };
    document.addEventListener('dblclick', choose);
    return () => document.removeEventListener('dblclick', choose);
  }, [block.id, spaceOf]);

  const push = (annotation: Annotation) => {
    added.current = true;
    change((options) => {
      options.annotations.push(annotation);
    });
  };
  const add = (name: AnnotationName) => {
    if (name === 'value' || name === 'band') setTyping(name);
    else push(newAnnotation(name, points));
  };
  // What was asked for takes the focus.
  useEffect(() => {
    if (isAiming) root.current?.querySelector('input')?.focus();
  }, [isAiming]);
  useEffect(() => {
    if (typing) root.current?.querySelector<HTMLElement>('form input')?.focus();
  }, [typing]);
  const isTime = input?.result.grouping.kind === 'time';
  const offered: AnnotationName[] = [
    'mean',
    'value',
    'band',
    ...(input && input.result.compare !== 'none' ? (['previous'] as const) : []),
    ...(points.length > 0 ? ([...(isTime ? (['event'] as const) : []), 'callout'] as const) : []),
  ];
  const isSplit = block.data.from === 'catalogue' && block.data.request.splitBy !== null;
  return (
    <div ref={root} className={styles.fields}>
      {/* Only one form draws it. */}
      {(kind === 'bullet' || options.target || isAiming) && (
        <TargetFields
          target={options.target}
          onChange={(target, field) =>
            edit((block) => {
              if (block.type !== 'chart') return;
              const isNew = isAiming && !block.options.target;
              block.options.target = target;
              // Asked for by the form that draws it. It only lacked its target.
              if (isNew && input && !chartRefusal('bullet', { ...input, options: block.options }))
                block.kind = 'bullet';
            }, field)
          }
        />
      )}
      {(isSplit || options.multiples) && (PANELS.includes(kind) || kind === 'schematic-map') && (
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={options.multiples}
            onChange={({ target }) =>
              change((options) => {
                options.multiples = target.checked;
              })
            }
          />
          {say.multiples}
        </label>
      )}
      {(points.length > 0 || highlight !== null) && (
        <PointSelect
          label={say.highlight}
          value={highlight}
          points={points}
          none={say.noHighlight}
          onChange={(key) =>
            change((options) => {
              options.highlight = key;
            })
          }
          description={say.clickToo}
        />
      )}
      <div className={styles.notes}>
        <h3 id={id} className={styles.label}>
          {say.annotations}
        </h3>
        {annotations.length > 0 && (
          <ul ref={list} className={styles.notes} aria-labelledby={id}>
            {annotations.map((annotation, i) => (
              <AnnotationFields
                // They have no identifier, and stay in their order.
                key={`${annotations.length}-${i}`}
                {...{ annotation, points }}
                isHidden={hidden.includes(annotation)}
                onChange={(recipe, field) =>
                  change((options) => {
                    const one = options.annotations[i];
                    if (one) recipe(one);
                  }, `annotation-${i}-${field}`)
                }
                onRemove={() => {
                  focusHeading();
                  change((options) => {
                    options.annotations.splice(i, 1);
                  });
                }}
              />
            ))}
          </ul>
        )}
        {typing && (
          <NewMark
            key={typing}
            name={typing}
            values={points.length > 0 ? (input?.result.points.flatMap(({ value }) => value ?? []) ?? []) : []}
            onAdd={(annotation) => {
              setTyping(null);
              push(annotation);
            }}
            onCancel={() => {
              focusHeading();
              setTyping(null);
            }}
          />
        )}
        {annotations.length < MAX ? (
          <div className={styles.adds}>
            {offered.map((name) => (
              <Button key={name} onPress={() => add(name)}>
                {say.add[name]}
              </Button>
            ))}
          </div>
        ) : (
          <p className={styles.note}>{say.full(MAX)}</p>
        )}
      </div>
    </div>
  );
}
