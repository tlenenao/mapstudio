import type { PortalContents, PortalItem } from '@mapstudio/data';
import { Button, TextField } from '@mapstudio/ui';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Choice } from '../blocks/Choice.tsx';
import choices from '../blocks/choices.module.css';
import { contentsOf } from '../data/contents.ts';
import { mapTexts } from '../texts/map.ts';
import styles from './map.module.css';
import type { MapSession } from './open.ts';

const say = mapTexts.picker;
// Between two letters.
const PAUSE = 300;
// A search is quick: after this long, the Portal is silent.
const LONGEST = 10_000;
type Found = { items: readonly PortalItem[] } | { failed: string } | null;

function Thumbnail({ contents, item }: { contents: PortalContents; item: PortalItem }): ReactNode {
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

/** The web map of a block: one of the Portal, or none. */
export function MapPicker({
  session,
  onChoose,
  onCancel,
  isStart = false,
}: {
  session: MapSession;
  onChoose: (webmap: string | null, title: string) => void;
  onCancel: () => void;
  /** For a page that is not there yet: no blank map, and nothing is loaded before the choice. */
  isStart?: boolean;
}): ReactNode {
  const contents = useMemo(() => contentsOf(session), [session]);
  // The SDK comes while the person chooses. If it fails, the map says so.
  useEffect(() => {
    if (!isStart) import('@mapstudio/map').catch(() => {});
  }, [isStart]);
  const [asked, setAsked] = useState({ text: '', mine: false, tries: 0 });
  // Those of before stay until the next ones are there.
  const [found, setFound] = useState<Found>(null);
  const [isSearching, setSearching] = useState(true);
  useEffect(() => {
    const stop = new AbortController();
    setSearching(true);
    const search = () => {
      const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(LONGEST)]);
      const wanted = { kind: 'web-map', text: asked.text.trim(), mine: asked.mine } as const;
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
  }, [contents, asked]);
  const items = found && 'items' in found ? found.items : [];
  return (
    <>
      <TextField label={say.search} value={asked.text} onChange={(text) => setAsked({ ...asked, text })} />
      <label className={choices.check}>
        <input
          type="checkbox"
          checked={asked.mine}
          onChange={({ target }) => setAsked({ ...asked, mine: target.checked })}
        />
        {say.mine}
      </label>
      <Button onPress={onCancel}>{say.cancel}</Button>
      <p role="status">
        {isSearching ? say.searching : found && 'items' in found && say.count(items.length)}
      </p>
      {!isSearching && found && 'failed' in found && (
        <>
          <p role="alert">{found.failed}</p>
          <Button onPress={() => setAsked({ ...asked, tries: asked.tries + 1 })}>{say.retry}</Button>
        </>
      )}
      <ul className={choices.questions}>
        {!isStart && (
          <li>
            <Choice
              name={say.blank}
              note={say.blankNote}
              isRefused={false}
              onChoose={() => onChoose(null, '')}
            />
          </li>
        )}
        {items.map((item) => (
          <li key={item.id}>
            <Choice
              name={item.title || say.untitled}
              note={say.by(item.owner)}
              isRefused={false}
              onChoose={() => onChoose(item.id, item.title)}
              picture={<Thumbnail {...{ contents, item }} />}
            />
          </li>
        ))}
      </ul>
    </>
  );
}
