import {
  catalogueContentSchemas,
  isLayerAddress,
  type LayerPolicy,
  protectedLayers,
  sameLayer,
} from '@mapstudio/core';
import { createPortalContents, type PortalItem } from '@mapstudio/data';
import { Button, TextField } from '@mapstudio/ui';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { DataSession } from '../data/open.ts';
import { policyLabels, policyTexts as say } from '../texts/policy.ts';
import styles from './admin.module.css';
import { EntryForm, type FormProps } from './EntryForm.tsx';
import { type FormSchema, identifierOf, own } from './fields.ts';
import { choicesOf, LayerState, useLayer } from './IndicatorCheck.tsx';
import { type Choice, focusAnswer } from './SchemaForm.tsx';

const LONGEST = 10_000;
type Found = readonly PortalItem[] | 'searching' | 'failed' | null;

/** The layers of the Portal. The address of a service still lacks the number of its layer: the form asks for it. */
function LayerSearch({
  data: { auth, portalUrl, settings },
  onChoose,
}: {
  data: DataSession;
  onChoose: (url: string, title: string) => void;
}) {
  const contents = useMemo(
    () =>
      createPortalContents({
        ...{ tokens: auth, portalUrl, trustedUrls: [portalUrl, ...settings.trustedUrls] },
        // Only for the backgrounds, which are not asked for here.
        ...{ basemap: null, printUrl: null },
      }),
    [auth, portalUrl, settings],
  );
  const [text, setText] = useState('');
  const [found, setFound] = useState<Found>(null);
  const asking = useRef<AbortController | null>(null);
  useEffect(() => () => asking.current?.abort(), []);
  const find = async () => {
    asking.current?.abort();
    const stop = new AbortController();
    asking.current = stop;
    setFound('searching');
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(LONGEST)]);
    const next = await contents
      .findItems({ kind: 'feature-layer', text: text.trim(), mine: false }, signal)
      .then(
        (items) => items.filter(({ url }) => url !== null),
        () => 'failed' as const,
      );
    if (!stop.signal.aborted) setFound(next);
  };
  const items = Array.isArray(found) ? (found as readonly PortalItem[]) : [];
  return (
    <div className={styles.group}>
      <TextField label={say.search} value={text} onChange={setText} />
      <div>
        <Button onPress={() => void find()}>{say.find}</Button>
      </div>
      <p role="status">
        {found === 'searching' ? say.searching : found && found !== 'failed' && say.found(items.length)}
      </p>
      {found === 'failed' && (
        <p role="alert" className={styles.error}>
          {say.notFound}
        </p>
      )}
      {items.length > 0 && (
        <ul className={styles.list}>
          {items.map(({ id, title, owner, url }) => (
            <li key={id} className={styles.item}>
              <Button
                onPress={() => {
                  setFound(null);
                  onChoose(url as string, title);
                }}
              >
                {title || say.untitled}
              </Button>
              {owner && <span className={styles.help}>{say.by(owner)}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The form of a policy: its layer is found in the Portal, and its lists come from that layer. */
export function PolicyForm({ data, ...props }: FormProps & { data: DataSession }): ReactNode {
  const { edited, onEdit } = props;
  const { base, draft } = edited;
  const address = own(draft, 'layer');
  const [layer, retry] = useLayer(data, address, '/layer');
  const fields: readonly Choice[] | null = layer.status === 'ready' ? choicesOf(layer.fields) : null;
  const url = typeof address === 'string' && isLayerAddress(address.trim()) ? address.trim() : null;
  const { indicators } = data.settings;
  const hiding = useMemo(() => {
    const read = url === null ? [] : protectedLayers(indicators).filter((one) => sameLayer(one.url, url));
    const names = new Map(read.map((one) => [one.indicator, say.protected(one.name, one.threshold)]));
    return [...names].map(([value, label]) => ({ value, label }));
  }, [url, indicators]);
  const take = (service: string, title: string) => {
    // Its number is still to be written, unless the item is one layer.
    const layer = service.replace(/\/+$/, '');
    onEdit({
      ...edited,
      draft: { ...draft, layer, id: own(draft, 'id') || identifierOf(title) },
      ...{ isTyped: true, isDirty: true },
    });
    requestAnimationFrame(() => focusAnswer('/layer'));
  };
  return (
    <EntryForm<LayerPolicy>
      {...props}
      schema={catalogueContentSchemas['layer-policy'] as FormSchema<LayerPolicy>}
      labels={policyLabels}
      choices={{
        ...(fields ? { 'labelFields.*': fields, 'filterFields.*': fields } : {}),
        'showsProtected.*.indicator': hiding,
      }}
      notes={{
        layer: (
          <>
            {layer.status === 'unnumbered' ? (
              <p role="status">{say.unnumbered}</p>
            ) : (
              <LayerState layer={layer} onRetry={retry} />
            )}
            {!base && <LayerSearch data={data} onChoose={take} />}
          </>
        ),
      }}
    />
  );
}
