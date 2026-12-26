import { isLayerAddress, neutralLayer, policyProblems, protectedLayers } from '@mapstudio/core';
import { createTrust, DataError } from '@mapstudio/data';
import { Button, TextField } from '@mapstudio/ui';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { contentsOf } from '../data/contents.ts';
import { panelTexts } from '../texts/map-panel.ts';
import styles from './map-panel.module.css';
import type { MapSession } from './open.ts';
import { PortalSearch } from './PortalSearch.tsx';

const say = panelTexts.layers;
/** What keeps this address out of the map, before its server is asked. */
export function refusalOf(
  url: string,
  { portalUrl, settings }: Pick<MapSession, 'portalUrl' | 'settings'>,
): keyof typeof say.refused | null {
  if (!isLayerAddress(url)) return 'address';
  if (!createTrust([portalUrl, ...settings.trustedUrls, ...settings.publicUrls])(url)) return 'untrusted';
  const problems = policyProblems(
    { setting: { ...neutralLayer('new', url), added: true }, facts: { url, sublayers: [] } },
    settings.policies,
    { ...settings.maps, protectedLayers: protectedLayers(settings.indicators) },
  );
  return problems.length > 0 ? 'protected' : null;
}
const failureOf = (error: unknown): keyof typeof say.refused => {
  const code = error instanceof DataError ? error.code : 'unexpected';
  if (code === 'denied' || code === 'token') return code;
  // A public server gets no token: what it asks a sign-in for is out of reach.
  if (code === 'sign-in-needed') return 'denied';
  return code === 'unreachable' || code === 'timeout' ? 'silent' : 'other';
};

/** A layer to add: found in the Portal, or by its address. Nothing is added that the person cannot read. */
export function LayerPicker({
  session,
  onAdd,
  onCancel,
}: {
  session: MapSession;
  onAdd: (url: string) => void;
  onCancel: () => void;
}): ReactNode {
  const contents = useMemo(() => contentsOf(session), [session]);
  const [address, setAddress] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isChecking, setChecking] = useState(false);
  const asking = useRef(new AbortController());
  useEffect(() => () => asking.current.abort(), []);
  const write = (text: string) => {
    asking.current.abort();
    setChecking(false);
    setError(null);
    setAddress(text);
  };
  const add = async () => {
    const url = address.trim().replace(/\/+$/, '');
    const refusal = refusalOf(url, session);
    if (refusal) return setError(say.refused[refusal]);
    asking.current.abort();
    asking.current = new AbortController();
    const { signal } = asking.current;
    setError(null);
    setChecking(true);
    try {
      await session.data.describe(url, signal);
      if (!signal.aborted) onAdd(url);
    } catch (error) {
      if (!signal.aborted) setError(say.refused[failureOf(error)]);
    } finally {
      if (!signal.aborted) setChecking(false);
    }
  };
  return (
    <div className={styles.group}>
      <TextField
        label={say.address}
        description={say.addressNote}
        value={address}
        error={error}
        onChange={write}
      />
      <p role="status">{isChecking && say.checking}</p>
      <div className={styles.fixes}>
        <Button onPress={() => void add()}>{say.confirm}</Button>
        <Button onPress={onCancel}>{say.cancel}</Button>
      </div>
      <PortalSearch
        {...{ contents }}
        kind="feature-layer"
        // The person writes the number of the layer after it.
        onChoose={({ url }) => write(url === null ? '' : `${url.replace(/\/+$/, '')}/`)}
      />
    </div>
  );
}
