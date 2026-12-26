import { Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useMemo } from 'react';
import { Choice } from '../blocks/Choice.tsx';
import { contentsOf } from '../data/contents.ts';
import { mapTexts } from '../texts/map.ts';
import type { MapSession } from './open.ts';
import { PortalSearch } from './PortalSearch.tsx';

const say = mapTexts.picker;

/** The web map of a block: one of the Portal, or none. */
export function MapPicker({
  session,
  onChoose,
  onCancel,
}: {
  session: MapSession;
  onChoose: (webmap: string | null, title: string) => void;
  onCancel: () => void;
}): ReactNode {
  const contents = useMemo(() => contentsOf(session), [session]);
  // The SDK comes while the person chooses. If it fails, the map says so.
  useEffect(() => void import('@mapstudio/map').catch(() => {}), []);
  return (
    <PortalSearch
      {...{ contents }}
      kind="web-map"
      onChoose={({ id, title }) => onChoose(id, title)}
      first={
        <Choice name={say.blank} note={say.blankNote} isRefused={false} onChoose={() => onChoose(null, '')} />
      }
    >
      <Button onPress={onCancel}>{say.cancel}</Button>
    </PortalSearch>
  );
}
