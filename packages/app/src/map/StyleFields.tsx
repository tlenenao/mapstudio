import {
  colorsOf,
  diagnose,
  type LayerFacts,
  type PageTheme,
  type Renderer,
  type StyleContext,
  type StyleFinding,
  type StyleSpec,
} from '@mapstudio/core';
import { Button, Select } from '@mapstudio/ui';
import { type ReactNode, useEffect, useRef } from 'react';
import { focusHeading } from '../focus.ts';
import { panelTexts } from '../texts/map-panel.ts';
import { Committed, NumberField } from './Committed.tsx';
import styles from './map-panel.module.css';
import {
  DIVIDED,
  forOtherMeasure,
  paletteKeyOf,
  paletteOf,
  palettesFor,
  sizesOf,
  toType,
  typesFor,
  VARYING,
} from './recipes.ts';
import type { MapSection } from './section.ts';

const say = panelTexts.settings;
const { types, methods, findings, fixes, legend } = panelTexts;
const METHODS = ['natural-breaks', 'equal-interval', 'quantile', 'standard-deviation'] as const;
// No field has that name.
const NONE = ' ';
type Kind = StyleFinding['kind'];
/** Under which setting each warning reads. */
const PLACES = {
  type: ['raw-count', 'too-many-categories'],
  classes: ['too-many-classes'],
  palette: ['weak-steps', 'colour-not-allowed'],
  outline: ['weak-outline'],
} satisfies Record<string, Kind[]>;

