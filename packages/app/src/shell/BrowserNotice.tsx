import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useState } from 'react';
import styles from '../save/save.module.css';
import { readerTexts as say } from '../texts/reader.ts';

const HIDDEN = 'mapstudio.browser-notice';
// No list of versions to keep: what is not made from Chromium was never tried.
function isKnown(): boolean {
  const { userAgentData } = navigator as { userAgentData?: { brands?: readonly { brand: string }[] } };
  return userAgentData?.brands?.some(({ brand }) => brand === 'Chromium') ?? false;
}
function wasHidden(): boolean {
  try {
    return sessionStorage.getItem(HIDDEN) !== null;
  } catch {
    return false;
  }
}

/** Blocks nothing. */
export function BrowserNotice(): ReactNode {
  const [isShown, setShown] = useState(false);
  // After the first render: a region added with its text may not be announced.
  useEffect(() => setShown(!isKnown() && !wasHidden()), []);
  const hide = () => {
    setShown(false);
    try {
      sessionStorage.setItem(HIDDEN, '1');
    } catch {
      // Refused by the browser: back at the next page.
    }
  };
  return (
    <div className={isShown ? '' : styles.hidden}>
      <Banner tone="info" action={isShown && <Button onPress={hide}>{say.hide}</Button>}>
        {isShown && say.browser}
      </Banner>
    </div>
  );
}
