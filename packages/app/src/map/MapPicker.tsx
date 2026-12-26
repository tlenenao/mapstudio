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
  isStart = false,
}: {
  session: MapSession;
  onChoose: (webmap: string | null, title: string) => void;
  onCancel: () => void;
  /** For a page that is not there yet: no blank map, and nothing is loaded before the choice. */
  isStart?: boolean;
}): ReactNode {
  const contents = useMemo(() => contentsOf(session), [session]);
  // The SDK comes while the person chooses. If it fails, the map says so.
  useEffect(() => {
    if (!isStart) import('@mapstudio/map').catch(() => {});
  }, [isStart]);
  return (
    <PortalSearch
      {...{ contents }}
      kind="web-map"
      onChoose={({ id, title }) => onChoose(id, title)}
      first={
        !isStart && (
          <Choice
            name={say.blank}
            note={say.blankNote}
            isRefused={false}
            onChoose={() => onChoose(null, '')}
          />
        )
      }
    >
      <Button onPress={onCancel}>{say.cancel}</Button>
    </PortalSearch>
  );
}
