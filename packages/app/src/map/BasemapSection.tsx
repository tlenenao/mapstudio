import type { BlockOf } from '@mapstudio/core';
import { createTrust, type Gallery, type PortalItem } from '@mapstudio/data';
import type { Backdrop } from '@mapstudio/map';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useId, useMemo, useState } from 'react';
import { Choice } from '../blocks/Choice.tsx';
import choices from '../blocks/choices.module.css';
import { contentsOf } from '../data/contents.ts';
import { panelTexts } from '../texts/map-panel.ts';
import { pickerTexts } from '../texts/map-picker.ts';
import { notesOf, refusesGrey, refusesLocal } from './backdrop.ts';
import { NumberField } from './Committed.tsx';
import { Fold } from './Fold.tsx';
import type { Edit } from './MapPanel.tsx';
import styles from './map-panel.module.css';
import type { MapSession } from './open.ts';
import { PortalSearch, Thumbnail } from './PortalSearch.tsx';

const say = panelTexts.basemap;
const LONGEST = 10_000;
type Source = BlockOf<'map'>['basemap']['source'];
type Props = {
  session: MapSession;
  block: BlockOf<'map'>;
  edit: Edit;
  /** What the map says of its background. Null: not yet. */
  backdrop: Backdrop | null;
};
const same = (a: Source, b: Source) =>
  a.from === b.from && (a.from !== 'item' || (b.from === 'item' && a.item === b.item));

/** What is behind the map. The backgrounds are only asked for once it is unfolded. */
export function BasemapSection(props: Props): ReactNode {
  const { session, block, backdrop } = props;
  const { settings, portalUrl } = session;
  const isTrusted = useMemo(
    () => createTrust([portalUrl, ...settings.trustedUrls, ...settings.publicUrls]),
    [portalUrl, settings.trustedUrls, settings.publicUrls],
  );
  // Not said before it is known.
  const [hasPrint, setHasPrint] = useState(true);
  const notes = notesOf(block, backdrop, { local: settings.projection, isTrusted, hasPrint });
  return (
    <div>
      <Fold title={say.title}>
        <BasemapFields {...props} onPrint={setHasPrint} />
      </Fold>
      {/* Folded or not: nobody must learn it from the file. */}
      <div role="status">
        {notes.map((note) => (
          <p key={note} className={note === 'image' ? undefined : styles.alert}>
            {say.notes[note]}
          </p>
        ))}
      </div>
    </div>
  );
}

function Check({
  label,
  isChecked,
  refusal,
  onChange,
}: {
  label: string;
  isChecked: boolean;
  /** Why it cannot be checked. */
  refusal: string | null;
  onChange: (isChecked: boolean) => void;
}): ReactNode {
  const id = useId();
  // One that is already checked can always be taken off.
  const isRefused = refusal !== null && !isChecked;
  return (
    <div>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={isChecked}
          disabled={isRefused}
          aria-describedby={isRefused ? id : undefined}
          onChange={({ target }) => onChange(target.checked)}
        />
        {label}
      </label>
      {isRefused && <p id={id}>{refusal}</p>}
    </div>
  );
}

function BasemapFields({
  session,
  block,
  edit,
  backdrop,
  onPrint,
}: Props & {
  /** Whether there is a print service. */
  onPrint: (hasPrint: boolean) => void;
}): ReactNode {
  const { settings } = session;
  const { source, opacity, grey } = block.basemap;
  const contents = useMemo(() => contentsOf(session), [session]);
  const [tries, setTries] = useState(0);
  const [gallery, setGallery] = useState<Gallery | 'lost' | 'failed' | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    setGallery(null);
    contents.readGallery(AbortSignal.any([stop.signal, AbortSignal.timeout(LONGEST)])).then(
      (found) => {
        if (stop.signal.aborted) return;
        setGallery(found);
        onPrint(found.printUrl !== null);
      },
      ({ code }: { code?: string }) =>
        stop.signal.aborted || setGallery(code === 'token' ? 'lost' : 'failed'),
    );
    return () => stop.abort();
  }, [contents, tries, onPrint]);
  const hasNone = (found: Gallery) => found.problem === 'empty' || found.problem === 'no-group';
  const read = typeof gallery === 'object' ? gallery : null;

  const choose = (to: Source) => {
    if (same(source, to)) return;
    edit(panelTexts.steps.basemap, ({ basemap }) => {
      basemap.source = to;
    });
  };
  const choice = (to: Source, name: string, note: string, item: PortalItem | null) => (
    <li key={to.from === 'item' ? to.item : to.from}>
      <Choice
        {...{ name, note }}
        isRefused={false}
        isChosen={same(source, to)}
        onChoose={() => choose(to)}
        {...(item && { picture: <Thumbnail {...{ contents, item }} /> })}
      />
    </li>
  );
  const { basemap } = settings.maps;
  const own: Source = basemap === null ? { from: 'default' } : { from: 'item', item: basemap };
  const others = read?.items.filter(({ id }) => id !== read.default?.id) ?? [];
  const isKnown =
    source.from === 'none' ||
    source.from === 'web-map' ||
    same(source, own) ||
    others.some(({ id }) => same(source, { from: 'item', item: id }));
  const { projection: local } = settings;
  return (
    <div className={styles.group}>
      {!isKnown && <p>{say.now[source.from]}</p>}
      <ul className={choices.questions}>
        {block.webmap !== null && choice({ from: 'web-map' }, say.choices['web-map'], '', null)}
        {choice(own, say.choices.default, read?.default?.title ?? '', read?.default ?? null)}
        {others.map((item) => choice({ from: 'item', item: item.id }, item.title || say.untitled, '', item))}
        {choice({ from: 'none' }, say.choices.none, '', null)}
      </ul>
      <p role="status">
        {gallery === null ? say.loading : read?.problem && (hasNone(read) ? say.empty : say.failed)}
      </p>
      {typeof gallery === 'string' && (
        <>
          <p role="alert">{say[gallery]}</p>
          <Button onPress={() => setTries(tries + 1)}>{pickerTexts.retry}</Button>
        </>
      )}
      <Fold title={say.more}>
        <div className={styles.group}>
          <NumberField
            label={say.transparency}
            value={Math.round((1 - opacity) * 100)}
            min={0}
            max={100}
            onCommit={(percent) =>
              edit(panelTexts.steps.transparency, ({ basemap }) => {
                basemap.opacity = 1 - percent / 100;
              })
            }
          />
          <Check
            label={say.grey}
            isChecked={grey}
            refusal={refusesGrey(block, backdrop) ? say.noGrey : null}
            onChange={(isGrey) =>
              edit(panelTexts.steps.grey, ({ basemap }) => {
                basemap.grey = isGrey;
              })
            }
          />
          {(local !== null || block.projection === 'local') && (
            <Check
              label={say.local}
              isChecked={block.projection === 'local'}
              refusal={local !== null && refusesLocal(local, backdrop) ? say.noLocal : null}
              onChange={(isLocal) =>
                edit(panelTexts.steps.projection, (target) => {
                  target.projection = isLocal ? 'local' : 'web-map';
                })
              }
            />
          )}
          <Fold title={say.other}>
            <PortalSearch
              {...{ contents }}
              kind="web-map"
              onChoose={({ id }) => choose({ from: 'item', item: id })}
            />
          </Fold>
        </div>
      </Fold>
    </div>
  );
}
