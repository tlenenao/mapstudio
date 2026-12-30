import { Button, Dialog } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import { leavingTexts } from '../texts/leaving.ts';

const say = leavingTexts;
const focus = (button: HTMLButtonElement | null) => button?.focus();

export type Choice = 'go-on' | 'cancel' | 'stay';
/** Asked before the sign-out. On demand: most people never see it. */
export default function Leaving({
  title,
  answer,
}: {
  title: string;
  answer: (choice: Choice) => void;
}): ReactNode {
  return (
    <Dialog
      title={say.title}
      isOpen
      onClose={() => answer('stay')}
      actions={
        <>
          <Button onPress={() => answer('cancel')}>{say.cancel}</Button>
          <Button ref={focus} variant="primary" onPress={() => answer('go-on')}>
            {say.goOn}
          </Button>
        </>
      }
    >
      {say.text(title)}
    </Dialog>
  );
}
