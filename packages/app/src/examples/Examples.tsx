import { parseDefinition } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useState } from 'react';
import type { ApiClient } from '../persistence/api.ts';
import { libraryTexts as say } from '../texts/library.ts';
import styles from './examples.module.css';
import { EXAMPLES } from './index.ts';

/** `open`: makes one infographic at a time, tells what fails, and opens it. */
export function Examples({
  api,
  open,
}: {
  api: ApiClient;
  open: (working: string, make: () => Promise<string>, notMade: (cause: string) => string) => Promise<void>;
}): ReactNode {
  const [isOpen, setIsOpen] = useState(false);
  const [failures, setFailures] = useState(0);
  const copy = async (load: () => Promise<unknown>) => {
    setFailures(0);
    // Before anything is created: a failure here is sure.
    const definition = await load().then(parseDefinition, () => null);
    if (!definition) return setFailures((count) => count + 1);
    await open(say.creating, async () => (await api.create(definition, null)).id, say.notCreated);
  };
  return (
    <>
      <Button aria-expanded={isOpen} onPress={() => setIsOpen(!isOpen)}>
        {say.examples.see}
      </Button>
      {isOpen && (
        <div className={styles.examples}>
          <p>{say.examples.help}</p>
          <ul aria-label={say.examples.list}>
            {EXAMPLES.map(({ id, name, load }) => (
              <li key={id}>
                <Button onPress={() => void copy(load)}>{name}</Button>
              </li>
            ))}
          </ul>
          {failures > 0 && (
            <p key={failures} role="alert">
              {say.examples.notLoaded}
            </p>
          )}
        </div>
      )}
    </>
  );
}
