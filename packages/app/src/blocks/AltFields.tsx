import { type ReactNode, useEffect, useRef } from 'react';
import { objectTexts } from '../texts/objects.ts';
import choices from './choices.module.css';
import { Checked, words } from './DataFields.tsx';
import type { ObjectSettings } from './ObjectPanel.tsx';

const say = objectTexts.image;
/** What a picture shows, or that it shows nothing worth telling. */
export function AltFields({
  block,
  edit,
  describe,
}: Pick<ObjectSettings<'image' | 'pictogram'>, 'block' | 'edit' | 'describe'>): ReactNode {
  const field = useRef<HTMLDivElement>(null);
  // An ornament has no text. One without a text yet is still to be described.
  const isOrnament = block.mode === 'auto' && block.alt === null;
  useEffect(() => {
    if (describe > 0) field.current?.querySelector('input')?.focus();
  }, [describe]);
  return (
    <>
      {!isOrnament && (
        <div ref={field}>
          <Checked
            label={say.alt}
            description={say.altHint}
            value={block.alt ?? ''}
            check={words(1000)}
            onChange={(text) =>
              edit((target) => {
                Object.assign(target, { mode: 'locked', alt: text.trim() ? text : null });
              }, 'alt')
            }
          />
          {block.alt === null && <p>{say.missing}</p>}
        </div>
      )}
      <label className={choices.check}>
        <input
          type="checkbox"
          checked={isOrnament}
          onChange={({ target: { checked } }) =>
            edit((target) => {
              Object.assign(target, { mode: checked ? 'auto' : 'locked', alt: null });
            })
          }
        />
        {say.decorative}
      </label>
      <p>{say.decorativeHint}</p>
    </>
  );
}