export function Check({
  label,
  isOn,
  onChange,
}: {
  label: string;
  isOn: boolean;
  onChange: (isOn: boolean) => void;
}): ReactNode {
  return (
    <label className={styles.check}>
      <input type="checkbox" checked={isOn} onChange={({ target }) => onChange(target.checked)} />
      {label}
    </label>
  );
}
/** Told once the person has closed the picker: each colour that they pass over would be a step of undo. */
export function Color({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (hex: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const last = useRef(onChange);
  last.current = onChange;
  useEffect(() => {
    const { current } = input;
    // Not the `onChange` of React, which is the event `input`.
    const tell = () => current && last.current(current.value);
    current?.addEventListener('change', tell);
    return () => current?.removeEventListener('change', tell);
  }, []);
  useEffect(() => {
    if (input.current) input.current.value = value;
  }, [value]);
  return (
    <label className={styles.color}>
      {label}
      <input ref={input} type="color" defaultValue={value} />
    </label>
  );
}

/** The settings that the type uses, and that the policy allows. No other one. */
export function StyleFields({
  spec,
  renderer,
  chosen,
  field,
  policy,
  theme,
  context,
  hasOldColors,
  onChange,
  children,
}: Pick<MapSection, 'chosen' | 'policy'> & {
  spec: StyleSpec;
  renderer: Renderer;
  /** That another type would show. */
  field: string | null;
  theme: PageTheme;
  context: StyleContext;
  /** Drawn in another skin than that of the page. */
  hasOldColors: boolean;
  onChange: (change: (spec: StyleSpec) => void) => void;
  /** The limits of the classes. */
  children: ReactNode;
}): ReactNode {
  const { geometry, fields } = chosen;
  const { freeColors } = context;
  const allowed = { policy, freeColors };
  const { type, palette, outline, size } = spec;
  const write = (changes: Partial<StyleSpec>) => onChange((spec) => void Object.assign(spec, changes));
  const nameOf = (name: string) => fields.find((one) => one.name === name)?.alias || name;
  const numbers = fields.filter(({ kind }) => kind === 'number');
  const optionsOf = (list: LayerFacts['fields']) =>
    list.map(({ name, alias }) => ({ value: name, label: alias || name }));

  const kindOf = (name: string | null) => fields.find((one) => one.name === name)?.kind ?? null;
  const offered = typesFor(geometry, kindOf(field), allowed);
  const keys = palettesFor(type, allowed);
  const key = paletteKeyOf(spec);
  const limits = sizesOf(policy);

  const categories =
    renderer.type === 'uniqueValue'
      ? renderer.uniqueValueInfos.length + Number(renderer.defaultLabel?.startsWith('Autres') ?? false)
      : 0;
  const found = diagnose(spec, chosen, { ...context, categories });
  const isAllowed = (fix: StyleSpec) =>
    (policy?.types?.includes(fix.type) ?? true) && palettesFor(fix.type, allowed).includes(paletteKeyOf(fix));
  const warnings = (place: keyof typeof PLACES) =>
    found
      .filter(({ kind }) => (PLACES[place] as Kind[]).includes(kind))
      .map(({ kind, fixes: all }) => (
        <div key={kind} className={styles.alert} role="note">
          <p>{findings[kind]}</p>
          <div className={styles.fixes}>
            {all
              .filter((fix) => isAllowed(fix.spec))
              .map((fix) => (
                <Button
                  key={fix.label}
                  onPress={() => {
                    // The warning goes away with its buttons.
                    focusHeading();
                    write(fix.spec);
                  }}
                >
                  {fixes[fix.label](nameOf(fix.spec.normalise?.field ?? ''))}
                </Button>
              ))}
          </div>
        </div>
      ));

  const firstColors = (): string[] => {
    const count =
      type === 'classes'
        ? spec.classes
        : renderer.type === 'uniqueValue'
          ? Math.max(1, renderer.uniqueValueInfos.length)
          : ['gradient', 'color-size', 'heatmap'].includes(type)
            ? 3
            : 1;
    return colorsOf(palette, count, theme);
  };
  const isVarying = VARYING.includes(type);
  const isSized = !isVarying && geometry !== 'polygon' && type !== 'heatmap';
  const hasOutline = geometry !== 'line' && type !== 'heatmap';
  const points = (
    label: string,
    value: number,
    change: (value: number) => StyleSpec['size'],
    ends = limits,
  ) => (
    <NumberField label={label} value={value} {...ends} onCommit={(value) => write({ size: change(value) })} />
  );
  return (
    <>
      <Select
        label={say.type}
        value={type}
        options={(offered.includes(type) ? offered : [type, ...offered]).map((one) => ({
          value: one,
          label: types[one],
        }))}
        onChange={(next) => next !== type && write(toType(spec, next, field, geometry, allowed))}
        description={field === null ? say.needsField : ''}
      />
      {warnings('type')}
      {type === 'color-size' && spec.second !== null && (
        <Select
          label={say.second}
          value={spec.second}
          options={optionsOf(numbers)}
          onChange={(second) => write({ second })}
        />
      )}
      {DIVIDED.includes(type) && numbers.length > 1 && (
        <Select
          label={say.divide}
          value={spec.normalise?.field ?? NONE}
          options={[
            { value: NONE, label: say.noDivide },
            ...optionsOf(numbers.filter(({ name }) => name !== (spec.second ?? spec.field))),
          ]}
          onChange={(name) =>
            write({
              normalise: name === NONE ? null : { by: 'field', field: name },
              ...forOtherMeasure(spec),
            })
          }
        />
      )}
      {type === 'classes' && (
        <>
          <Select
            label={say.method}
            value={spec.method}
            options={[...METHODS, ...(spec.method === 'manual' ? (['manual'] as const) : [])].map((one) => ({
              value: one,
              label: methods[one],
            }))}
            onChange={(method) => method !== spec.method && write({ method, limits: null })}
          />
          <Select
            label={say.classes}
            value={`${spec.classes}`}
            options={[2, 3, 4, 5, 6, 7].map((count) => ({ value: `${count}`, label: say.count(count) }))}
            onChange={(count) =>
              write({
                classes: Number(count),
                // Limits by hand say how many classes there are.
                ...(spec.method === 'manual' && { method: 'natural-breaks', limits: null }),
              })
            }
          />
          {warnings('classes')}
          {children}
        </>
      )}
      {type !== 'single' && (
        <Check
          label={say.fixed}
          isOn={spec.breaks === 'fixed'}
          onChange={(isFixed) => write({ breaks: isFixed ? 'fixed' : 'recompute' })}
        />
      )}
      <Select
        label={say.palette}
        value={key}
        options={(keys.includes(key) ? keys : [key, ...keys]).map((one) => ({
          value: one,
          label: say.palettes[one],
        }))}
        onChange={(next) => next !== key && write({ palette: paletteOf(next, palette, firstColors) })}
      />
      {hasOldColors && (
        <div className={styles.alert} role="note">
          <p>{say.oldColors}</p>
          <div className={styles.fixes}>
            <Button
              onPress={() => {
                // It goes away once pressed.
                focusHeading();
                write({});
              }}
            >
              {say.newColors}
            </Button>
          </div>
        </div>
      )}
      {palette.kind === 'diverging' && (
        <NumberField
          label={say.center}
          value={palette.center}
          min={-1e12}
          max={1e12}
          onCommit={(center) => write({ palette: { ...palette, center } })}
        />
      )}
      {palette.kind === 'custom' && keys.includes('custom') && (
        <div className={styles.colors}>
          {palette.colors.map((color, i) => (
            <Color
              key={i}
              label={say.color(i + 1)}
              value={color}
              onChange={(hex) => write({ palette: { kind: 'custom', colors: palette.colors.with(i, hex) } })}
            />
          ))}
        </div>
      )}
      {warnings('palette')}
      <NumberField
        label={say.transparency}
        value={Math.round(100 * (1 - spec.opacity))}
        min={0}
        max={100}
        onCommit={(share) => write({ opacity: Math.round(100 - share) / 100 })}
      />
      {isVarying && (
        <div className={styles.numbers}>
          {points(say.smallest, size.min, (min) => ({ ...size, min }), { ...limits, max: size.max })}
          {points(say.largest, size.max, (max) => ({ ...size, max }), { ...limits, min: size.min })}
        </div>
      )}
      {isSized &&
        points(geometry === 'line' ? say.width : say.size, size.min, (points) => ({
          min: points,
          max: points,
        }))}
      {hasOutline && (
        <Check
          label={say.outline}
          isOn={outline !== null}
          onChange={(isOn) => write({ outline: isOn ? { color: null, width: 0.5 } : null })}
        />
      )}
      {hasOutline && outline && (
        <NumberField
          label={say.outlineWidth}
          value={outline.width}
          min={0.25}
          max={10}
          onCommit={(width) => write({ outline: { ...outline, width } })}
        />
      )}
      {warnings('outline')}
      <Committed
        label={legend.title}
        value={spec.title ?? ''}
        check={(text) => (text.length > 120 ? panelTexts.tooLong(120) : null)}
        onCommit={(text) => write({ title: text.trim() || null })}
        description={legend.automatic}
      />
      <Committed
        label={legend.unit}
        value={spec.unit ?? ''}
        check={(text) => (text.length > 40 ? panelTexts.tooLong(40) : null)}
        onCommit={(text) => write({ unit: text.trim() || null })}
      />
    </>
  );
}
