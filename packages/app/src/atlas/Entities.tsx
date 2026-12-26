import { type Block, framedMaps, type Page } from '@mapstudio/core';
import { Banner, Button, Select, TextField } from '@mapstudio/ui';
import { type ReactNode, useId, useMemo, useState } from 'react';
import { nameOf } from '../editor/announce.ts';
import { texts } from '../texts/atlas.ts';
import { texts as common } from '../texts.ts';
import styles from './atlas.module.css';
import type { Model } from './useModel.ts';

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
// Whatever the case and the accents.
const folded = (words: string) => words.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const named = (blocks: readonly Block[]) => blocks.map((block) => `« ${nameOf(block)} »`).join(', ');

/** A zoning, then its entities. `limit`: beyond this number, one more is refused with this text. */
export function Entities({
  model: { zonings, level, setLevel, entities, withoutCode, codes, setCodes },
  limit,
}: {
  model: Model;
  limit?: { most: number; text: string; count: (chosen: number) => string };
}): ReactNode {
  const [search, setSearch] = useState('');
  // Counted: the same refusal twice is told twice.
  const [refused, setRefused] = useState(0);
  const shown = useMemo(() => {
    const words = folded(search.trim());
    return entities?.filter(({ code, name }) => folded(`${name} ${code}`).includes(words)) ?? [];
  }, [entities, search]);
  const change = (next: ReadonlySet<string>) => {
    if (limit && next.size > limit.most && next.size > codes.size) return setRefused((count) => count + 1);
    setRefused(0);
    setCodes(next);
  };
  /** Those that are shown only: a search chooses among the others. */
  const choose = (isChosen: boolean) => {
    const them = new Set(shown.map(({ code }) => code));
    change(isChosen ? codes.union(them) : codes.difference(them));
  };
  return (
    <>
      {zonings.length > 0 && (
        <Select
          label={texts.zoning}
          value={level}
          options={zonings.map(({ id, plural }) => ({ value: id, label: capital(plural) }))}
          onChange={(next) => {
            setRefused(0);
            setLevel(next);
          }}
        />
      )}
      {entities && (
        <fieldset className={styles.entities}>
          <legend>{texts.entities}</legend>
          <TextField label={texts.search} value={search} onChange={setSearch} />
          <div className={styles.line}>
            <Button onPress={() => choose(true)}>{texts.all}</Button>
            <Button onPress={() => choose(false)}>{texts.none}</Button>
            <span role="status">{search.trim() ? texts.found(shown.length) : ''}</span>
          </div>
          {/* A list that scrolls is reached by its boxes. */}
          <ul className={styles.list}>
            {shown.map(({ code, name }) => (
              <li key={code}>
                <label>
                  <input
                    type="checkbox"
                    checked={codes.has(code)}
                    onChange={() => change(codes.symmetricDifference(new Set([code])))}
                  />
                  {name}
                </label>
              </li>
            ))}
          </ul>
          {limit && <p>{limit.count(codes.size)}</p>}
          {limit && refused > 0 && (
            <Banner key={refused} tone="error">
              {limit.text}
            </Banner>
          )}
          {withoutCode > 0 && <p>{common.entities.withoutCode(withoutCode)}</p>}
        </fieldset>
      )}
    </>
  );
}

/** How the maps of the page are placed on each entity. */
export function Framing({ pages }: { pages: readonly Page[] }): ReactNode {
  const maps = pages.map(({ blocks }) => framedMaps(blocks));
  const [replaced, kept] = [maps.flatMap((one) => one.replaced), maps.flatMap((one) => one.kept)];
  if (maps.every(({ framed }) => framed.length === 0)) return null;
  return (
    <p>
      {[
        texts.framing.all,
        ...(replaced.length > 0 ? [texts.framing.replaced(named(replaced))] : []),
        ...(kept.length > 0 ? [texts.framing.kept(named(kept))] : []),
      ].join(' ')}
    </p>
  );
}

/** What stays the same everywhere, and may be false: a person says that it is right. */
export function Fixed({ model: { fixed, isChecked, setChecked } }: { model: Model }): ReactNode {
  const id = useId();
  if (fixed.length === 0) return null;
  return (
    <section className={styles.fixed} aria-labelledby={id}>
      <Banner tone="warning">
        <span id={id}>{texts.fixed(fixed.length)}</span>
      </Banner>
      <ul>
        {fixed.map((text) => (
          <li key={text}>« {text} »</li>
        ))}
      </ul>
      <label>
        <input type="checkbox" checked={isChecked} onChange={({ target }) => setChecked(target.checked)} />
        {fixed.length > 1 ? texts.areRight : texts.isRight}
      </label>
    </section>
  );
}
