import {
  catalogueContentSchemas,
  type DataRequest,
  describeKpi,
  type Indicator,
  neutralRequest,
  sameLayer,
  type TimeUnit,
} from '@mapstudio/core';
import type { LayerCapabilities } from '@mapstudio/data';
import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { DataSession } from '../data/open.ts';
import { messageOf, todayIn } from '../data/useBlockData.ts';
import { texts } from '../texts/admin.ts';
import { labels } from '../texts/admin-labels.ts';
import type { Entry } from './api.ts';
import { EntryForm, type FormProps } from './EntryForm.tsx';
import { own } from './fields.ts';
import { type Choice, focusAnswer } from './SchemaForm.tsx';

/** The shortest whole period for which the data mean something. */
export const unitOf = ({ date, updateEvery }: Pick<Indicator, 'date' | 'updateEvery'>): TimeUnit =>
  (['year', 'quarter'] as const).find((unit) => date?.finest === unit || updateEvery === unit) ?? 'month';

/** The total of the last whole period, with the token of the person. */
async function tryIndicator({ data, settings }: DataSession, indicator: Indicator, signal: AbortSignal) {
  const request: DataRequest = {
    indicator: `${indicator.id}@${indicator.version}`,
    groupBy: { kind: 'none' },
    compare: 'none',
    ...neutralRequest(),
  };
  const { timeZone } = settings;
  const today = todayIn(timeZone).toString();
  const period = { kind: 'last-complete', unit: unitOf(indicator) } as const;
  try {
    const result = await data.run(indicator, request, { period, entity: null, today, timeZone }, signal);
    return texts.trial.passed(describeKpi('Total', result));
  } catch (error) {
    throw new Error(messageOf(error));
  }
}

const TYPES: Readonly<Record<string, keyof typeof texts.layer.types>> = {
  esriFieldTypeSmallInteger: 'number',
  esriFieldTypeInteger: 'number',
  esriFieldTypeBigInteger: 'number',
  esriFieldTypeSingle: 'number',
  esriFieldTypeDouble: 'number',
  esriFieldTypeDate: 'date',
  esriFieldTypeDateOnly: 'date',
  esriFieldTypeString: 'text',
};
const typeOf = (type: string) => (Object.hasOwn(TYPES, type) ? TYPES[type] : undefined) ?? 'other';
type Kind = ReturnType<typeof typeOf>;
/** The fields of a layer as choices. `only`: those of one type. */
export const choicesOf = (fields: LayerCapabilities['fields'], only?: Kind): Choice[] =>
  [...fields]
    .filter(([, type]) => only === undefined || typeOf(type) === only)
    .map(([value, type]) => ({ value, label: texts.layer.field(value, texts.layer.types[typeOf(type)]) }));

type Layer =
  | { status: 'waiting' | 'reading' | 'unnumbered' }
  | { status: 'ready'; fields: LayerCapabilities['fields'] }
  | { status: 'failed'; problem: string };
