import type { Definition, Share } from '@mapstudio/core';
import { createPortalClient, type PortalClient, type PortalGroup } from '@mapstudio/data';
import { Banner, Button, Dialog } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DataSession } from '../data/open.ts';
import { useVersions } from '../data/useBlockData.ts';
import { keepFocus } from '../focus.ts';
import { codeOf, createApiClient, mayBeCreated } from '../persistence/api.ts';
import { createSharesClient } from '../persistence/shares.ts';
import { useAnswer } from '../SignedIn.tsx';
import { causeOf } from '../save/cause.tsx';
import type { Session } from '../session.ts';
import { shareTexts as say } from '../texts/share.ts';
import { texts } from '../texts.ts';
import { createReach, layersOf, type Reach } from './reach.ts';
import styles from './share.module.css';

// That of the service.
const MAX_SHARES = 20;
// Beyond, the search finds them.
const MAX_SHOWN = 8;
const LONGEST = 15_000;
const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

type Opened = {
  data: DataSession;
  client: PortalClient;
  definition: Definition;
  shares: Share[];
  /** Null: the Portal does not say them. */
  groups: PortalGroup[] | null;
};
async function open(session: Pick<Session, 'auth' | 'openData'>, id: string): Promise<Opened> {
  const { auth } = session;
  const api = createApiClient({ auth, fetch, tab: crypto.randomUUID() });
  const [data, { definition }, shares] = await Promise.all([
    session.openData(),
    api.read(id),
    createSharesClient(auth, id).read(),
  ]);
  const { portalUrl, settings } = data;
  const client = createPortalClient({
    ...{ tokens: auth, portalUrl, trustedUrls: [portalUrl, ...settings.trustedUrls] },
  });
  return { data, client, definition, shares, groups: await groupsOf(client) };
}
async function groupsOf(client: PortalClient): Promise<PortalGroup[] | null> {
  try {
    const { groups } = await client.person(AbortSignal.timeout(LONGEST));
    if (!Array.isArray(groups)) return [];
    return groups
      .filter((group) => typeof group?.id === 'string')
      .map(({ id, title }) => ({ id, title: typeof title === 'string' ? title.trim() : '' }))
      .sort((a, b) => a.title.localeCompare(b.title, 'fr'));
  } catch {
    return null;
  }
}

function ReachOf({
  ask,
  group,
}: {
  ask: ((group: string) => Promise<Reach>) | null;
  group: string;
}): ReactNode {
  const [reach, setReach] = useState<Reach | null>(null);
  useEffect(() => {
    if (!ask) return;
    let isLast = true;
    ask(group).then((found) => isLast && setReach(found));
    return () => {
      isLast = false;
    };
  }, [ask, group]);
  // It says nothing when all is well: neither would it prove that everyone in the group may read.
  return (
    <>
      <p className={styles.reach}>{!reach && say.checking}</p>
      <p className={styles.reach} data-lacking>
        {reach && reach.lacking.length > 0 && say.lacking(reach.lacking)}
      </p>
      <p className={styles.reach}>
        {reach && reach.unverified.length > 0 && say.unverified(reach.unverified)}
      </p>
    </>
  );
}

