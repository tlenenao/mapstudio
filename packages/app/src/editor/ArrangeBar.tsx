import type { Edge } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import { useStore } from 'zustand';
import { selectionTexts as say } from '../texts/selection.ts';
import {
  alignMany,
  distributeMany,
  duplicate,
  freeOf,
  groupMany,
  mayGroup,
  removeMany,
  selectMany,
  ungroupMany,
  type Writing,
} from './many.ts';
import styles from './placement-fields.module.css';

const EDGES = Object.entries(say.edges) as [Edge, string][];
const AXES = Object.entries(say.axes) as ['x' | 'y', string][];

/** Beside the page, for several blocks: what is done on all of them. */
export function ArrangeBar({
  onLeave,
  ...writing
}: Writing & {
  /** This bar goes away, with the focus. */
  onLeave: () => void;
}): ReactNode {
  const { store } = writing;
  const free = useStore(store, ({ history, selection }) => freeOf(history.definition, selection).length);
  const isGroupable = useStore(store, () => mayGroup(writing));
  return (
    <div className={styles.fields}>
      <p>{say.together}</p>
      {free < 2 ? (
        <p>{say.notAligned}</p>
      ) : (
        <fieldset className={styles.order} aria-label={say.align}>
          {EDGES.map(([edge, label]) => (
            <Button key={edge} onPress={() => alignMany(writing, edge)}>
              {label}
            </Button>
          ))}
        </fieldset>
      )}
      {free > 2 && (
        <fieldset className={styles.order} aria-label={say.distribute}>
          {AXES.map(([axis, label]) => (
            <Button key={axis} onPress={() => distributeMany(writing, axis)}>
              {label}
            </Button>
          ))}
        </fieldset>
      )}
      <Button onPress={() => (isGroupable ? groupMany : ungroupMany)(writing)}>
        {isGroupable ? say.group : say.ungroup}
      </Button>
      <Button onPress={() => duplicate(writing)}>{say.duplicate}</Button>
      <Button
        onPress={() => {
          onLeave();
          removeMany(writing);
        }}
      >
        {say.remove}
      </Button>
      <Button
        onPress={() => {
          onLeave();
          selectMany(writing, []);
        }}
      >
        {say.deselect}
      </Button>
    </div>
  );
}
