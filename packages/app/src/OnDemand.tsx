import { Button } from '@mapstudio/ui';
import { type ReactNode, useState } from 'react';
import { focusHeading } from './focus.ts';
import { useAnswer } from './SignedIn.tsx';
import { texts } from './texts.ts';

type OnDemandProps<T> = {
  /** Must stay the same function. */
  load: () => Promise<T>;
  notLoaded: string;
  children: (loaded: T) => ReactNode;
};
function Loading<T>({ load, notLoaded, children, retry }: OnDemandProps<T> & { retry: () => void }) {
  const loaded = useAnswer(load);
  if (loaded === 'waiting') return <p role="status">{texts.loading}</p>;
  if (!loaded.failed) return children(loaded.value);
  return (
    <>
      <p role="alert">{notLoaded}</p>
      <Button onPress={retry}>{texts.blocks.retry}</Button>
    </>
  );
}
/** What comes later: the wait and the failure are told, and the button tries again. */
export function OnDemand<T>(props: OnDemandProps<T>): ReactNode {
  const [tries, setTries] = useState(0);
  return (
    <Loading
      key={tries}
      {...props}
      retry={() => {
        focusHeading();
        setTries(tries + 1);
      }}
    />
  );
}
