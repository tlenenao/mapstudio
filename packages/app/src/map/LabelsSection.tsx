import {
  isLabelExpression,
  type Label,
  type LayerFacts,
  labelDensity,
  MAX_LABELS,
  placementsOf,
  sameLayer,
} from '@mapstudio/core';
import { Button, Select, TextField } from '@mapstudio/ui';
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { numberIn } from '../numbers.ts';
import { advancedTexts } from '../texts/map-advanced.ts';
import { panelTexts } from '../texts/map-panel.ts';
import { Committed, NumberField } from './Committed.tsx';
import styles from './map-panel.module.css';
import { Paint } from './Paint.tsx';
import { Check } from './StyleFields.tsx';
import type { MapSection } from './section.ts';

const say = advancedTexts.labels;
const { labelled } = panelTexts.advanced;
// No field has that name.
const FORMULA = ' ';
const written = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });

/** The name of the feature: that of the zoning that this layer describes, or its own. */
function nameFieldOf({ chosen, settings: { zonings } }: MapSection, fields: LayerFacts['fields']) {
  const { url, nameField } = chosen;
  const zoning = zonings.find(({ source }) => url !== null && sameLayer(source.layerUrl, url));
  const named = [zoning?.nameField, nameField].flatMap((name) =>
    fields.filter((field) => field.name.toLowerCase() === name?.toLowerCase()),
  );
  return named[0] ?? fields.find(({ kind }) => kind === 'text') ?? fields[0];
}

export function LabelsSection(section: MapSection): ReactNode {
  const { layer, chosen, policy, settings, theme, maps, judge, onChange } = section;
  const { labelFonts, freeColors } = settings.maps;
  const labels = layer?.labels ?? null;
  const own = labels === 'none' ? null : labels;
  const value = labels === null ? 'web-map' : own ? 'own' : 'none';
  const [isRefused, setRefused] = useState(false);
  const lacksFont = useSyncExternalStore(
    maps.fonts.subscribe,
    () => own !== null && maps.fonts.lacks(own.font, own.bold),
  );
  const write = (next: Label | 'none' | null): boolean => {
    const isKept = next === null || next === 'none' || judge({ labels: next }) === undefined;
    setRefused(!isKept);
    return (
      isKept &&
      onChange(panelTexts.steps.labels, (setting) => {
        setting.labels = next;
      })
    );
  };
  const fields = chosen.fields.filter(
    ({ name, kind }) => kind !== 'other' && (policy?.labelFields?.includes(name) ?? true),
  );
  const first = nameFieldOf(section, fields);
  const [font] = labelFonts;
  const { text, background } = theme.colors;
  return (
    <details>
      <summary>{say.title}</summary>
      <div className={styles.group}>
        <Select
          label={say.shown}
          value={value}
          options={(['web-map', 'none', 'own'] as const)
            .filter((key) => key !== 'own' || own)
            .map((key) => ({ value: key, label: labelled[key] }))}
          onChange={(key) => key !== 'own' && write(key === 'none' ? 'none' : null)}
        />
        {!font ? (
          <p>{say.noFont}</p>
        ) : !first ? (
          <p>{say.noField}</p>
        ) : (
          !own && (
            <Button
              onPress={() =>
                write({
                  ...{ text: { from: 'field', field: first.name }, font, bold: false, size: 8 },
                  ...{ color: text, halo: { color: background, width: 1 }, placement: 'auto' },
                  ...{ scales: { min: null, max: null }, once: true },
                })
              }
            >
              {say.add(first.alias || first.name)}
            </Button>
          )
        )}
        {isRefused && (
          <p className={styles.alert} role="alert">
            {advancedTexts.refused}
          </p>
        )}
        {own && lacksFont && (
          <p className={styles.alert} role="alert">
            {say.missingFont(own.font)}
          </p>
        )}
        {own && font && <LabelFields {...{ section, own, fields, write }} isFree={freeColors} />}
      </div>
    </details>
  );
}

