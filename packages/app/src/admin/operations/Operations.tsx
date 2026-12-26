import {
  EDGES,
  type Ops,
  opsSchema,
  type QuotaKind,
  type Quotas,
  quotaKindSchema,
  quotasSchema,
} from '@mapstudio/core';
import { Button, TextField } from '@mapstudio/ui';
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { keepFocus } from '../../focus.ts';
import { numberIn } from '../../numbers.ts';
import { ApiFailure, codeOf, createRequest, mayBeCreated } from '../../persistence/api.ts';
import { causeOf } from '../../save/cause.tsx';
import { momentOf, useNow } from '../../save/moment.ts';
import type { Session } from '../../session.ts';
import { operationsTexts as say } from '../../texts/operations.ts';
import { texts as common } from '../../texts.ts';
import styles from '../admin.module.css';
import type { Draft } from '../fields.ts';
import { Notice, useNotice } from '../Notice.tsx';
import own from './operations.module.css';
import { shareOf } from './share.ts';

type Measure = Ops['measures'][number];
type Read = { ops: Ops; quotas: Quotas; at: string };
type Change = { username: string; kind: QuotaKind; value: number | null };

const MAX_NAME = 128;
const MAX_LIMIT = 100_000;
const format = new Intl.NumberFormat('fr-FR', { maximumSignificantDigits: 3 });
const whole = new Intl.NumberFormat('fr-FR');
const day = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'UTC' });
const timeOf = (ms: number) => {
  if (ms < 1000) return `${ms} ms`;
  return ms < 60_000 ? `${format.format(ms / 1000)} s` : `${format.format(ms / 60_000)} min`;
};
const sizeOf = (bytes: number) =>
  bytes < 1e9 ? `${format.format(bytes / 1e6)} Mo` : `${format.format(bytes / 1e9)} Go`;
const nameOf = (name: string) => (Object.hasOwn(say.names, name) ? say.names[name] : name);

/** How many times its budget an action takes. Last: those without a budget, then those without a measure. */
function distanceOf({ count, budget, p75 }: Measure): number {
  if (count === 0) return -2;
  return budget === null ? -1 : (p75 ?? Number.MAX_VALUE) / budget;
}

