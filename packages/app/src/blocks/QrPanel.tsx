import { Button, TextField } from '@mapstudio/ui';
import { type ReactNode, useState } from 'react';
import { objectTexts } from '../texts/objects.ts';
import choices from './choices.module.css';
import { Checked } from './DataFields.tsx';
import type { ObjectSettings } from './ObjectPanel.tsx';
import { addressOf } from './objects.ts';

const say = objectTexts.qr;
function check(text: string): string | null {
  if (addressOf(text) !== null) return null;
  // Its beginning would do.
  const start = text.trim().slice(0, 200);
  return start !== text.trim() && addressOf(start) !== null ? say.tooLong : say.wrong;
}

export function QrPanel({ block, edit }: ObjectSettings<'qr'>): ReactNode {
  return (
    <>
      <Checked
        label={say.address}
        description={say.hint}
        value={block.url}
        check={check}
        normal={(text) => addressOf(text) ?? text}
        onChange={(text) =>
          edit((target) => {
            target.url = addressOf(text) ?? target.url;
          }, 'url')
        }
      />
      <label className={choices.check}>
        <input
          type="checkbox"
          checked={block.mode === 'auto'}
          onChange={({ target: { checked } }) =>
            edit((target) => {
              target.mode = checked ? 'auto' : 'locked';
            })
          }
        />
        {say.shown}
      </label>
    </>
  );
}

/** Before there is any: the address is only that of the author, never one that the application found. */
export function NewQr({
  onAdd,
  onCancel,
}: {
  onAdd: (url: string) => void;
  onCancel: () => void;
}): ReactNode {
  const [text, setText] = useState('');
  // Not at the first letter: the address is not finished.
  const [isAsked, setAsked] = useState(false);
  const url = addressOf(text);
  const add = () => (url === null ? setAsked(true) : onAdd(url));
  return (
    <form
      className={choices.fields}
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <TextField
        label={say.address}
        description={say.hint}
        value={text}
        error={isAsked ? check(text) : null}
        onChange={setText}
        onCommit={() => setAsked(text !== '')}
      />
      <Button variant="primary" onPress={add}>
        {say.add}
      </Button>
      <Button onPress={onCancel}>{say.cancel}</Button>
    </form>
  );
}