function LabelFields({
  section,
  own,
  fields,
  isFree,
  write,
}: {
  section: MapSection;
  own: Label;
  fields: LayerFacts['fields'];
  isFree: boolean;
  write: (label: Label) => boolean;
}): ReactNode {
  const { chosen, policy, settings, theme } = section;
  const { labelFonts } = settings.maps;
  const { text, font, halo, scales } = own;
  const set = (changes: Partial<Label>) => write({ ...own, ...changes });
  const [wantsFormula, setWantsFormula] = useState(false);
  const isFormula = wantsFormula || text.from === 'arcade';
  const field = text.from === 'field' ? text.field : '';
  // One that the policy or the layer no longer has is still told.
  const names = [
    ...(isFormula || fields.some(({ name }) => name === field) ? [] : [{ name: field, alias: '' }]),
    ...fields,
  ];
  const isKnown = labelFonts.includes(font);
  const scale = (end: 'min' | 'max', label: string) => (
    <Committed
      label={label}
      value={scales[end] === null ? '' : `${scales[end]}`}
      description={say.noLimit}
      check={(typed) => {
        const number = typed.trim() ? numberIn(typed) : null;
        const min = end === 'min' ? number : scales.min;
        const max = end === 'max' ? number : scales.max;
        const isRight = !typed.trim() || (number !== null && number > 0);
        return isRight && (min === null || max === null || min <= max) ? null : say.wrongScale;
      }}
      onCommit={(typed) => set({ scales: { ...scales, [end]: typed.trim() ? numberIn(typed) : null } })}
    />
  );
  const places = chosen.geometry ? placementsOf(chosen.geometry) : [];
  return (
    <>
      <Select
        label={say.text}
        value={isFormula ? FORMULA : field}
        options={[
          ...names.map(({ name, alias }) => ({ value: name, label: alias || name })),
          // It may read any field.
          ...(policy?.labelFields ? [] : [{ value: FORMULA, label: say.formula }]),
        ]}
        onChange={(name) => {
          setWantsFormula(name === FORMULA);
          if (name !== FORMULA && name !== field) set({ text: { from: 'field', field: name } });
        }}
      />
      {isFormula && (
        <Formula
          section={section}
          value={text.from === 'arcade' ? text.expression : `$feature[${JSON.stringify(field)}]`}
          onCommit={(expression) => set({ text: { from: 'arcade', expression } })}
        />
      )}
      {!isKnown && (
        <p className={styles.alert} role="note">
          {say.unknownFont}
        </p>
      )}
      <Select
        label={say.font}
        value={font}
        options={(isKnown ? labelFonts : [font, ...labelFonts]).map((name) => ({ value: name, label: name }))}
        onChange={(font) => font !== own.font && set({ font })}
      />
      <Check label={say.bold} isOn={own.bold} onChange={(bold) => set({ bold })} />
      <NumberField label={say.size} value={own.size} min={7} max={30} onCommit={(size) => set({ size })} />
      <Paint
        {...{ isFree, theme }}
        label={say.color}
        value={own.color}
        onChange={(color) => set({ color })}
      />
      <Check
        label={say.halo}
        isOn={halo !== null}
        onChange={(isOn) => set({ halo: isOn ? { color: theme.colors.background, width: 1 } : null })}
      />
      {halo && (
        <>
          <Paint
            {...{ isFree, theme }}
            label={say.haloColor}
            value={halo.color}
            onChange={(color) => set({ halo: { ...halo, color } })}
          />
          <NumberField
            label={say.haloWidth}
            value={halo.width}
            min={0.25}
            max={5}
            onCommit={(width) => set({ halo: { ...halo, width } })}
          />
        </>
      )}
      {places.length > 1 && (
        <Select
          label={say.placement}
          value={own.placement}
          options={(places.includes(own.placement) ? places : [own.placement, ...places]).map((place) => ({
            ...{ value: place, label: say.placements[place] },
          }))}
          onChange={(placement) => set({ placement })}
        />
      )}
      {chosen.geometry === 'line' && (
        <Check label={say.once} isOn={own.once} onChange={(once) => set({ once })} />
      )}
      {scale('min', say.closest)}
      {scale('max', say.farthest)}
      <Density {...{ section, own, set }} />
    </>
  );
}

