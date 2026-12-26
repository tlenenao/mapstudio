import { Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useRef } from 'react';
import styles from './entry.module.css';

/** A file chosen, dropped, or pasted anywhere but in a field. */
export function FileEntry({
  label,
  hint,
  accept,
  isBusy,
  onFile,
}: {
  label: string;
  hint: string;
  accept: string;
  isBusy: boolean;
  onFile: (file: File) => void;
}): ReactNode {
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(onFile);
  useEffect(() => {
    latest.current = onFile;
  });
  useEffect(() => {
    if (isBusy) return;
    const paste = (event: ClipboardEvent) => {
      const [file] = event.clipboardData?.files ?? [];
      const isTyping = (event.target as Element | null)?.closest?.(
        'input, textarea, [contenteditable="true"]',
      );
      if (!file || isTyping || event.defaultPrevented) return;
      event.preventDefault();
      latest.current(file);
    };
    addEventListener('paste', paste);
    return () => removeEventListener('paste', paste);
  }, [isBusy]);
  return (
    // Only for the pointer: the button does the same.
    // biome-ignore lint/a11y/noStaticElementInteractions: see above.
    <div
      className={styles.entry}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        // Otherwise the browser leaves the page, to show the file.
        event.preventDefault();
        const [file] = event.dataTransfer.files;
        if (file && !isBusy) onFile(file);
      }}
    >
      <Button onPress={() => !isBusy && input.current?.click()}>{label}</Button>
      <p>{hint}</p>
      <input
        ref={input}
        type="file"
        accept={accept}
        hidden
        onChange={({ target }) => {
          const [file] = target.files ?? [];
          // The same file again is another choice.
          target.value = '';
          if (file) onFile(file);
        }}
      />
    </div>
  );
}
