import type { Block, Definition, PageLayout } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useId } from 'react';
import { useStore } from 'zustand';
import styles from '../advanced/advanced.module.css';
import { readingOrder } from '../page/compose.ts';
import { layersTexts as say } from '../texts/layers.ts';
import { texts } from '../texts.ts';
import { nameOf } from './announce.ts';
import { runFree } from './free.ts';
import { selectOnly } from './many.ts';
import { MARKS, toggleMark, useMarks } from './marks.ts';
import { alone } from './pages.ts';
import type { EditorStore } from './store.ts';

const isFree = ({ placement }: Block) => placement.mode === 'free';

/** The blocks of the page shown, those under another one too, then the marks over the page. */
export function LayersPanel({
  store,
  definition,
  page,
  layout,
  announce,
}: {
  store: EditorStore;
  definition: Definition;
  /** The rank of the one shown. */
  page: number;
  layout: PageLayout | undefined;
  announce: (text: string) => void;
}): ReactNode {
  const id = useId();
  const selection = useStore(store, (state) => state.selection);
  const marks = useMarks();
  const blocks = readingOrder(alone(definition, page));
  // Painted last, seen first.
  const free = blocks.filter(isFree).reverse();
  const grid = blocks.filter((block) => !isFree(block));
  const mayMove = free.some((block) => block.id === selection[0]);
  const move = (to: 'forward' | 'backward') =>
    layout && runFree({ kind: 'stack', to }, { store, announce, layout });
  const list = (name: string, of: readonly Block[]) =>
    of.length > 0 && (
      <section className={styles.group} aria-labelledby={`${id}-${name}`}>
        <h4 id={`${id}-${name}`}>{name}</h4>
        <ul className={styles.layers}>
          {of.map((block) => (
            <li key={block.id}>
              <button
                type="button"
                className={styles.row}
                aria-pressed={selection.includes(block.id)}
                onClick={() => selectOnly({ store, announce }, [block.id])}
              >
                {say.row(texts.editor.types[block.type], nameOf(block))}
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  return (
    <>
      {blocks.length > 0 && (
        <section className={styles.group} aria-labelledby={id}>
          <h3 id={id}>{say.title}</h3>
          <p>{say.order}</p>
          {free.length > 0 && (
            // Always there: the list would move under the pointer.
            <div className={styles.choice}>
              <Button isDisabled={!mayMove} onPress={() => move('forward')}>
                {say.forward}
              </Button>
              <Button isDisabled={!mayMove} onPress={() => move('backward')}>
                {say.backward}
              </Button>
            </div>
          )}
          {list(say.free, free)}
          {list(say.grid, grid)}
        </section>
      )}
      <fieldset className={`${styles.group} ${styles.marks}`} data-commands={say.marks}>
        <legend>{say.marks}</legend>
        {MARKS.map((mark) => (
          <Button
            key={mark}
            aria-pressed={marks[mark]}
            onPress={() => {
              toggleMark(mark);
              if (mark === 'bleed' && !marks.bleed && definition.export.bleed === 0) announce(say.noBleed);
            }}
          >
            {say.names[mark]}
          </Button>
        ))}
        <p>{say.marksHint}</p>
      </fieldset>
    </>
  );
}