function Table({
  caption,
  columns,
  children,
}: {
  caption: string;
  columns: readonly string[];
  children: ReactNode;
}): ReactNode {
  return (
    <table className={own.table}>
      <caption>{caption}</caption>
      <thead>
        <tr>
          {columns.map((name) => (
            <th key={name} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

function SpeedRow({ measure }: { measure: Measure }): ReactNode {
  const { name, count, budget, within, p75 } = measure;
  const { speeds } = say;
  const isBeyond = budget !== null && (p75 === null || p75 > budget);
  const stateOf = () => {
    if (count === 0) return speeds.none;
    if (budget === null) return speeds.noBudget;
    return speeds[isBeyond ? 'beyond' : 'within'](timeOf(budget), shareOf(within ?? 0));
  };
  return (
    <tr>
      <th scope="row">{nameOf(name)}</th>
      <td>{count > 0 && whole.format(count)}</td>
      <td>
        {count > 0 &&
          (p75 === null ? speeds.over(timeOf(EDGES.at(-1) as number)) : speeds.atMost(timeOf(p75)))}
      </td>
      <td className={count > 0 && isBeyond ? own.beyond : ''}>{stateOf()}</td>
    </tr>
  );
}

const textIn = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * What the service measures and allows. Read when the person asks, never alone. `draft`: the quota that is typed and
 * not sent, kept by the screen, null when there is none. `onSending`: the screen stays until the answer.
 */
export function Operations({
  session: { auth },
  draft,
  onDraft,
  onSending,
}: {
  session: Pick<Session, 'auth'>;
  draft: Draft | null;
  onDraft: (draft: Draft | null) => void;
  onSending: (isSending: boolean) => void;
}): ReactNode {
  const [request] = useState(() => createRequest({ auth, fetch, tab: crypto.randomUUID() }));
  const [read, setRead] = useState<Read | null>(null);
  const [message, tell] = useNotice();
  const username = textIn(draft?.username);
  const kind = quotaKindSchema.safeParse(draft?.kind).data ?? 'exports';
  const limit = textIn(draft?.limit);
  const type = (change: Draft) => {
    const next = { username, kind, limit, ...change };
    onDraft(next.username || next.limit || next.kind !== 'exports' ? next : null);
  };
  const [isChecked, setIsChecked] = useState(false);
  // A change whose answer never came: the quotas are read before the next one.
  const isUnsure = useRef(false);
  // One call at a time: a late reading would hide a change, which waits for it.
  const reading = useRef<Promise<void> | null>(null);
  const isSending = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  const now = useNow();

  const ask = useCallback(
    async <T,>(schema: { parse(input: unknown): T }, method: string, path: string, body?: Change) => {
      const response = await request(method, `/api/${path}`, body ? { body } : {});
      try {
        return schema.parse(await response.json());
      } catch {
        // Not from the service: a proxy, an access point.
        throw new ApiFailure('unavailable');
      }
    },
    [request],
  );
  const load = useCallback(async () => {
    const [ops, quotas] = await Promise.all([
      ask(opsSchema, 'GET', 'ops'),
      ask(quotasSchema, 'GET', 'quotas'),
    ]);
    setRead({ ops, quotas, at: new Date().toISOString() });
    isUnsure.current = false;
  }, [ask]);
  const refresh = useCallback(
    async (told: string | null) => {
      if (reading.current || isSending.current) return;
      tell({ text: say.reading, tone: 'info' });
      reading.current = load().then(
        () => tell(told === null ? null : { text: told, tone: 'info' }),
        (error) => tell({ text: say.unread(causeOf(codeOf(error))), tone: 'error' }),
      );
      await reading.current;
      reading.current = null;
    },
    [load, tell],
  );
  useEffect(() => void refresh(null), [refresh]);

  const { quotas: words } = say;
  const readAgain = () =>
    load().then(
      () => tell({ text: words.readAgain, tone: 'error' }),
      () => tell({ text: words.notReadAgain, tone: 'error' }),
    );
  const send = async (next: Change, done: string, onDone: () => void) => {
    const mustRead = isUnsure.current;
    await reading.current;
    tell({ text: mustRead ? say.reading : words.saving, tone: 'info' });
    if (mustRead) return readAgain();
    try {
      const quotas = await ask(quotasSchema, 'PUT', 'quotas', next);
      setRead((old) => old && { ...old, quotas });
      tell({ text: done, tone: 'info' });
      onDone();
    } catch (error) {
      if (!mayBeCreated(error)) return tell({ text: words.refused(causeOf(codeOf(error))), tone: 'error' });
      isUnsure.current = true;
      await readAgain();
    }
  };
  const change = async (...what: Parameters<typeof send>) => {
    if (isSending.current) return;
    isSending.current = true;
    onSending(true);
    await send(...what);
    isSending.current = false;
    onSending(false);
  };

  const value = numberIn(limit);
  const isLimit = value !== null && Number.isInteger(value) && value >= 0 && value <= MAX_LIMIT;
  const name = username.trim();
  const save = () => {
    setIsChecked(true);
    if (!isLimit || name.length > MAX_NAME) return;
    void change({ username: name, kind, value }, words.saved, () => {
      onDraft(null);
      setIsChecked(false);
    });
  };
  // Heard on the way down: React Aria keeps the keys of its fields.
  const saveOnEnter = ({ key, target, nativeEvent }: KeyboardEvent) => {
    if (key === 'Enter' && target instanceof HTMLInputElement && !nativeEvent.isComposing) save();
  };

  const rows = read && [
    ...quotaKindSchema.options.map((each) => {
      const set = read.quotas.quotas.find((one) => one.username === '' && one.kind === each);
      return {
        username: '',
        kind: each,
        value: set?.value ?? read.quotas.defaults[each],
        isSet: Boolean(set),
      };
    }),
    ...read.quotas.quotas
      .filter((one) => one.username !== '')
      .map((one) => ({ ...one, isSet: true }))
      .sort((a, b) => a.username.localeCompare(b.username, 'fr')),
  ];
  return (
    <>
      <h2>{say.title}</h2>
      <Notice message={message} />
      <div className={styles.actions}>
        <Button onPress={() => void refresh(say.refreshed)}>{say.refresh}</Button>
        {read && <span className={styles.help}>{say.readAt(momentOf(read.at, now))}</span>}
      </div>
      {read && rows && (
        <>
          <p className={styles.locked}>{say.now(read.ops.exports.running, sizeOf(read.ops.databaseBytes))}</p>
          <p className={styles.help}>{say.speeds.help(read.ops.days)}</p>
          <Table caption={say.speeds.caption} columns={say.speeds.columns}>
            {read.ops.measures
              .toSorted((a, b) => distanceOf(b) - distanceOf(a) || (a.within ?? 0) - (b.within ?? 0))
              .map((measure) => (
                <SpeedRow key={measure.name} measure={measure} />
              ))}
          </Table>
          {read.ops.failures.length === 0 ? (
            <p className={styles.locked}>{say.failures.none(day.format(new Date(read.ops.since)))}</p>
          ) : (
            <Table caption={say.failures.caption} columns={say.failures.columns}>
              {read.ops.failures
                .toSorted((a, b) => b.count - a.count)
                .map(({ name, count }) => (
                  <tr key={name}>
                    <th scope="row">{nameOf(name)}</th>
                    <td>{whole.format(count)}</td>
                  </tr>
                ))}
            </Table>
          )}
          <h2 ref={title} tabIndex={-1}>
            {words.title}
          </h2>
          <p className={styles.help}>{words.help}</p>
          <Table caption={words.caption} columns={words.columns}>
            {rows.map((row) => (
              <tr key={`${row.kind} ${row.username}`}>
                <th scope="row">{row.username || words.everyone}</th>
                <td>{words.kinds[row.kind]}</td>
                <td>{row.value === 0 ? words.forbidden('0') : whole.format(row.value)}</td>
                <td>
                  {row.isSet ? (
                    <Button
                      aria-label={words.removeOne(row.kind, row.username)}
                      onPress={() =>
                        void change(
                          { username: row.username, kind: row.kind, value: null },
                          words.removed,
                          () => keepFocus(title),
                        )
                      }
                    >
                      {words.remove}
                    </Button>
                  ) : (
                    words.atStart
                  )}
                </td>
              </tr>
            ))}
          </Table>
          <fieldset className={styles.group} onKeyDownCapture={saveOnEnter}>
            <legend>{words.change}</legend>
            <TextField
              label={words.name}
              value={username}
              onChange={(username) => type({ username })}
              description={words.nameHelp}
              error={name.length > MAX_NAME ? words.nameTooLong : null}
            />
            <div className={styles.field}>
              <label htmlFor="quota-kind">{words.kind}</label>
              <select id="quota-kind" value={kind} onChange={(event) => type({ kind: event.target.value })}>
                {quotaKindSchema.options.map((each) => (
                  <option key={each} value={each}>
                    {words.kinds[each]}
                  </option>
                ))}
              </select>
            </div>
            <TextField
              label={words.limit}
              value={limit}
              onChange={(limit) => type({ limit })}
              description={words.limitHelp}
              error={isChecked && !isLimit ? words.badLimit : null}
            />
            <div>
              <Button variant="primary" onPress={save}>
                {words.save}
              </Button>
            </div>
          </fieldset>
        </>
      )}
      {!read && !message && <p>{common.loading}</p>}
    </>
  );
}
