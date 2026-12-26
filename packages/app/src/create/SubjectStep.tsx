import type { Subject } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useState } from 'react';
import { Link } from 'wouter';
import type { DataSession } from '../data/open.ts';
import { focusHeading } from '../focus.ts';
import { type Icon, loadIcon } from '../icons/icons.ts';
import { OnDemand } from '../OnDemand.tsx';
import { Drawing } from '../page/Drawing.tsx';
import { createTexts as say } from '../texts/create.ts';
import { texts } from '../texts.ts';
import styles from './create.module.css';
import { addressOf, type Flow, type Offered, subjectsOf } from './flow.ts';

const loadPicker = () => import('../map/MapPicker.tsx');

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

function MapChoice({
  session,
  webmap,
  onChange,
}: {
  session: DataSession;
  webmap: string | null;
  onChange: (webmap: string | null) => void;
}): ReactNode {
  const [isChoosing, setChoosing] = useState(false);
  return (
    <section className={styles.panel} aria-label={say.map.title}>
      <h2 tabIndex={-1}>{say.map.title}</h2>
      <p className={styles.note}>{say.map.hint}</p>
      {isChoosing ? (
        <OnDemand load={loadPicker} notLoaded={texts.blocks.mapsNotLoaded}>
          {({ MapPicker }) => (
            <MapPicker
              {...{ session, isStart: true }}
              onChoose={(id) => {
                focusHeading();
                setChoosing(false);
                onChange(id);
              }}
              onCancel={() => {
                focusHeading();
                setChoosing(false);
              }}
            />
          )}
        </OnDemand>
      ) : (
        <div className={styles.choices}>
          <Button onPress={() => setChoosing(true)}>{webmap ? say.map.other : say.map.choose}</Button>
          {webmap && <Button onPress={() => onChange(null)}>{say.map.remove}</Button>}
        </div>
      )}
    </section>
  );
}

export function SubjectStep({
  session,
  offered,
  flow,
  onMap,
}: {
  session: DataSession;
  offered: Offered;
  flow: Flow;
  onMap: (webmap: string | null) => void;
}): ReactNode {
  const { subject: chosen, layer } = flow;
  // What was chosen after it stays with the same subject only.
  const after = addressOf({ ...flow, back: 'place' });
  return (
    <>
      <ul className={styles.subjects}>
        {subjectsOf(offered, layer).map((subject) => (
          <li key={subject.id}>
            <Link
              href={
                subject.id === chosen
                  ? after
                  : addressOf({
                      ...{ ...flow, subject: subject.id, period: null, back: null },
                      // That of a map comes before any subject.
                      entity: chosen === null ? flow.entity : null,
                    })
              }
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
      {layer !== null && (
        <p className={styles.hint}>
          {say.ofLayer}{' '}
          <Link href={addressOf({ ...flow, layer: null, back: 'subject' })}>{say.allSubjects}</Link>
        </p>
      )}
      <MapChoice {...{ session, webmap: flow.webmap }} onChange={onMap} />
      {chosen && (
        <Link href={after} className={styles.next}>
          {say.next}
        </Link>
      )}
    </>
  );
}
