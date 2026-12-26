import { Button, Toolbar } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import type { DataBlock } from '../data/bindings.ts';
import { texts } from '../texts.ts';
import styles from './blocks.module.css';
import type { WrittenRole } from './data-blocks.ts';
import type { ObjectKind } from './objects.ts';

/** `table`: typed on the page. One of the catalogue is among the answers of a chart. */
export type Insertion = DataBlock['type'] | 'map' | WrittenRole | ObjectKind;

export function InsertMenu({
  groups,
  refused,
  insert,
}: {
  // By family, in the order of the menu.
  groups: Readonly<Record<string, readonly Insertion[]>>;
  // The one that the page is full of. Said beside the buttons.
  refused: Insertion | null;
  insert: (type: Insertion) => void;
}): ReactNode {
  return (
    <Toolbar label={texts.blocks.insert}>
      <span className={styles.name}>{texts.blocks.insert}</span>
      {Object.entries(groups).map(
        ([name, types]) =>
          types.length > 0 && (
            // biome-ignore lint/a11y/useSemanticElements: a fieldset is for fields.
            <div key={name} role="group" aria-label={name} className={styles.family}>
              <span aria-hidden="true">{name}</span>
              {types.map((type) => (
                <Button key={type} isDisabled={type === refused} onPress={() => insert(type)}>
                  {texts.blocks[type]}
                </Button>
              ))}
            </div>
          ),
      )}
    </Toolbar>
  );
}
