import type { Auth } from '@mapstudio/auth';
import type { ModelSummary } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import card from '../create/create.module.css';
import { keepFocus } from '../focus.ts';
import { codeOf, createRequest } from '../persistence/api.ts';
import { createModels } from '../persistence/models.ts';
import { problemOf } from '../save/cause.tsx';
import { modelTexts as say } from '../texts/models.ts';
import { texts } from '../texts.ts';
import styles from './models.module.css';

type Message = { text: string; isError?: boolean; action?: ReactNode };
/** The models that this person may start from. Nothing without any. */
export default function ModelList({ auth }: { auth: Auth }): ReactNode {
  const [models] = useState(() => createModels(createRequest({ auth, fetch, tab: crypto.randomUUID() })));
  const [items, setItems] = useState<readonly ModelSummary[] | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const isShown = useRef(true);
  // Before the next render as well.
  const restoring = useRef(false);
  const read = useCallback(async () => {
    try {
      const items = await models.list();
      if (!isShown.current) return;
      setItems(items);
      setMessage(null);
    } catch {
      const action = <Button onPress={() => void read()}>{say.retry}</Button>;
      if (isShown.current) setMessage({ text: say.notListed, isError: true, action });
    }
  }, [models]);
  useEffect(() => {
    isShown.current = true;
    void read();
    return () => {
      isShown.current = false;
    };
  }, [read]);

  const restore = async (item: ModelSummary) => {
    if (restoring.current) return;
    restoring.current = true;
    keepFocus(heading);
    try {
      await models.restore(item.id).catch(async (error) => {
        // Perhaps back already: by a first try whose answer was lost, or from elsewhere.
        const items = await models.list().catch(() => []);
        if (!items.some(({ id }) => id === item.id)) throw error;
      });
      setItems((items) => [item, ...(items ?? []).filter(({ id }) => id !== item.id)]);
      setMessage({ text: say.restored(item.name) });
    } catch (error) {
      const again = <Button onPress={() => void restore(item)}>{say.retry}</Button>;
      setMessage({ ...problemOf(error, (cause) => say.notRestored(item.name, cause), again), isError: true });
    }
    restoring.current = false;
  };
  const remove = async (item: ModelSummary) => {
    keepFocus(heading);
    try {
      await models.remove(item.id).catch((error) => {
        // Already done elsewhere, or by a first try whose answer was lost.
        if (codeOf(error) !== 'not-found') throw error;
      });
      setItems((items) => items?.filter(({ id }) => id !== item.id) ?? null);
      const action = <Button onPress={() => void restore(item)}>{say.undo}</Button>;
      setMessage({ text: say.removed(item.name), action });
    } catch (error) {
      setMessage({ ...problemOf(error, (cause) => say.notRemoved(item.name, cause)), isError: true });
    }
  };

  if (!message && !items?.length) return null;
  return (
    <section className={styles.section}>
      <h2 ref={heading} tabIndex={-1}>
        {say.start}
      </h2>
      {items && items.length > 0 && <p className={styles.note}>{say.startHint}</p>}
      <div role="status">{!message?.isError && message?.text}</div>
      <div role="alert">{message?.isError && message.text}</div>
      {message?.action && <div>{message.action}</div>}
      <ul className={styles.list}>
        {items?.map((item) => (
          <li key={item.id}>
            <Link href={`/new?model=${item.id}`} className={`${card.card} ${styles.model}`}>
              <span className={card.name}>{item.name}</span>
              {item.description && <span>{item.description}</span>}
              <span className={styles.note}>
                {texts.formats[item.format]}. {say.scopes[item.scope]}
              </span>
            </Link>
            {item.canEdit && (
              <Button aria-label={say.removeOne(item.name)} onPress={() => void remove(item)}>
                {say.remove}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
