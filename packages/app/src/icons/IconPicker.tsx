import type { SvgNode } from '@mapstudio/core';
import { Button, TextField } from '@mapstudio/ui';
import { type ReactNode, useEffect, useState } from 'react';
import styles from '../blocks/objects.module.css';
import { Drawing } from '../page/Drawing.tsx';
import { objectTexts } from '../texts/objects.ts';
import { findIcons, type Icon, loadIcon } from './icons.ts';

const say = objectTexts.pictogram;
// All of them would be a long way for the Tab key: a word finds the others.
const SHOWN = 30;

const drawingOf = ({ nodes }: Icon): SvgNode => ({
  tag: 'svg',
  attributes: { viewBox: '0 0 24 24' },
  children: [
    {
      tag: 'g',
      attributes: {
        ...{ fill: 'none', stroke: '#1a1a1a', 'stroke-width': 1.75 },
        ...{ 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
      },
      children: nodes,
    },
  ],
});

type Found = { count: number; icons: Icon[] } | 'failed' | null;
/** By a word, in French. The chosen one is told by its frame, and to a screen reader. */
export function IconPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (icon: string) => void;
}): ReactNode {
  const [asked, setAsked] = useState({ text: '', tries: 0 });
  // Those of before stay until the next ones are there.
  const [found, setFound] = useState<Found>(null);
  useEffect(() => {
    let isLast = true;
    const search = async (): Promise<Found> => {
      const all = await findIcons(asked.text);
      const icons = await Promise.all(all.slice(0, SHOWN).map(({ id }) => loadIcon(id)));
      return { count: all.length, icons: icons.flatMap((icon) => icon ?? []) };
    };
    search()
      .catch(() => 'failed' as const)
      .then((next) => isLast && setFound(next));
    return () => {
      isLast = false;
    };
  }, [asked]);
  return (
    <>
      <TextField
        label={say.search}
        description={say.hint}
        value={asked.text}
        onChange={(text) => setAsked({ ...asked, text })}
      />
      <p role="status">
        {found === null
          ? say.searching
          : found === 'failed'
            ? ''
            : say.count(found.count, found.icons.length)}
      </p>
      {found === 'failed' && (
        <>
          <p role="alert">{say.failed}</p>
          <Button onPress={() => setAsked({ ...asked, tries: asked.tries + 1 })}>{objectTexts.retry}</Button>
        </>
      )}
      {found !== null && found !== 'failed' && found.icons.length > 0 && (
        <ul className={styles.icons} aria-label={say.list}>
          {found.icons.map((icon) => (
            <li key={icon.id}>
              <button
                type="button"
                className={styles.icon}
                aria-label={icon.name}
                title={icon.name}
                aria-pressed={icon.id === value}
                onClick={() => onChange(icon.id)}
              >
                <Drawing node={drawingOf(icon)} alt={null} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
