import type { Auth } from '@mapstudio/auth';
import type { AuditAction } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { keepFocus } from '../focus.ts';
import { createRequest } from '../persistence/api.ts';
import { dateOf } from '../save/moment.ts';
import { texts } from '../texts/admin.ts';
import { auditTexts as say } from '../texts/audit.ts';
import { texts as common } from '../texts.ts';
import { type AuditLine, createAccounts } from './accounts.ts';
import styles from './admin.module.css';
import { Notice, problemOf, useNotice } from './Notice.tsx';

// That of the service.
const PAGE = 100;
const lineOf = (id: string) => `audit-${id}`;

/** Who did what, and when. Only to read. */
export default function Audit({ auth }: { auth: Auth }): ReactNode {
  const [api] = useState(() => createAccounts(createRequest({ auth, fetch, tab: crypto.randomUUID() })));
  const [action, setAction] = useState<AuditAction | null>(null);
  const [lines, setLines] = useState<readonly AuditLine[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [message, tell] = useNotice();
  const title = useRef<HTMLHeadingElement>(null);
  const reads = useRef(0);
  // The line whose reading goes on from: the button that brought it may be gone.
  const next = useRef<string | null>(null);
  useEffect(() => {
    const line = next.current && document.getElementById(lineOf(next.current));
    if (!line) return;
    next.current = null;
    line.focus();
  });

  const read = useCallback(
    async (before?: string) => {
      const turn = ++reads.current;
      try {
        const more = await api.audit(action, before);
        // Only the last one asked for counts, in whatever order they come.
        if (turn !== reads.current) return;
        // With nothing more, the last one there was.
        if (before) next.current = more[0]?.id ?? before;
        setLines((old) => (before && old ? [...old, ...more] : more));
        setHasMore(more.length >= PAGE);
        tell(null);
      } catch (error) {
        if (turn !== reads.current) return;
        const again = (
          <Button onPress={() => void read(before).then(() => keepFocus(title))}>{texts.retry}</Button>
        );
        tell({ text: problemOf(error, say.notLoaded), tone: 'error', action: again });
      }
    },
    [api, action, tell],
  );
  useEffect(() => {
    setLines(null);
    setHasMore(false);
    void read();
    return () => {
      reads.current++;
    };
  }, [read]);

  return (
    <>
      <h2 ref={title} tabIndex={-1}>
        {say.title}
      </h2>
      <p className={styles.locked}>{say.about}</p>
      <div className={styles.field}>
        <label htmlFor="audit-act">{say.act}</label>
        <select
          id="audit-act"
          value={action ?? ''}
          onChange={(event) => setAction((event.target.value || null) as AuditAction | null)}
        >
          <option value="">{say.every}</option>
          {Object.entries(say.acts).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <Notice message={message} />
      <p role="status" className={styles.help}>
        {lines
          ? lines.length > 0
            ? say.shown(lines.length, hasMore)
            : say.empty
          : !message && common.loading}
      </p>
      {lines && lines.length > 0 && (
        <table aria-label={say.title} className={styles.lines}>
          <thead>
            <tr>
              {[say.at, say.actor, say.act, say.target, say.detail].map((name) => (
                <th key={name} scope="col">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.id} id={lineOf(line.id)} tabIndex={-1}>
                <td>{dateOf(line.at)}</td>
                <td>{line.actor}</td>
                <td>{say.actOf(line.action)}</td>
                <td>{line.target ?? say.none}</td>
                <td>{say.detailOf(line.detail) || say.none}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {hasMore && (
        <div>
          <Button onPress={() => void read(lines?.at(-1)?.id)}>{say.more}</Button>
        </div>
      )}
    </>
  );
}
