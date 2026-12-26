import type { ItemSearch, PortalContents, PortalItem } from '@mapstudio/data';
import { Button, TextField } from '@mapstudio/ui';
import { type ReactNode, useEffect, useState } from 'react';
import { Choice } from '../blocks/Choice.tsx';
import choices from '../blocks/choices.module.css';
import { mapTexts } from '../texts/map.ts';
import styles from './map.module.css';

const say = mapTexts.picker;
// Between two letters.
const PAUSE = 300;
// A search is quick: after this long, the Portal is silent.
const LONGEST = 10_000;
type Found = { items: readonly PortalItem[] } | { failed: string } | null;

export function Thumbnail({ contents, item }: { contents: PortalContents; item: PortalItem }): ReactNode {
  const [address, setAddress] = useState<string | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    let url: string | null = null;
    contents.thumbnailOf(item, stop.signal).then(
      (picture) => {
        if (!picture || stop.signal.aborted) return;
        url = URL.createObjectURL(picture);
        setAddress(url);
      },
      () => {},
    );
    return () => {
      stop.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [contents, item]);
  return (
    <div className={choices.thumbnail}>
      {address && <img className={styles.thumbnail} src={address} alt="" />}
    </div>
  );
}

/** Looks for items of the Portal. `children`: before the results. `first`: at the top of them. */
export function PortalSearch({
  contents,
  kind,
  onChoose,
  children,
  first,
}: {
  contents: PortalContents;
  kind: 'web-map' | 'feature-layer';
  onChoose: (item: PortalItem) => void;
  children?: ReactNode;
  first?: ReactNode;
}): ReactNode {
  const words = say.kinds[kind];
  const [asked, setAsked] = useState({ text: '', mine: false, tries: 0 });
  // Those of before stay until the next ones are there.
  const [found, setFound] = useState<Found>(null);
  const [isSearching, setSearching] = useState(true);
  useEffect(() => {
    const stop = new AbortController();
    setSearching(true);
    const search = () => {
      const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(LONGEST)]);
      const wanted: ItemSearch = { kind, text: asked.text.trim(), mine: asked.mine };
      return contents.findItems(wanted, signal).then(
        (items) => ({ items }),
        ({ code }: { code?: string }) => ({
          failed: code === 'token' ? say.lost : code === 'denied' ? say.denied : say.failed,
        }),
      );
    };
    const timer = setTimeout(
      async () => {
        const answer = await search();
        if (stop.signal.aborted) return;
        setFound(answer);
        setSearching(false);
      },
      asked.text ? PAUSE : 0,
    );
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [contents, kind, asked]);
  const items = found && 'items' in found ? found.items : [];
  return (
    <>
      <TextField label={words.search} value={asked.text} onChange={(text) => setAsked({ ...asked, text })} />
      <label className={choices.check}>
        <input
          type="checkbox"
          checked={asked.mine}
          onChange={({ target }) => setAsked({ ...asked, mine: target.checked })}
        />
        {words.mine}
      </label>
      {children}
      <p role="status">
        {isSearching ? say.searching : found && 'items' in found && words.count(items.length)}
      </p>
      {!isSearching && found && 'failed' in found && (
        <>
          <p role="alert">{found.failed}</p>
          <Button onPress={() => setAsked({ ...asked, tries: asked.tries + 1 })}>{say.retry}</Button>
        </>
      )}
      <ul className={choices.questions}>
        {first && <li>{first}</li>}
        {items.map((item) => (
          <li key={item.id}>
            <Choice
              name={item.title || words.untitled}
              note={say.by(item.owner)}
              isRefused={false}
              onChoose={() => onChoose(item)}
              picture={<Thumbnail {...{ contents, item }} />}
            />
          </li>
        ))}
      </ul>
    </>
  );
}
