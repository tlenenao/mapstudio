import { Button, Toolbar } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import { texts } from '../texts.ts';
import styles from './blocks.module.css';
import type { DataBlock, WrittenRole } from './data-blocks.ts';

export type Insertion = DataBlock['type'] | WrittenRole;

export function InsertMenu({
  types,
  insert,
}: {
  types: readonly Insertion[];
  insert: (type: Insertion) => void;
}): ReactNode {
  return (
    <Toolbar label={texts.blocks.insert}>
      <span className={styles.name}>{texts.blocks.insert}</span>
      {types.map((type) => (
        <Button key={type} onPress={() => insert(type)}>
          {texts.blocks[type]}
        </Button>
      ))}
    </Toolbar>
  );
}
