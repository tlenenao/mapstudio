import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useState } from 'react';
import styles from '../save/save.module.css';
import { hideNotice, isNoticeHidden } from '../session.ts';

const say = {
  browser:
    'L’éditeur n’est garanti que dans Edge et Chrome récents. La bibliothèque et les exports fonctionnent partout.',
  hide: 'Ne plus afficher',
};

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
