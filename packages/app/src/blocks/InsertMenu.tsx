import { Button, Toolbar } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import { texts } from '../texts.ts';
import styles from './blocks.module.css';
import type { DataBlock } from './data-blocks.ts';

export function InsertMenu({
  hasIndicators,
  insert,
}: {
  hasIndicators: boolean;
  insert: (type: DataBlock['type']) => void;
}): ReactNode {
  return (
    <>
      <Toolbar label={texts.blocks.insert}>
        <span className={styles.name}>{texts.blocks.insert}</span>
        {(['kpi', 'chart'] as const).map((type) => (
          <Button key={type} isDisabled={!hasIndicators} onPress={() => insert(type)}>
            {texts.blocks[type]}
          </Button>
        ))}
      </Toolbar>
      {!hasIndicators && <p>{texts.blocks.noIndicator}</p>}
    </>
  );
}
