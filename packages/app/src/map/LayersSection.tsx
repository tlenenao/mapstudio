import {
  type BlockOf,
  DefinitionError,
  isOn,
  isShown,
  type LayerFacts,
  type MapExtent,
  neutralLayer,
} from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useRef, useState } from 'react';
import { focusHeading, keepFocus } from '../focus.ts';
import { mapTexts } from '../texts/map.ts';
import { panelTexts } from '../texts/map-panel.ts';
import { LayerPicker } from './LayerPicker.tsx';
import { changeLayer, limitOf, moveLayer, refusedIn, settingOf, siblingsOf } from './layer-styles.ts';
import type { Edit } from './MapPanel.tsx';
import styles from './map-panel.module.css';
import type { MapSession } from './open.ts';

const say = panelTexts.layers;
const { steps } = panelTexts;
// Of a definition.
const MOST = 30;

/** From the top to the bottom, each group before what it holds. */
const listOf = (facts: readonly LayerFacts[], group?: string): LayerFacts[] =>
  siblingsOf(facts, group)
    .toReversed()
    .flatMap((layer) => [layer, ...(layer.key === '' ? [] : listOf(facts, layer.key))]);

const firstAdded = ({ layers }: BlockOf<'map'>) => layers.find(({ added }) => added)?.key;

const Eye = ({ isOn }: { isOn: boolean }) => (
  <svg
    viewBox="0 0 24 24"
    width="18"
    height="18"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    aria-hidden
  >
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
    {isOn ? <circle cx="12" cy="12" r="3" /> : <path d="M4 20 20 4" />}
  </svg>
);

