import type { LayerCapabilities } from '@mapstudio/data';
import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { DataSession } from '../data/open.ts';
import { messageOf } from '../data/useBlockData.ts';
import { texts } from '../texts/admin.ts';
import { type Choice, focusAnswer } from './SchemaForm.tsx';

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

export type Layer =
  | { status: 'waiting' | 'reading' | 'unnumbered' }
  | { status: 'ready'; fields: LayerCapabilities['fields'] }
  | { status: 'failed'; problem: string };
const ADDRESS = /^https?:\/\/[^\s?#@\\]+$/;
const LAYER = /\/\d+\/?$/;
const PAUSE_MS = 500;

/** The fields of the layer at this address, once the person stops typing it. */
export function useLayer(
  { data }: DataSession,
  address: unknown,
  /** The pointer of the address in its form. */
  at: string,
): [Layer, () => void] {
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
    focusAnswer(at);
  };
  return [layer, retry];
}
export function LayerState({ layer, onRetry }: { layer: Layer; onRetry: () => void }): ReactNode {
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
