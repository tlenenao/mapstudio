import type { Subject } from '@mapstudio/core';
import { type ReactNode, useEffect, useState } from 'react';
import { Link } from 'wouter';
import { type Icon, loadIcon } from '../icons/icons.ts';
import { Drawing } from '../page/Drawing.tsx';
import { createTexts as say } from '../texts/create.ts';
import styles from './create.module.css';
import { addressOf, type Flow, type Offered, subjectsOf } from './flow.ts';

/** Its pictogram, once it is there. Until then, or without one: its first letter. */
function Badge({ subject: { name, icon: id } }: { subject: Subject }): ReactNode {
  const [icon, setIcon] = useState<Icon | null>(null);
  useEffect(() => {
    if (id)
      loadIcon(id).then(setIcon, () => {
        // The letter stays.
      });
  }, [id]);
  return (
    <span className={styles.badge} aria-hidden="true">
      {icon?.id === id && icon ? (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {icon.nodes.map((node, i) => (
            <Drawing key={i} node={node} alt={null} />
          ))}
        </svg>
      ) : (
        name.trim().charAt(0).toUpperCase()
      )}
    </span>
  );
}

export function SubjectStep({ offered, flow }: { offered: Offered; flow: Flow }): ReactNode {
  const { subject: chosen, format } = flow;
  // What was chosen after it stays with the same subject only.
  const after = addressOf({ ...flow, back: 'place' });
  return (
    <>
      <ul className={styles.subjects}>
        {subjectsOf(offered).map((subject) => (
          <li key={subject.id}>
            <Link
              href={subject.id === chosen ? after : addressOf({ subject: subject.id, format })}
              aria-current={subject.id === chosen || undefined}
              className={`${styles.card} ${styles.subject}`}
            >
              <Badge subject={subject} />
              <span className={styles.name}>{subject.name}</span>
              {subject.description && <span className={styles.note}>{subject.description}</span>}
            </Link>
          </li>
        ))}
      </ul>
      {chosen && (
        <Link href={after} className={styles.next}>
          {say.next}
        </Link>
      )}
    </>
  );
}
