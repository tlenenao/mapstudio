import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useState } from 'react';
import styles from '../save/save.module.css';

const say = {
  browser:
    'L’éditeur n’est garanti que dans Edge et Chrome récents. La bibliothèque et les exports fonctionnent partout.',
  hide: 'Ne plus afficher',
};

// Beside the tokens, and never one of them: a person asked not to see the notice about the browser again.
const NOTICE = 'mapstudio.browser-notice';
function isNoticeHidden(): boolean {
  try {
    return window.sessionStorage.getItem(NOTICE) !== null;
  } catch {
    return false;
  }
}
function hideNotice(): void {
  try {
    window.sessionStorage.setItem(NOTICE, '1');
  } catch {
    // Refused by the browser: back at the next page.
  }
}

/** For the browsers that were never tried. Blocks nothing. */
export default function BrowserNotice(): ReactNode {
  const [isShown, setShown] = useState(false);
  // After the first render: a region added with its text may not be announced.
  useEffect(() => setShown(!isNoticeHidden()), []);
  const hide = () => {
    setShown(false);
    hideNotice();
  };
  return (
    <div className={isShown ? '' : styles.hidden}>
      <Banner tone="info" action={isShown && <Button onPress={hide}>{say.hide}</Button>}>
        {isShown && say.browser}
      </Banner>
    </div>
  );
}