/** Kept only once it has written something for one feature. */
function Formula({
  section: { block, chosen, maps, mayRead },
  value,
  onCommit,
}: {
  section: MapSection;
  value: string;
  onCommit: (expression: string) => boolean;
}): ReactNode {
  const [typed, setTyped] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [says, setSays] = useState('');
  const trial = useRef(new AbortController());
  const commit = useRef(onCommit);
  commit.current = onCommit;
  useEffect(() => () => trial.current.abort(), []);
  const attempt = () => {
    const expression = (typed ?? value).trim();
    trial.current.abort();
    if (!expression || expression.length > 500) return setError(say.tooLong);
    if (!isLabelExpression(expression)) return setError(say.elsewhere);
    const mine = new AbortController();
    trial.current = mine;
    setSays(say.trying);
    const ask = async () => {
      const [sdk, map] = await Promise.all([maps.start(), maps.live.withMap(block.id, async (map) => map)]);
      return sdk.tryLabel(map, { key: chosen.key, mayRead }, expression, mine.signal);
    };
    ask().then(
      (written) => {
        if (mine.signal.aborted) return;
        setSays(written === null ? '' : say.example(written));
        if (written === null) return setError(say.wrong);
        if (commit.current(expression)) setTyped(null);
      },
      () => {
        if (mine.signal.aborted) return;
        setSays('');
        setError(say.notTried);
      },
    );
  };
  return (
    <>
      <TextField
        label={say.expression}
        value={typed ?? value}
        // One that was kept otherwise writes nothing.
        error={error ?? (typed === null && !isLabelExpression(value) ? say.elsewhere : null)}
        description={say.expressionHelp}
        onChange={(text) => {
          trial.current.abort();
          setTyped(text);
          setError(null);
          setSays('');
        }}
        onCommit={attempt}
      />
      <p role="status">{says}</p>
    </>
  );
}

/** Two digits are enough for a scale. */
const rounded = (scale: number) => {
  const step = 10 ** Math.max(0, Math.floor(Math.log10(scale)) - 1);
  return Math.floor(scale / step) * step;
};
/** Says when there are too many labels, and what to do. */
function Density({
  section: { block, layer, chosen, maps, mayRead },
  own,
  set,
}: {
  section: MapSection;
  own: Label;
  set: (changes: Partial<Label>) => boolean;
}): ReactNode {
  const { live, start } = maps;
  const { id, extent, webmap } = block;
  const { key } = chosen;
  const { isLive } = useSyncExternalStore(live.subscribe, () => live.shownOf(id));
  const [found, setFound] = useState<{ asked: string; density: number; scale: number } | null>(null);
  const may = useRef(mayRead);
  may.current = mayRead;
  // What changes the number of features in the frame.
  const asked = JSON.stringify([webmap, extent, layer?.filters, layer?.visible]);
  useEffect(() => {
    if (!isLive) return;
    const stop = new AbortController();
    const ask = async () => {
      // Only taken in its turn: once the map is drawn.
      const [sdk, map] = await Promise.all([start(), live.withMap(id, async (map) => map)]);
      stop.signal.throwIfAborted();
      const count = await sdk.labelledIn(map, { key, mayRead: (layer) => may.current(layer) }, stop.signal);
      const frame = live.dataOf(id);
      return (
        frame && { density: labelDensity(count, frame.widthMm, frame.heightMm), scale: map.extent().scale }
      );
    };
    ask().then(
      (next) => next && !stop.signal.aborted && setFound({ asked, ...next }),
      // Only advice.
      () => {},
    );
    return () => stop.abort();
  }, [live, start, id, key, asked, isLive]);
  const { density = 0, scale = 0 } = found?.asked === asked ? found : {};
  const { min, max } = own.scales;
  const isWritten = (min === null || scale >= min) && (max === null || scale <= max);
  if (scale === 0 || (density <= MAX_LABELS && isWritten)) return null;
  const upTo = rounded(scale * Math.sqrt(MAX_LABELS / density));
  return (
    <div className={styles.alert} role="note">
      <p>
        {isWritten
          ? say.tooMany(Math.round(density), MAX_LABELS)
          : say.noneHere(written.format(Math.round(scale)))}
      </p>
      <div className={styles.fixes}>
        {isWritten && chosen.geometry === 'line' && !own.once && (
          <Button onPress={() => set({ once: true })}>{say.once}</Button>
        )}
        {/* The same button, which keeps the focus: one undoes what the other does. */}
        {(!isWritten || (upTo > 0 && (min === null || upTo >= min))) && (
          <Button
            key="scales"
            onPress={() => set({ scales: isWritten ? { min, max: upTo } : { min: null, max: null } })}
          >
            {isWritten ? say.upTo(written.format(upTo)) : say.always}
          </Button>
        )}
      </div>
    </div>
  );
}
