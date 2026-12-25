import { Button, Toolbar } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import type { DataBlock } from '../data/bindings.ts';
import { texts } from '../texts.ts';
import styles from './blocks.module.css';
import type { WrittenRole } from './data-blocks.ts';

/** A table is one of the answers of a chart. */
export type Insertion = Exclude<DataBlock['type'], 'table'> | 'map' | WrittenRole;

export function InsertMenu({
  types,
  refused,
  insert,
}: {
  types: readonly Insertion[];
  // The one that the page is full of. Said beside the buttons.
  refused: Insertion | null;
  insert: (type: Insertion) => void;
}): ReactNode {
  return (
    <Toolbar label={texts.blocks.insert}>
      <span className={styles.name}>{texts.blocks.insert}</span>
      {types.map((type) => (
        <Button key={type} isDisabled={type === refused} onPress={() => insert(type)}>
          {texts.blocks[type]}
        </Button>
      ))}
    </Toolbar>
  );
}
