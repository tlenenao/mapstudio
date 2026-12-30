import {
  type AppSettings,
  type DataRequest,
  floorOf,
  type Indicator,
  indicatorOfOwn,
  isGuarded,
  type OwnIndicator,
  ownRef,
  thresholdsOf,
} from '@mapstudio/core';
import { Select } from '@mapstudio/ui';
import { type ReactNode, useCallback, useId, useState } from 'react';
import { changeIndicator, refOf } from '../../blocks/data-blocks.ts';
import type { DataBlock } from '../../data/bindings.ts';
import type { DataSession } from '../../data/open.ts';
import { blockOf } from '../../editor/announce.ts';
import { Committed, NumberField } from '../../map/Committed.tsx';
import { useAnswer } from '../../SignedIn.tsx';
import { ownMeasureTexts as say } from '../../texts/own-measure.ts';
import type { Change } from '../AdvancedPanel.tsx';
import styles from '../advanced.module.css';

type Kind = keyof typeof say.measures;
const KINDS = Object.keys(say.measures) as Kind[];
// No identifier has a space.
const NOW = 'as now';
const MAX_THRESHOLD = 1000;

/** The indicators whose layer has no threshold at all: the others would refuse the block. */
export function basesOf({ indicators, thresholds }: Pick<AppSettings, 'indicators' | 'thresholds'>) {
  const known = [...thresholds, ...thresholdsOf(indicators)];
  return indicators.filter(({ source }) => !isGuarded(source.layerUrl, known));
}
/** The rows of its layer, by the groups whose list everyone knows. */
export const ownFrom = (
  { name, source, date, entityFields, dimensions }: Indicator,
  threshold: number,
): OwnIndicator => ({
  ...structuredClone({ source, date, entityFields }),
  name,
  dimensions: dimensions.flatMap(({ id, name, field, zoning, values }) =>
    zoning === null && !values
      ? []
      : [{ id, name, field, zoning, ...(values && structuredClone({ values })) }],
  ),
  ...{ unit: '', decimals: 0, direction: 'neutral', disclosureThreshold: threshold },
  ...measureOf('count', ''),
});
export function measureOf(kind: Kind, field: string): Pick<OwnIndicator, 'measure' | 'additivity'> {
  if (kind === 'count') return { measure: { kind }, additivity: 'sum' };
  if (kind === 'sum') return { measure: { kind, field }, additivity: 'sum' };
  if (kind === 'mean') return { measure: { kind, field }, additivity: 'none' };
  return { measure: { kind: 'percentile', field, percentile: 0.5 }, additivity: 'none' };
}
/** What `writeOwn` takes away, and that the author chose. */
const losesMore = ({ filter, with: others, splitBy, reference }: DataRequest) =>
  filter !== null || others.length > 0 || splitBy !== null || reference !== null;
export function writeOwn(block: DataBlock, indicator: OwnIndicator): void {
  if (block.data.from === 'table') return;
  const { request } = block.data;
  changeIndicator(request, indicatorOfOwn(ownRef(block.id), indicator));
  Object.assign(request, { with: [], filter: null, splitBy: null, normaliseBy: null, spread: false });
  block.data = { from: 'own', indicator, request };
}

/** Of one layer: another one has other fields. */
function MeasureFields({
  own: { measure, source },
  data,
  onChange,
}: {
  own: OwnIndicator;
  data: DataSession['data'];
  onChange: (kind: Kind, field: string) => void;
}) {
  const { layerUrl } = source;
  const read = useAnswer(
    useCallback(async () => {
      const { fields } = await data.describe(layerUrl, new AbortController().signal);
      return [...fields].flatMap(([name, type]) => (/Integer|Single|Double/.test(type) ? [name] : []));
    }, [data, layerUrl]),
  );
  const kind = measure.kind === 'percentile' ? 'median' : (measure.kind as Kind);
  const field = 'field' in measure ? measure.field : null;
  const found = read === 'waiting' || read.failed ? [] : read.value;
  // The one in use stays, whatever the layer answers.
  const fields = [...new Set([...(field ? [field] : []), ...found])];
  const noField = read !== 'waiting' && read.failed ? say.unread : say.noField;
  return (
    <>
      <Select
        label={say.measure}
        value={kind}
        options={KINDS.map((value) => ({
          ...{ value, label: say.measures[value] },
          isDisabled: value !== 'count' && fields.length === 0,
        }))}
        onChange={(next) => onChange(next, field ?? (fields[0] as string))}
        description={read === 'waiting' ? say.reading : fields.length === 0 ? noField : ''}
      />
      {field !== null && (
        <Select
          label={say.field}
          value={field}
          options={fields.map((value) => ({ value, label: value }))}
          onChange={(next) => onChange(kind, next)}
        />
      )}
    </>
  );
}

