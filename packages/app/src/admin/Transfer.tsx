import type { Auth } from '@mapstudio/auth';
import type { TransferCounts } from '@mapstudio/core';
import { Button, Dialog, TextField } from '@mapstudio/ui';
import { type ReactNode, useRef, useState } from 'react';
import { keepFocus } from '../focus.ts';
import { ApiFailure, codeOf, createRequest, mayBeCreated } from '../persistence/api.ts';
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
  const [asked, setAsked] = useState<'no' | 'first' | 'changed'>('no');
  const [message, tell] = useNotice();
  const title = useRef<HTMLHeadingElement>(null);
  // Before the next render as well.
  const busy = useRef(false);
  // Of the names: what is counted for others no longer matters.
  const turn = useRef(0);
  const isCounting = useRef(false);

  const change = (changes: Partial<typeof names>) => {
    turn.current++;
    if (isCounting.current) tell(null);
    isCounting.current = false;
    setNames((old) => ({ ...old, ...changes }));
    setCounted(null);
  };
  /** Someone whom the service has never seen, by the name that it refuses. */
  const strangerIn = (error: unknown, { from, to }: typeof names) => {
    if (!(error instanceof ApiFailure) || error.code !== 'invalid') return null;
    return say.stranger(error.path === '/to' ? to : from);
  };
  /** False: nothing to give, a failure, or other names meanwhile. */
  const count = async (about: typeof names): Promise<boolean> => {
    const mine = ++turn.current;
    isCounting.current = true;
    setCounted(null);
    tell({ text: say.counting, tone: 'info' });
    try {
      const counts = await api.count(about.from);
      if (mine !== turn.current) return false;
      const hasSome = Object.values(counts).some((value) => value > 0);
      tell({ text: (hasSome ? say.has : say.nothing)(about.from, counts), tone: 'info' });
      if (hasSome) setCounted({ ...about, counts });
      return hasSome;
    } catch (error) {
      if (mine === turn.current)
        tell({ text: strangerIn(error, about) ?? problemOf(error, say.notCounted), tone: 'error' });
      return false;
    } finally {
      if (mine === turn.current) isCounting.current = false;
    }
  };
  const ask = () => {
    if (busy.current) return;
    const about = { from: names.from.trim(), to: names.to.trim() };
    setCounted(null);
    if (!about.from || !about.to) return tell({ text: say.empty, tone: 'error' });
    if (about.from === about.to) return tell({ text: say.same, tone: 'error' });
    void count(about);
  };
  const transfer = async ({ from, to, counts }: Counted) => {
    setAsked('no');
    if (busy.current) return;
    busy.current = true;
    const mine = turn.current;
    tell({ text: say.transferring, tone: 'info' });
    try {
      const given = await api.transfer(from, to, counts);
      if (mine === turn.current) setNames({ from: '', to: '' });
      setCounted(null);
      tell({ text: say.done(from, to, given), tone: 'info' });
      keepFocus(title);
    } catch (error) {
      if (codeOf(error) === 'conflict') {
        // Not what the person agreed to: counted and asked again, unless they went on to other names.
        if (mine !== turn.current) tell({ text: say.changed(from), tone: 'error' });
        else if (await count({ from, to })) setAsked('changed');
        else keepFocus(title);
      } else if (mayBeCreated(error)) {
        setCounted(null);
        keepFocus(title);
        tell({ text: say.unsure, tone: 'error' });
      } else tell({ text: strangerIn(error, { from, to }) ?? problemOf(error, say.notDone), tone: 'error' });
    } finally {
      busy.current = false;
    }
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
          ask();
        }}
      >
        <TextField label={say.from} value={names.from} onChange={(from) => change({ from })} />
        <TextField label={say.to} value={names.to} onChange={(to) => change({ to })} description={say.case} />
        <div className={styles.actions}>
          <Button type="submit" variant={counted ? 'plain' : 'primary'}>
            {say.count}
          </Button>
          {counted && <Button onPress={() => setAsked('first')}>{say.transfer}</Button>}
        </div>
      </form>
      <Notice message={message} />
      {asked !== 'no' && counted && (
        <Dialog
          title={say.question}
          isOpen
          onClose={() => setAsked('no')}
          actions={
            <>
              <Button onPress={() => setAsked('no')}>{say.cancel}</Button>
              <Button variant="danger" onPress={() => void transfer(counted)}>
                {say.confirm(counted.to)}
              </Button>
            </>
          }
        >
          {asked === 'changed' && <p>{say.changed(counted.from)}</p>}
          <p>{say.has(counted.from, counted.counts)}</p>
          <p>{say.means(counted.from, counted.to)}</p>
          <p>{say.shared(counted.from)}</p>
        </Dialog>
      )}
    </>
  );
}
