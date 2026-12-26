import { Button, Toolbar } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import type { DataBlock } from '../data/bindings.ts';
import { pagesTexts } from '../texts/pages.ts';
import { texts } from '../texts.ts';
import styles from './blocks.module.css';
import type { WrittenRole } from './data-blocks.ts';

/** A table is one of the answers of a chart. */
export type Insertion = Exclude<DataBlock['type'], 'table'> | 'map' | 'page' | WrittenRole;

export function InsertMenu({
  types,
  refused,
  insert,
}: {
  types: readonly Insertion[];
  // Those that there are enough of. Said beside the buttons.
  refused: readonly Insertion[];
  insert: (type: Insertion) => void;
}): ReactNode {
  return (
    <Toolbar label={texts.blocks.insert}>
      <span className={styles.name}>{texts.blocks.insert}</span>
      {types.map((type) => (
        <Button key={type} isDisabled={refused.includes(type)} onPress={() => insert(type)}>
          {type === 'page' ? pagesTexts.add : texts.blocks[type]}
        </Button>
      ))}
    </Toolbar>
  );
}
