import type { DefinitionSummary } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import styles from '../routes/library.module.css';
import { momentOf } from '../save/moment.ts';
import { libraryTexts as say } from '../texts/library.ts';
import { texts } from '../texts.ts';

export const nameOf = ({ title }: Pick<DefinitionSummary, 'title'>) => title.trim() || say.untitled;
/** Of the link that opens it. */
export const linkOf = (id: string) => `open-${id}`;

/**
 * One line, without a picture of the page: it would show its figures to who may not read the layer. What only the
 * owner may do is not there for the others.
 */
export function Item({
  item,
  now,
  onShare,
  onCopy,
  onRemove,
}: {
  item: DefinitionSummary;
  now: Date;
  onShare: () => void;
  onCopy: () => void;
  onRemove: () => void;
}): ReactNode {
  const { id, access, owner, shared } = item;
  const isOwn = access === 'own';
  const name = nameOf(item);
  const details = [
    texts.formats[item.format],
    ...(isOwn ? [] : [say.by(owner)]),
    say.changed(momentOf(item.updatedAt, now)),
    ...(isOwn && shared ? [say.isShared] : []),
    ...(access === 'read' ? [say.readOnly] : []),
  ];
  return (
    <li className={styles.item}>
      <div>
        <Link href={`/e/${id}`} id={linkOf(id)} className={styles.link}>
          {name}
        </Link>
        <p className={styles.details}>{details.join(', ')}</p>
      </div>
      <div className={styles.actions}>
        {isOwn && (
          <Button aria-label={say.shareOne(name)} onPress={onShare}>
            {say.share}
          </Button>
        )}
        <Button aria-label={say.copyOne(name)} onPress={onCopy}>
          {say.copy}
        </Button>
        {isOwn && (
          <Button aria-label={say.removeOne(name)} onPress={onRemove}>
            {say.remove}
          </Button>
        )}
      </div>
    </li>
  );
}