function Groups({
  opened: { data, client, definition, shares: before, groups },
  id,
  onChanged,
}: {
  opened: Opened;
  id: string;
  onChanged: (isShared: boolean) => void;
}): ReactNode {
  const [service] = useState(() => createSharesClient(data.auth, id));
  const [shares, setShares] = useState<readonly Share[]>(before);
  const latest = useRef<readonly Share[]>(before);
  const [typed, setTyped] = useState('');
  const [message, setMessage] = useState<{ text: string; undo: (() => void) | null; count: number }>({
    ...{ text: '', undo: null, count: 0 },
  });
  const [failure, setFailure] = useState({ text: '', count: 0 });
  const heading = useRef<HTMLHeadingElement>(null);
  const line = useRef<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  // The new line, once it is there.
  useEffect(() => {
    const field = line.current && list.current?.querySelector<HTMLElement>(`[data-group="${line.current}"]`);
    if (!field) return;
    line.current = null;
    field.focus();
  });

  const versions = useVersions(data, definition);
  const isReady = [...versions.values()].every(({ status }) => status !== 'loading');
  const ask = useMemo(() => {
    if (!isReady) return null;
    const known = [...versions].flatMap(([ref, one]) =>
      one.status === 'ready' ? [[ref, one.indicator] as const] : [],
    );
    const layers = layersOf(definition, new Map(known));
    const reach = createReach(client, definition, AbortSignal.timeout(4 * LONGEST));
    return (group: string) => reach(layers, group);
  }, [isReady, versions, definition, client]);

  const nameOf = (group: string) => {
    const known = groups?.find((one) => one.id === group);
    return known ? known.title || say.untitled : groups ? say.left : group;
  };
  const refuse = (text: string) => setFailure(({ count }) => ({ text, count: count + 1 }));
  // One after the other: each one sends the whole list.
  const queue = useRef<Promise<void>>(Promise.resolve());
  /** Null: withdrawn. `isUndone`: nothing more to undo. */
  const change = (group: string, canEdit: boolean | null, isUndone = false) => {
    queue.current = queue.current.then(async () => {
      const shares = latest.current;
      const had = shares.find((one) => one.group === group);
      const isNew = !had && canEdit !== null;
      if (isNew && shares.length >= MAX_SHARES) return refuse(say.full(MAX_SHARES));
      const next =
        canEdit === null
          ? shares.filter((one) => one.group !== group)
          : had
            ? shares.map((one) => (one.group === group ? { group, canEdit } : one))
            : [...shares, { group, canEdit }];
      // At once, as the person sees it. The service has the last word.
      setShares(next);
      setFailure({ text: '', count: 0 });
      if (isNew) line.current = group;
      else if (canEdit === null) keepFocus(heading);
      try {
        latest.current = await service.replace(next);
        onChanged(latest.current.length > 0);
        const text = canEdit === null ? say.withdrawn(nameOf(group)) : say.now(nameOf(group), canEdit);
        const undo = isUndone ? null : () => change(group, had?.canEdit ?? null, true);
        setMessage(({ count }) => ({ text, undo, count: count + 1 }));
      } catch (error) {
        const code = codeOf(error);
        setMessage(({ count }) => ({ text: '', undo: null, count }));
        if (!mayBeCreated(error)) refuse(say.notChanged(code === 'invalid' ? say.refused : causeOf(code)));
        else {
          // Its answer was lost, and the change may be made: only the service knows.
          refuse(say.unsure);
          try {
            latest.current = await service.read();
            onChanged(latest.current.length > 0);
            refuse(say.readAgain);
          } catch {
            refuse(say.notReadAgain);
          }
        }
      }
      setShares(latest.current);
    });
  };

  const free = (groups ?? []).filter(({ id }) => !shares.some(({ group }) => group === id));
  const found = free.filter(({ title }) => plain(title).includes(plain(typed.trim())));
  return (
    <div className={styles.share}>
      <p>{say.meaning}</p>
      <p>{say.fixed}</p>
      {/* Always mounted: a region added with its text may not be announced. */}
      <Banner
        tone="info"
        action={
          message.undo && (
            <Button
              onPress={() => {
                message.undo?.();
                keepFocus(heading);
              }}
            >
              {say.undo}
            </Button>
          )
        }
      >
        <span key={message.count}>{message.text}</span>
      </Banner>
      {failure.text && (
        <Banner key={failure.count} tone="error">
          {failure.text}
        </Banner>
      )}
      <h3 ref={heading} tabIndex={-1}>
        {say.with}
      </h3>
      {shares.length === 0 && <p>{say.nobody}</p>}
      <ul ref={list} aria-label={say.with}>
        {shares.map(({ group, canEdit }) => {
          const name = nameOf(group);
          return (
            <li key={group}>
              <span>{name}</span>
              <div className={styles.right}>
                <select
                  data-group={group}
                  aria-label={say.rightOf(name)}
                  value={canEdit ? 'edit' : 'read'}
                  onChange={(event) => change(group, event.target.value === 'edit')}
                >
                  <option value="read">{say.read}</option>
                  <option value="edit">{say.edit}</option>
                </select>
              </div>
              <Button aria-label={say.withdrawOne(name)} onPress={() => change(group, null)}>
                {say.withdraw}
              </Button>
              <ReachOf ask={ask} group={group} />
            </li>
          );
        })}
      </ul>
      <h3>{say.add}</h3>
      {groups === null ? (
        <p>{say.unread}</p>
      ) : groups.length === 0 ? (
        <p>{say.noGroup}</p>
      ) : free.length === 0 ? (
        <p>{say.all}</p>
      ) : (
        <>
          <label className={styles.field}>
            {say.search}
            <input type="search" value={typed} onChange={(event) => setTyped(event.target.value)} />
          </label>
          <p role="status">{found.length === 0 && say.none}</p>
          <ul aria-label={say.add}>
            {found.slice(0, MAX_SHOWN).map(({ id, title }) => (
              <li key={id}>
                <span>{title || say.untitled}</span>
                <Button aria-label={say.addOne(title || say.untitled)} onPress={() => change(id, false)}>
                  {say.addButton}
                </Button>
              </li>
            ))}
          </ul>
          {found.length > MAX_SHOWN && <p>{say.more(found.length - MAX_SHOWN)}</p>}
        </>
      )}
    </div>
  );
}

function Content({
  session,
  id,
  onChanged,
  onRetry,
}: {
  session: Pick<Session, 'auth' | 'openData'>;
  id: string;
  onChanged: (isShared: boolean) => void;
  onRetry: () => void;
}): ReactNode {
  const opened = useAnswer(useCallback(() => open(session, id), [session, id]));
  if (opened === 'waiting') return <p role="status">{texts.loading}</p>;
  if (opened.failed)
    return (
      <Banner tone="error" action={<Button onPress={onRetry}>{say.retry}</Button>}>
        {say.notRead(causeOf(codeOf(opened.error)))}
      </Banner>
    );
  return <Groups opened={opened.value} id={id} onChanged={onChanged} />;
}

/** Of an infographic of this person. Each change is sent at once, and can be undone: there is nothing to save. */
export default function ShareDialog({
  session,
  id,
  name,
  onChanged,
  onClose,
}: {
  session: Pick<Session, 'auth' | 'openData'>;
  id: string;
  name: string;
  onChanged: (isShared: boolean) => void;
  onClose: () => void;
}): ReactNode {
  const [tries, setTries] = useState(0);
  return (
    <Dialog
      title={say.title(name)}
      isOpen
      onClose={onClose}
      actions={
        <Button variant="primary" onPress={onClose}>
          {say.close}
        </Button>
      }
    >
      <Content key={tries} {...{ session, id, onChanged }} onRetry={() => setTries((count) => count + 1)} />
    </Dialog>
  );
}
