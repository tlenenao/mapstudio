import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useCallback, useState } from 'react';
import { codeOf } from '../persistence/api.ts';
import { causeOf } from '../save/cause.ts';
import { texts } from '../texts/admin.ts';
import styles from './admin.module.css';

export type Message = { text: string; tone: 'info' | 'error'; action?: ReactNode };
type Told = Message & { count: number };

/** The last message, and what tells the next one. */
export function useNotice(first: Message | null = null): [Told | null, (message: Message | null) => void] {
  const [told, setTold] = useState<Told | null>(first && { ...first, count: 0 });
  const tell = useCallback(
    (message: Message | null) =>
      setTold((before) => message && { ...message, count: (before?.count ?? 0) + 1 }),
    [],
  );
  return [told, tell];
}
export function Notice({ message }: { message: Told | null }): ReactNode {
  const { text = '', tone, action, count } = message ?? {};
  const isInfo = tone === 'info';
  return (
    <>
      {/* Always mounted: a region added with its text may not be announced. */}
      <div className={isInfo ? '' : styles.hidden}>
        <Banner tone="info" action={isInfo && action}>
          <span key={count}>{isInfo && text}</span>
        </Banner>
      </div>
      {tone === 'error' && (
        <Banner key={count} tone="error" action={action}>
          {text}
        </Banner>
      )}
    </>
  );
}

/** Nothing of the person is lost by it: what they typed is in the storage of the tab. */
export const reloading = <Button onPress={() => location.reload()}>{texts.list.reload}</Button>;
export const problemOf = (error: unknown, textOf: (cause: string) => string): string =>
  codeOf(error) === 'forbidden' ? texts.form.forbidden : textOf(causeOf(codeOf(error)));