export function OwnMeasure({
  block,
  session: { settings, data },
  change,
  announce,
}: {
  block: DataBlock;
  session: Pick<DataSession, 'settings' | 'data'>;
  change: Change;
  announce: (text: string) => void;
}): ReactNode {
  const id = useId();
  const own = block.data.from === 'own' ? block.data.indicator : null;
  // The arrows go from one to the next: the list must stay where they are.
  const [chosen, setChosen] = useState<string | null>(null);
  const bases = basesOf(settings);
  const base = own && bases.find((one) => refOf(one) === chosen);
  const isHere = base?.source.layerUrl === own?.source.layerUrl;
  const least = floorOf([...settings.thresholds, ...thresholdsOf(settings.indicators)]);
  const write = (indicator: OwnIndicator) =>
    change(say.step, (draft) => {
      const target = blockOf(draft, block.id);
      if (target && 'data' in target) writeOwn(target, indicator);
    });
  const edit = (changes: Partial<OwnIndicator>) => own && write({ ...own, ...changes });
  return (
    <section aria-labelledby={id} className={styles.group}>
      <h3 id={id}>{say.title}</h3>
      {bases.length === 0 && <p>{say.noBase}</p>}
      {(own || bases.length > 0) && <p>{say.neighbours}</p>}
      {(own || bases.length > 0) && (
        <Select
          label={say.from}
          value={base && isHere ? refOf(base) : NOW}
          options={[
            { value: NOW, label: own ? say.current(own.source.label) : say.none },
            ...bases.map((one) => ({ value: refOf(one), label: say.base(one.name, one.source.label) })),
          ]}
          onChange={(ref) => {
            const base = bases.find((one) => refOf(one) === ref);
            if (!base) return;
            setChosen(ref);
            write(ownFrom(base, own?.disclosureThreshold ?? least));
            if (block.data.from === 'catalogue' && losesMore(block.data.request)) announce(say.unfiltered);
          }}
        />
      )}
      {own && (
        <>
          <p>{say.hint}</p>
          <Committed
            label={say.name}
            value={own.name}
            check={(text) => (text.trim() && text.length <= 120 ? null : say.wrongName)}
            onCommit={(name) => edit({ name: name.trim() })}
          />
          <MeasureFields
            key={own.source.layerUrl}
            {...{ own, data }}
            onChange={(kind, field) => edit(measureOf(kind, field))}
          />
          <Committed
            label={say.unit}
            value={own.unit}
            check={(text) => (text.length <= 40 ? null : say.wrongUnit)}
            onCommit={(unit) => edit({ unit: unit.trim() })}
          />
          <NumberField
            label={say.decimals}
            value={own.decimals}
            min={0}
            max={6}
            isInside={(number) => Number.isInteger(number) && number >= 0 && number <= 6}
            onCommit={(decimals) => edit({ decimals })}
          />
          <NumberField
            label={say.threshold}
            value={own.disclosureThreshold}
            min={least}
            max={MAX_THRESHOLD}
            isInside={(number) => Number.isInteger(number) && number >= least && number <= MAX_THRESHOLD}
            onCommit={(disclosureThreshold) => edit({ disclosureThreshold })}
          />
          {own.disclosureThreshold < least && <p>{say.raised(least)}</p>}
          <p>{say.limits}</p>
        </>
      )}
    </section>
  );
}
