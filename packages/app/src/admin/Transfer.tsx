import type { Auth } from '@mapstudio/auth';
import type { TransferCounts } from '@mapstudio/core';
import { Button, Dialog, TextField } from '@mapstudio/ui';
import { type ReactNode, useRef, useState } from 'react';
import { keepFocus } from '../focus.ts';
import { ApiFailure, createRequest, mayBeCreated } from '../persistence/api.ts';
import { transferTexts as say } from '../texts/transfer.ts';
import { createAccounts } from './accounts.ts';
import styles from './admin.module.css';
import { Notice, problemOf, useNotice } from './Notice.tsx';

type Counted = { from: string; to: string; counts: TransferCounts };

/** Counted first, then confirmed with both names. */
export default function Transfer({ auth }: { auth: Auth }): ReactNode {
  const [api] = useState(() => createAccounts(createRequest({ auth, fetch, tab: crypto.randomUUID() })));
  const [names, setNames] = useState({ from: '', to: '' });
  const [counted, setCounted] = useState<Counted | null>(null);
  const [isAsked, setIsAsked] = useState(false);
  const [message, tell] = useNotice();
  const title = useRef<HTMLHeadingElement>(null);
  // Before the next render as well.
  const busy = useRef(false);

  const change = (changes: Partial<typeof names>) => {
    // What is on its way is about the names of its start.
    if (busy.current) return;
    setNames({ ...names, ...changes });
    // No longer about these names.
    setCounted(null);
  };
  const run = async (working: string, work: () => Promise<void>, failed: (error: unknown) => string) => {
    if (busy.current) return;
    busy.current = true;
    tell({ text: working, tone: 'info' });
    try {
      await work();
    } catch (error) {
      tell({ text: failed(error), tone: 'error' });
    } finally {
      busy.current = false;
    }
  };
  /** Someone whom the service has never seen, by the name that it refuses. */
  const strangerIn = (error: unknown, { from, to }: typeof names) => {
    if (!(error instanceof ApiFailure) || error.code !== 'invalid') return null;
    return say.stranger(error.path === '/to' ? to : from);
  };
  const count = () => {
    const asked = { from: names.from.trim(), to: names.to.trim() };
    setCounted(null);
    if (!asked.from || !asked.to) return tell({ text: say.empty, tone: 'error' });
    if (asked.from === asked.to) return tell({ text: say.same, tone: 'error' });
    void run(
      say.counting,
      async () => {
        const counts = await api.count(asked.from);
        const hasSome = Object.values(counts).some((value) => value > 0);
        tell({ text: (hasSome ? say.has : say.nothing)(asked.from, counts), tone: 'info' });
        if (hasSome) setCounted({ ...asked, counts });
      },
      (error) => strangerIn(error, asked) ?? problemOf(error, say.notCounted),
    );
  };
  const transfer = ({ from, to }: Counted) => {
    setIsAsked(false);
    void run(
      say.transferring,
      async () => {
        const counts = await api.transfer(from, to);
        setCounted(null);
        setNames({ from: '', to: '' });
        tell({ text: say.done(from, to, counts), tone: 'info' });
        keepFocus(title);
      },
      (error) => {
        if (!mayBeCreated(error)) return strangerIn(error, { from, to }) ?? problemOf(error, say.notDone);
        setCounted(null);
        keepFocus(title);
        return say.unsure;
      },
    );
  };
  return (
    <>
      <h2 ref={title} tabIndex={-1}>
        {say.title}
      </h2>
      <p className={styles.locked}>{say.about}</p>
      <form
        className={styles.fields}
        onSubmit={(event) => {
          event.preventDefault();
          count();
        }}
      >
        <TextField label={say.from} value={names.from} onChange={(from) => change({ from })} />
        <TextField label={say.to} value={names.to} onChange={(to) => change({ to })} description={say.case} />
        <div className={styles.actions}>
          <Button type="submit" variant={counted ? 'plain' : 'primary'}>
            {say.count}
          </Button>
          {counted && <Button onPress={() => setIsAsked(true)}>{say.transfer}</Button>}
        </div>
      </form>
      <Notice message={message} />
      {isAsked && counted && (
        <Dialog
          title={say.question}
          isOpen
          onClose={() => setIsAsked(false)}
          actions={
            <>
              <Button onPress={() => setIsAsked(false)}>{say.cancel}</Button>
              <Button variant="danger" onPress={() => transfer(counted)}>
                {say.confirm(counted.to)}
              </Button>
            </>
          }
        >
          <p>{say.has(counted.from, counted.counts)}</p>
          <p>{say.means(counted.from, counted.to)}</p>
        </Dialog>
      )}
    </>
  );
}
