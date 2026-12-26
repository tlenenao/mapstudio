import { codeOf, mayBeCreated } from '../persistence/api.ts';
import { readerTexts as say } from '../texts/reader.ts';
import { causeOf } from './cause.tsx';

/** `make` gives the identifier of a new infographic. A second press makes nothing, before the next render as well. */
export async function makeOnce(
  busy: { current: boolean },
  make: () => Promise<string>,
  onMade: (id: string) => void,
  onFailed: (error: unknown) => void | Promise<void>,
): Promise<void> {
  if (busy.current) return;
  busy.current = true;
  try {
    onMade(await make());
  } catch (error) {
    await onFailed(error);
  } finally {
    busy.current = false;
  }
}

/** What to say of a copy that failed. */
export function copyFailure(error: unknown): string {
  if (mayBeCreated(error)) return say.perhapsCopied;
  const code = codeOf(error);
  const isFull = code === 'asset-quota' || code === 'asset-count';
  return say.notCopied(isFull ? say.noRoom : causeOf(code));
}
