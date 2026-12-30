import { Button, Toolbar } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import type { DataBlock } from '../data/bindings.ts';
import { pagesTexts } from '../texts/pages.ts';
import { texts } from '../texts.ts';
import styles from './blocks.module.css';
import type { WrittenRole } from './data-blocks.ts';
import type { ObjectKind } from './objects.ts';

/** `table`: typed on the page. One of the catalogue is among the answers of a chart. */
export type Insertion = DataBlock['type'] | 'map' | 'page' | WrittenRole | ObjectKind;

export function InsertMenu({
  groups,
  refused,
  insert,
}: {
  // By family, in the order of the menu.
  groups: Readonly<Record<string, readonly Insertion[]>>;
  // Those that there are enough of. Said beside the buttons.
  refused: readonly Insertion[];
  insert: (type: Insertion) => void;
}): ReactNode {
  return (
    <Toolbar label={texts.blocks.insert}>
      <span className={styles.name}>{texts.blocks.insert}</span>
      {Object.entries(groups).map(
        ([name, types]) =>
          types.length > 0 && (
            // biome-ignore lint/a11y/useSemanticElements: a fieldset is for fields.
            <div
              key={name}
              role="group"
              aria-label={name}
              className={styles.family}
              data-commands={name === texts.blocks.families.pages ? texts.editor.page : texts.blocks.insert}
            >
              <span aria-hidden="true">{name}</span>
              {types.map((type) => (
                <Button key={type} isDisabled={refused.includes(type)} onPress={() => insert(type)}>
                  {type === 'page' ? pagesTexts.add : texts.blocks[type]}
                </Button>
              ))}
            </div>
          ),
      )}
    </Toolbar>
  );
}