/** The layers of the map: which ones are seen, in which order, and those that the person adds. */
export function LayersSection({
  session,
  block,
  facts,
  hasReference,
  edit,
  announce,
  onAdd,
  placeOf,
}: {
  session: MapSession;
  block: BlockOf<'map'>;
  /** From `layersNow`. */
  facts: readonly LayerFacts[];
  /** A part of the background is over the layers. */
  hasReference: boolean;
  edit: Edit;
  announce: (text: string) => void;
  onAdd: (key: string) => void;
  /** Where the map is by itself. Null: something else frames it. */
  placeOf: () => MapExtent | null;
}): ReactNode {
  const [isEditing, setEditing] = useState(false);
  const [isAdding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const adder = useRef<HTMLButtonElement>(null);
  const nameOf = ({ title, key }: LayerFacts) => title || key;
  const settingIn = (layer: LayerFacts) => settingOf(block, layer);
  const change = (label: string, wanted: Parameters<Edit>[1]): boolean => {
    setError('');
    const place = placeOf();
    const recipe: typeof wanted = (block) => {
      const first = firstAdded(block);
      wanted(block);
      const next = firstAdded(block);
      // A blank map is framed on its first added layer: with another one, it stays where the person sees it.
      if (place && block.extent === 'auto' && block.webmap === null && first && next && first !== next)
        block.extent = place;
    };
    const after = structuredClone(block);
    recipe(after);
    const refused = refusedIn(block, after, facts, session);
    if (refused) {
      const { layer, kind } = refused;
      setError((kind === 'protected' ? say.protected : say.unsure)(nameOf(layer)));
      return false;
    }
    try {
      edit(label, recipe);
      return true;
    } catch (error) {
      if (!(error instanceof DefinitionError)) throw error;
      setError(limitOf(error));
      return false;
    }
  };
  /** `to`: from the bottom. */
  const move = (layer: LayerFacts, to: number) => {
    const { length } = siblingsOf(facts, layer.group);
    if (to >= length) return announce(say.first(nameOf(layer)));
    if (to < 0) return announce(say.last(nameOf(layer)));
    // Its row changes place, and the focus would be lost on the way.
    const pressed = document.activeElement;
    if (!change(steps.move, (block) => moveLayer(block, facts, layer.key, to))) return;
    announce(say.place(nameOf(layer), length - to, length));
    requestAnimationFrame(() => pressed instanceof HTMLElement && pressed.focus());
  };
  const isFull = block.layers.length >= MOST;
  const close = () => {
    setAdding(false);
    keepFocus(adder);
  };
  return (
    <>
      <h3>{say.title}</h3>
      {facts.length === 0 && <p>{say.none}</p>}
      <ul className={styles.filters}>
        {listOf(facts).map((layer, i) => {
          const { key, problem } = layer;
          const name = nameOf(layer);
          const group = layer.group === undefined ? undefined : facts.find((one) => one.key === layer.group);
          const siblings = siblingsOf(facts, layer.group);
          const place = siblings.indexOf(layer);
          const isSeen = isOn(layer, settingIn(layer));
          const from = siblings.findIndex((one) => one.key === dragged);
          // Its web map lost it, or it was added: nothing else can take its setting away.
          const isOwn = layer.added || (problem === 'missing' && layer.sublayers === null);
          const kept = isOwn ? block.layers.findIndex((setting) => setting.key === key) : -1;
          return (
            <li
              key={`${key} ${key === '' ? i : ''}`}
              className={styles.layer}
              data-over={over === key || undefined}
              draggable={isEditing}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move';
                // Some browsers do not begin without data.
                event.dataTransfer.setData('text/plain', name);
                setDragged(key);
              }}
              onDragOver={(event) => {
                if (from < 0) return;
                event.preventDefault();
                setOver(key);
              }}
              onDrop={(event) => {
                if (from < 0) return;
                event.preventDefault();
                const moved = siblings[from];
                if (moved && from !== place) move(moved, place);
              }}
              onDragEnd={() => {
                setDragged(null);
                setOver(null);
              }}
            >
              <button
                type="button"
                className={styles.eye}
                aria-label={say.show(name)}
                aria-pressed={isSeen}
                onClick={() =>
                  change(isSeen ? steps.hide : steps.show, (block) =>
                    changeLayer(block, facts, key, (setting) => {
                      // Shown as in the web map: nothing of its own. Hidden is always written: that is what a policy
                      // lets a person do.
                      setting.visible = isSeen ? false : isOn(layer, null) ? null : true;
                    }),
                  )
                }
              >
                <Eye isOn={isSeen} />
              </button>
              <span>{name}</span>
              {isEditing && (
                <div className={styles.fixes}>
                  <Button aria-label={say.of(say.up, name)} onPress={() => move(layer, place + 1)}>
                    {say.up}
                  </Button>
                  <Button aria-label={say.of(say.down, name)} onPress={() => move(layer, place - 1)}>
                    {say.down}
                  </Button>
                  {kept >= 0 && (
                    <Button
                      aria-label={say.of(say.remove, name)}
                      onPress={() => {
                        focusHeading();
                        change(steps.remove, (block) => void block.layers.splice(kept, 1));
                      }}
                    >
                      {say.remove}
                    </Button>
                  )}
                </div>
              )}
              {group && (
                <p>
                  {isSeen && !isShown(group, facts, settingIn)
                    ? say.groupHidden(nameOf(group))
                    : say.inGroup(nameOf(group))}
                </p>
              )}
              {problem && <p>{mapTexts.layer(name, problem)}</p>}
            </li>
          );
        })}
      </ul>
      {error && (
        <p className={styles.alert} role="alert">
          {error}
        </p>
      )}
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={isEditing}
          onChange={({ target }) => {
            setEditing(target.checked);
            setAdding(false);
          }}
        />
        {say.edit}
      </label>
      {isEditing && (
        <>
          {hasReference && <p role="note">{say.reference}</p>}
          {isFull && <p role="note">{say.full}</p>}
          {isAdding && !isFull ? (
            <LayerPicker
              session={session}
              onCancel={close}
              onAdd={(url) => {
                const key = crypto.randomUUID();
                const isKept = change(steps.add, ({ layers }) => {
                  layers.push({ ...neutralLayer(key, url), added: true });
                });
                if (!isKept) return;
                onAdd(key);
                announce(say.added(url.split('/').slice(-3).join('/')));
                close();
              }}
            />
          ) : (
            <Button ref={adder} isDisabled={isFull} onPress={() => setAdding(true)}>
              {say.add}
            </Button>
          )}
        </>
      )}
    </>
  );
}
