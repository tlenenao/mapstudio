import { type BlockOf, type Definition, groundFactor, type MapExtent } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useState, useSyncExternalStore } from 'react';
import { Checked, words } from '../blocks/DataFields.tsx';
import { blockOf } from '../editor/announce.ts';
import type { EditorStore } from '../editor/store.ts';
import { mapTexts } from '../texts/map.ts';
import { texts } from '../texts.ts';
import { useWait } from './LiveMap.tsx';
import type { Live } from './live.ts';

const say = mapTexts.settings;
const whole = new Intl.NumberFormat('fr-FR', { maximumSignificantDigits: 3 });
/** Beside the page, for the selected map. */
export function MapSettings({
  live,
  store,
  block,
  announce,
  onPick,
}: {
  live: Live;
  store: EditorStore;
  block: BlockOf<'map'>;
  announce: (text: string) => void;
  /** Asks for another web map. */
  onPick: () => void;
}): ReactNode {
  const { id } = block;
  const isMoving = useSyncExternalStore(live.subscribe, () => live.moving() === id);
  const [isOpening, setOpening] = useState(false);
  const waits = useWait(isOpening);
  const { change } = store.getState();
  const edit = (label: string, recipe: (block: BlockOf<'map'>) => void, group?: string) =>
    change(
      label,
      (draft: Definition) => {
        const target = blockOf(draft, id);
        if (target?.type === 'map') recipe(target);
      },
      group,
    );
  const onMove = (extent: MapExtent): boolean => {
    const { history } = store.getState();
    try {
      edit(say.moved, (target) => {
        target.extent = extent;
      });
    } catch {
      // Over a limit of the definition.
    }
    if (store.getState().history === history) return false;
    announce(say.scale(whole.format(extent.scale * groundFactor(extent))));
    return true;
  };
  const move = async () => {
    announce(mapTexts.loading);
    setOpening(true);
    const isOpen = await live.move(id, onMove);
    setOpening(false);
    // A failure is told beside the page.
    announce(isOpen ? say.keys : '');
  };
  return (
    <>
      <Button onPress={() => void (isMoving ? live.move(null) : move())}>
        {isMoving ? say.done : say.move}
      </Button>
      {isMoving ? <p>{say.keys}</p> : waits && <p>{waits}</p>}
      <Button onPress={onPick}>{say.pick}</Button>
      <Checked
        label={texts.blocks.fields.alt}
        value={block.alt ?? ''}
        check={words(1000)}
        onChange={(text) =>
          edit(
            texts.editor.actions.edit,
            (target) => {
              target.alt = text.trim() ? text : null;
            },
            `block-${id}-alt`,
          )
        }
      />
    </>
  );
}
