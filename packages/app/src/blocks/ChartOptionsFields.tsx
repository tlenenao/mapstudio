import {
  type BlockOf,
  type ChartOptions,
  chartRefusal,
  hiddenAnnotations,
  markAt,
  PANELS,
} from '@mapstudio/core';
import { Button, Select, TextField } from '@mapstudio/ui';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { type BlockData, chartInputOf, shownIn } from '../data/bindings.ts';
import { focusHeading } from '../focus.ts';
import { chartTexts as say } from '../texts/charts.ts';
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
  description = say.noTarget,
}: {
  target: Target;
  description?: string;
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
        description={description}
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

type AnnotationName = keyof typeof say.kinds;
const nameOf = (annotation: Annotation): AnnotationName => {
  if (annotation.kind === 'line') return annotation.at === 'mean' ? 'mean' : 'value';
  if (annotation.kind === 'band') return annotation.at === 'previous' ? 'previous' : 'band';
  return annotation.kind;
};
function newAnnotation(name: AnnotationName, points: Points): Annotation {
  const key = points[0]?.key ?? '';
  switch (name) {
    case 'mean':
      return { kind: 'line', at: 'mean', label: '' };
    case 'previous':
      return { kind: 'band', at: 'previous', label: '' };
    // Never a value of the data, which would then be saved: the author writes the right one.
    case 'value':
      return { kind: 'line', at: 0, label: '' };
    case 'band':
      return { kind: 'band', at: { from: 0, to: 0 }, label: '' };
    case 'event':
      return { kind: 'event', key, label: say.kinds.event };
    case 'callout':
      return { kind: 'callout', key, label: say.kinds.callout };
  }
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
  const name = say.kinds[nameOf(annotation)];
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
}: {
  block: BlockOf<'chart'>;
  data: BlockData | null;
  spaceOf: SpaceOf;
  edit: Edit;
}): ReactNode {
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  const added = useRef(false);
  const { kind, options } = block;
  const loaded = shownIn(data);
  const input = loaded && chartInputOf(loaded, options);
  const change = (recipe: (options: ChartOptions) => void, field?: string) =>
    edit((block) => {
      if (block.type === 'chart') recipe(block.options);
    }, field);
  // No more than what the chart shows: a protected group is not told from the others when none is drawn.
  const isDrawn = input !== undefined && chartRefusal(kind, input) === null;
  const points = isDrawn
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

  const add = (name: AnnotationName) => {
    added.current = true;
    change((options) => {
      options.annotations.push(newAnnotation(name, points));
    });
  };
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
    <>
      <TargetFields
        target={options.target}
        description={say.targetDrawnBy}
        onChange={(target, field) =>
          change((options) => {
            options.target = target;
          }, field)
        }
      />
      {(isSplit || options.multiples) && PANELS.includes(kind) && (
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
    </>
  );
}