const ADDRESS = /^https?:\/\/[^\s?#@\\]+$/;
const LAYER = /\/\d+\/?$/;
const PAUSE_MS = 500;

/** The fields of the layer at this address, once the person stops typing it. */
function useLayer({ data }: DataSession, address: unknown): [Layer, () => void] {
  const typed = typeof address === 'string' ? address.trim() : '';
  const isAddress = ADDRESS.test(typed);
  const url = isAddress && LAYER.test(typed) ? typed : null;
  const [turn, setTurn] = useState(0);
  const [read, setRead] = useState<{ url: string; turn: number; layer: Layer } | null>(null);
  // The lists give way to text fields when the layer does not answer: the keyboard must not lose its place.
  const place = useRef<string | null>(null);
  useEffect(() => {
    if (read && place.current && document.activeElement === document.body) focusAnswer(place.current);
  }, [read]);
  useEffect(() => {
    if (url === null) return;
    const controller = new AbortController();
    const { signal } = controller;
    const settle = (layer: Layer) => {
      if (signal.aborted) return;
      place.current = document.activeElement?.closest('[data-at]')?.getAttribute('data-at') ?? null;
      setRead({ url, turn, layer });
    };
    const timer = setTimeout(() => {
      data.describe(url, signal).then(
        ({ fields }) => settle({ status: 'ready', fields }),
        (error) => settle({ status: 'failed', problem: messageOf(error) }),
      );
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [data, url, turn]);
  const layer: Layer =
    url === null
      ? { status: isAddress ? 'unnumbered' : 'waiting' }
      : read?.url === url && read.turn === turn
        ? read.layer
        : { status: 'reading' };
  const retry = () => {
    setTurn(turn + 1);
    // The button goes away.
    focusAnswer('/source/layerUrl');
  };
  return [layer, retry];
}
function LayerState({ layer, onRetry }: { layer: Layer; onRetry: () => void }): ReactNode {
  if (layer.status === 'failed')
    return (
      <Banner tone="warning" action={<Button onPress={onRetry}>{texts.retry}</Button>}>
        {texts.layer.failed(layer.problem)}
      </Banner>
    );
  return (
    <p role="status">
      {layer.status === 'ready' ? texts.layer.ready(layer.fields.size) : texts.layer[layer.status]}
    </p>
  );
}

const MEASURES = ['measure', 'measure.numerator', 'measure.denominator'];
/** The lists of the form. When the layer cannot be read, its fields are typed. */
function layerChoices(layer: Layer, measure: unknown): Record<string, readonly Choice[]> {
  if (layer.status === 'failed' || layer.status === 'unnumbered') return {};
  const fields: LayerCapabilities['fields'] = layer.status === 'ready' ? layer.fields : new Map();
  const all = choicesOf(fields);
  const numbers = choicesOf(fields, 'number');
  const kinds = [measure, own(measure, 'numerator'), own(measure, 'denominator')].map((each) =>
    own(each, 'kind'),
  );
  return {
    ...Object.fromEntries(
      MEASURES.map((path, i) => [`${path}.field`, kinds[i] === 'distinct' ? all : numbers]),
    ),
    'date.field': choicesOf(fields, 'date'),
    'entityFields.*': all,
    'dimensions.*.field': all,
    'dimensions.*.labelField': all,
  };
}

/** The form of an indicator: its lists come from the layer, and it is tried before it is published. */
export function IndicatorForm({ data, ...props }: FormProps & { data: DataSession }): ReactNode {
  const { api, edited } = props;
  const { draft } = edited;
  const [layer, retry] = useLayer(data, own(own(draft, 'source'), 'layerUrl'));
  const [subjects, setSubjects] = useState<readonly Entry<'subject'>[] | 'reading' | 'failed'>('reading');
  const readSubjects = useCallback(
    () =>
      api.list('subject').then(
        (entries) => setSubjects(entries.filter(({ retired }) => !retired)),
        () => setSubjects('failed'),
      ),
    [api],
  );
  useEffect(() => void readSubjects(), [readSubjects]);
  const zonings = data.settings.zonings.map(({ id, plural }) => ({ value: id, label: plural }));
  const trial = useCallback(
    (indicator: Indicator, signal: AbortSignal) => tryIndicator(data, indicator, signal),
    [data],
  );
  const url = own(own(draft, 'source'), 'layerUrl');
  // A text while it is typed.
  const isProtected = Number(own(draft, 'disclosureThreshold')) > 0;
  const touched =
    isProtected && typeof url === 'string' && LAYER.test(url.trim())
      ? data.settings.indicators.filter(
          ({ id, source, references }) =>
            id !== own(draft, 'id') &&
            [source, ...references.map((one) => one.source)].some(
              (one) => one && sameLayer(one.layerUrl, url.trim()),
            ),
        ).length
      : 0;
  const subjectChoices = typeof subjects === 'string' ? [] : subjects;
  return (
    <EntryForm
      {...props}
      schema={catalogueContentSchemas.indicator}
      labels={labels.indicator}
      trial={trial}
      choices={{
        ...layerChoices(layer, own(draft, 'measure')),
        ...(subjects === 'failed'
          ? {}
          : {
              subject: subjectChoices.map(({ id, content }) => ({ value: id, label: content?.name ?? id })),
            }),
        entityFields: zonings,
        'dimensions.*.zoning': zonings,
        'references.*.level': zonings,
      }}
      notes={{
        'source.layerUrl': <LayerState layer={layer} onRetry={retry} />,
        disclosureThreshold: touched > 0 && <p role="status">{texts.layer.touched(touched)}</p>,
        subject:
          subjects === 'failed' ? (
            <Banner
              tone="warning"
              action={
                <Button onPress={() => void readSubjects().then(() => focusAnswer('/subject'))}>
                  {texts.retry}
                </Button>
              }
            >
              {texts.form.subjectsNotLoaded}
            </Banner>
          ) : (
            subjects !== 'reading' && subjects.length === 0 && <p role="status">{texts.form.noSubject}</p>
          ),
      }}
    />
  );
}
