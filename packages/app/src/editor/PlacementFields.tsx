import { type Block, type Definition, FORMATS, type PageLayout } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import { NumberField } from '../map/Committed.tsx';
import { placementTexts as say } from '../texts/placement.ts';
import { texts } from '../texts.ts';
import { MAX_MM, MIN_MM, runFree, setFree } from './free.ts';
import type { FreeCommand } from './keyboard.ts';
import { clampFree } from './placement.ts';
import styles from './placement-fields.module.css';
import type { EditorStore } from './store.ts';

const ORDERS = ['front', 'forward', 'backward', 'back'] as const;

/** The place of the block selected: out of the grid, at an exact place, over or under the others. */
export function PlacementFields({
  store,
  block,
  definition,
  layout,
  announce,
}: {
  store: EditorStore;
  block: Block;
  definition: Definition;
  // Of the page shown. Undefined before it is there.
  layout: PageLayout | undefined;
  announce: (text: string) => void;
}): ReactNode {
  const { id, placement } = block;
  const run = (command: FreeCommand) => layout && runFree(command, { store, announce, layout });
  const isFree = placement.mode === 'free';
  const isShown = !!layout && Object.hasOwn(layout.rects, id);
  const page = FORMATS[definition.parameters.format];
  const field = (key: 'x' | 'y' | 'width' | 'height') => {
    if (!isFree) return null;
    const rect = clampFree(definition, placement.rect);
    const isAcross = key === 'x' || key === 'width';
    // Half of the block stays on the page, as with the pointer.
    const half = (isAcross ? rect.width : rect.height) / 2;
    const isPlace = key === 'x' || key === 'y';
    return (
      <NumberField
        label={say[key]}
        value={rect[key]}
        min={isPlace ? -half : Math.min(MIN_MM, rect[key])}
        max={isPlace ? (isAcross ? page.width : page.height) - half : MAX_MM}
        onCommit={(value) =>
          store
            .getState()
            .change(texts.editor.actions[isPlace ? 'move' : 'resize'], (draft) =>
              setFree(draft, id, { rect: { ...rect, [key]: value } }),
            )
        }
      />
    );
  };
  return (
    <section className={styles.fields} aria-labelledby="placement" data-tour="placement">
      <h2 id="placement" className={styles.title}>
        {say.title}
      </h2>
      {!isFree && <p>{isShown ? say.inGrid : say.noPlace}</p>}
      {/* The same button before and after: it keeps the focus. */}
      {(isFree || isShown) && (
        <Button onPress={() => run({ kind: isFree ? 'attach' : 'detach' })}>
          {isFree ? say.attach : say.detach}
        </Button>
      )}
      {isFree && (
        <>
          <p>{say.readLast}</p>
          <div className={styles.pair}>
            {field('x')}
            {field('y')}
            {field('width')}
            {field('height')}
          </div>
          {block.type === 'map' ? (
            <p>{say.mapStaysStraight}</p>
          ) : (
            <NumberField
              label={say.rotation}
              value={placement.rotation}
              min={-180}
              max={180}
              onCommit={(rotation) =>
                store.getState().change(say.actions.turn, (draft) => setFree(draft, id, { rotation }))
              }
            />
          )}
          <fieldset className={styles.order} aria-label={say.order}>
            {ORDERS.map((to) => (
              <Button key={to} onPress={() => run({ kind: 'stack', to })}>
                {say.stack[to]}
              </Button>
            ))}
          </fieldset>
        </>
      )}
    </section>
  );
}
